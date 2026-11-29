-- 003_rpc_transactions.sql: Các hàm RPC giao dịch nguyên tử, phân bổ FIFO, kiểm tra số dư quỹ và phân quyền

-- =====================================================================
-- 1. HÀM NỘI BỘ: PHÂN BỔ FIFO CHO MỘT THÀNH VIÊN
-- =====================================================================
CREATE OR REPLACE FUNCTION public._recompute_member_fifo(p_group_id UUID, p_member_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_obligated BIGINT := 0;
  v_total_paid BIGINT := 0;
  v_member_name TEXT;
  v_pay RECORD;
  v_ob RECORD;
  v_rem_pay BIGINT;
  v_alloc BIGINT;
BEGIN
  SELECT name INTO v_member_name
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_obligated
  FROM public.obligations
  WHERE group_id = p_group_id AND member_id = p_member_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_paid
  FROM public.payments
  WHERE group_id = p_group_id AND member_id = p_member_id;

  IF v_total_paid > v_total_obligated THEN
    RAISE EXCEPTION 'Thao tác bị chặn: Tổng tiền đã thu của % (% đ) vượt quá tổng nghĩa vụ phải đóng (% đ). Vui lòng sửa hoặc hủy giao dịch thu tiền liên quan trước.',
      COALESCE(v_member_name, 'thành viên'), v_total_paid, v_total_obligated;
  END IF;

  -- Xóa phân bổ cũ và đặt lại remaining_amount = amount
  DELETE FROM public.payment_allocations
  WHERE group_id = p_group_id
    AND payment_id IN (
      SELECT id FROM public.payments WHERE group_id = p_group_id AND member_id = p_member_id
    );

  UPDATE public.obligations
  SET remaining_amount = amount
  WHERE group_id = p_group_id AND member_id = p_member_id;

  -- Phân bổ từng giao dịch thu theo thứ tự thời gian vào các khoản nợ cũ nhất trước
  FOR v_pay IN
    SELECT id, amount
    FROM public.payments
    WHERE group_id = p_group_id AND member_id = p_member_id
    ORDER BY paid_at ASC, created_at ASC, id ASC
  LOOP
    v_rem_pay := v_pay.amount;

    FOR v_ob IN
      SELECT o.id, o.remaining_amount
      FROM public.obligations o
      JOIN public.matches m ON m.id = o.match_id
      WHERE o.group_id = p_group_id
        AND o.member_id = p_member_id
        AND o.remaining_amount > 0
      ORDER BY m.match_date ASC, m.match_number ASC, o.id ASC
    LOOP
      EXIT WHEN v_rem_pay <= 0;

      v_alloc := LEAST(v_rem_pay, v_ob.remaining_amount);

      INSERT INTO public.payment_allocations (group_id, payment_id, obligation_id, allocated_amount)
      VALUES (p_group_id, v_pay.id, v_ob.id, v_alloc);

      UPDATE public.obligations
      SET remaining_amount = remaining_amount - v_alloc
      WHERE id = v_ob.id;

      v_rem_pay := v_rem_pay - v_alloc;
    END LOOP;

    IF v_rem_pay <> 0 THEN
      RAISE EXCEPTION 'Lỗi phân bổ FIFO: còn dư % đ chưa phân bổ.', v_rem_pay;
    END IF;
  END LOOP;
END;
$$;

-- =====================================================================
-- 2. HÀM NỘI BỘ: KIỂM TRA SỐ DƯ QUỸ LỊCH SỬ KHÔNG BAO GIỜ ÂM
-- =====================================================================
CREATE OR REPLACE FUNCTION public._validate_fund_balance_history(p_group_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tz TEXT := 'Asia/Ho_Chi_Minh';
  v_running BIGINT := 0;
  v_before_outflow BIGINT := 0;
  v_row RECORD;
BEGIN
  SELECT COALESCE(timezone, 'Asia/Ho_Chi_Minh') INTO v_tz
  FROM public.group_settings
  WHERE group_id = p_group_id;

  FOR v_row IN
    WITH inflows AS (
      SELECT (paid_at AT TIME ZONE v_tz)::date AS tx_date, SUM(amount)::BIGINT AS inflow
      FROM public.payments
      WHERE group_id = p_group_id
      GROUP BY 1
    ),
    outflows AS (
      SELECT expense_date AS tx_date, SUM(amount)::BIGINT AS outflow
      FROM public.expenses
      WHERE group_id = p_group_id
      GROUP BY 1
    ),
    all_dates AS (
      SELECT tx_date FROM inflows
      UNION
      SELECT tx_date FROM outflows
    )
    SELECT
      d.tx_date,
      COALESCE(i.inflow, 0) AS inflow,
      COALESCE(o.outflow, 0) AS outflow
    FROM all_dates d
    LEFT JOIN inflows i ON i.tx_date = d.tx_date
    LEFT JOIN outflows o ON o.tx_date = d.tx_date
    ORDER BY d.tx_date ASC
  LOOP
    v_before_outflow := v_running + v_row.inflow;
    v_running := v_before_outflow - v_row.outflow;
    IF v_running < 0 THEN
      RAISE EXCEPTION 'Thao tác bị chặn: Tại ngày %, số dư quỹ sẽ bị âm (% đ). Số dư khả dụng tính đến ngày này chỉ có % đ.',
        to_char(v_row.tx_date, 'DD/MM/YYYY'), v_running, GREATEST(0, v_before_outflow);
    END IF;
  END LOOP;
END;
$$;

-- =====================================================================
-- 3. TRUY VẤN BỐI CẢNH ĐĂNG NHẬP & TỔNG QUAN QUỸ (CHO CẢ ADMIN & MEMBER)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rpc_get_my_group_memberships()
RETURNS TABLE (
  group_id UUID,
  group_name TEXT,
  member_id UUID,
  role TEXT,
  member_name TEXT,
  active BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    g.id AS group_id,
    g.name AS group_name,
    gm.id AS member_id,
    gm.role,
    gm.name AS member_name,
    gm.active
  FROM public.group_members gm
  JOIN public.groups g ON g.id = gm.group_id
  WHERE gm.user_id = auth.uid()
  ORDER BY g.created_at ASC;
$$;

CREATE OR REPLACE FUNCTION public.rpc_get_fund_overview(p_group_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tz TEXT := 'Asia/Ho_Chi_Minh';
  v_today DATE;
  v_overdue_days INT := 2;
  v_total_obligated BIGINT := 0;
  v_total_collected BIGINT := 0;
  v_total_expenses BIGINT := 0;
  v_today_obligated BIGINT := 0;
  v_today_collected BIGINT := 0;
  v_overdue_members INT := 0;
BEGIN
  IF NOT public.is_group_member(p_group_id) THEN
    RAISE EXCEPTION 'Không có quyền truy cập nhóm này.';
  END IF;

  SELECT
    COALESCE(timezone, 'Asia/Ho_Chi_Minh'),
    COALESCE(overdue_calendar_days, 2)
  INTO v_tz, v_overdue_days
  FROM public.group_settings
  WHERE group_id = p_group_id;

  v_today := (NOW() AT TIME ZONE v_tz)::date;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_obligated
  FROM public.obligations WHERE group_id = p_group_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_collected
  FROM public.payments WHERE group_id = p_group_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_expenses
  FROM public.expenses WHERE group_id = p_group_id;

  SELECT COALESCE(SUM(o.amount), 0) INTO v_today_obligated
  FROM public.obligations o
  JOIN public.matches m ON m.id = o.match_id
  WHERE o.group_id = p_group_id AND m.match_date = v_today;

  SELECT COALESCE(SUM(amount), 0) INTO v_today_collected
  FROM public.payments
  WHERE group_id = p_group_id AND (paid_at AT TIME ZONE v_tz)::date = v_today;

  SELECT COUNT(DISTINCT o.member_id)::INT INTO v_overdue_members
  FROM public.obligations o
  JOIN public.matches m ON m.id = o.match_id
  WHERE o.group_id = p_group_id
    AND o.remaining_amount > 0
    AND (v_today - m.match_date) > v_overdue_days;

  RETURN jsonb_build_object(
    'totalObligated', v_total_obligated,
    'totalCollected', v_total_collected,
    'totalDebt', v_total_obligated - v_total_collected,
    'totalExpenses', v_total_expenses,
    'fundBalance', v_total_collected - v_total_expenses,
    'todayObligated', v_today_obligated,
    'todayCollected', v_today_collected,
    'overdueMemberCount', v_overdue_members,
    'todayStr', to_char(v_today, 'YYYY-MM-DD')
  );
END;
$$;

-- Danh sách tài khoản liên kết (CHỈ ADMIN)
CREATE OR REPLACE FUNCTION public.rpc_admin_list_member_links(p_group_id UUID)
RETURNS TABLE (
  member_id UUID,
  user_id UUID,
  email TEXT,
  role TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới có quyền xem thông tin liên kết tài khoản.';
  END IF;

  RETURN QUERY
  SELECT gm.id, gm.user_id, p.email, gm.role
  FROM public.group_members gm
  LEFT JOIN public.profiles p ON p.id = gm.user_id
  WHERE gm.group_id = p_group_id;
END;
$$;

-- =====================================================================
-- 4. QUẢN LÝ THÀNH VIÊN & LIÊN KẾT TÀI KHOẢN (CHỈ ADMIN)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_member(
  p_group_id UUID,
  p_name TEXT,
  p_avatar TEXT DEFAULT '',
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_member_id UUID;
  v_clean_name TEXT := trim(COALESCE(p_name, ''));
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được thêm thành viên.';
  END IF;

  IF length(v_clean_name) = 0 THEN
    RAISE EXCEPTION 'Tên thành viên không được để trống.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  INSERT INTO public.group_members (group_id, name, avatar, role, active)
  VALUES (p_group_id, v_clean_name, COALESCE(trim(p_avatar), ''), 'MEMBER', TRUE)
  RETURNING id INTO v_member_id;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, new_value)
  VALUES (p_group_id, auth.uid(), 'CREATE', 'MEMBER', v_member_id::TEXT, jsonb_build_object('name', v_clean_name));

  v_existing := jsonb_build_object('id', v_member_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'CREATE_MEMBER', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_update_member(
  p_group_id UUID,
  p_member_id UUID,
  p_name TEXT DEFAULT NULL,
  p_avatar TEXT DEFAULT NULL,
  p_active BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old RECORD;
  v_next_name TEXT;
  v_next_avatar TEXT;
  v_next_active BOOLEAN;
  v_admin_count INT;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được cập nhật thành viên.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  SELECT * INTO v_old FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy thành viên.';
  END IF;

  v_next_name := COALESCE(NULLIF(trim(p_name), ''), v_old.name);
  v_next_avatar := COALESCE(p_avatar, v_old.avatar);
  v_next_active := COALESCE(p_active, v_old.active);

  IF v_old.role = 'ADMIN' AND v_next_active = FALSE THEN
    SELECT COUNT(*) INTO v_admin_count
    FROM public.group_members
    WHERE group_id = p_group_id AND role = 'ADMIN' AND active = TRUE AND user_id IS NOT NULL;
    IF v_admin_count <= 1 AND v_old.user_id IS NOT NULL THEN
      RAISE EXCEPTION 'Không thể vô hiệu hóa quản trị viên đang hoạt động cuối cùng của nhóm.';
    END IF;
  END IF;

  UPDATE public.group_members
  SET name = v_next_name,
      avatar = v_next_avatar,
      active = v_next_active,
      updated_at = NOW()
  WHERE id = p_member_id;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id,
    auth.uid(),
    CASE WHEN v_next_active <> v_old.active THEN (CASE WHEN v_next_active THEN 'ACTIVATE' ELSE 'DEACTIVATE' END) ELSE 'UPDATE' END,
    'MEMBER',
    p_member_id::TEXT,
    to_jsonb(v_old),
    jsonb_build_object('name', v_next_name, 'active', v_next_active)
  );

  RETURN jsonb_build_object('id', p_member_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_delete_member_safely(
  p_group_id UUID,
  p_member_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old RECORD;
  v_match_cnt INT;
  v_ob_cnt INT;
  v_pay_cnt INT;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được xóa thành viên.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  SELECT * INTO v_old FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy thành viên.';
  END IF;

  IF v_old.user_id = auth.uid() THEN
    RAISE EXCEPTION 'Không thể tự xóa tài khoản quản trị đang đăng nhập.';
  END IF;

  SELECT COUNT(*) INTO v_match_cnt FROM public.matches
  WHERE group_id = p_group_id
    AND (team_a_player1 = p_member_id OR team_a_player2 = p_member_id OR team_b_player1 = p_member_id OR team_b_player2 = p_member_id);

  SELECT COUNT(*) INTO v_ob_cnt FROM public.obligations WHERE group_id = p_group_id AND member_id = p_member_id;
  SELECT COUNT(*) INTO v_pay_cnt FROM public.payments WHERE group_id = p_group_id AND member_id = p_member_id;

  IF v_match_cnt > 0 OR v_ob_cnt > 0 OR v_pay_cnt > 0 THEN
    RAISE EXCEPTION 'Không thể xóa vĩnh viễn "%" vì đang có dữ liệu (% trận, % khoản phát sinh, % giao dịch thu). Hãy dùng chức năng "Vô hiệu hóa".',
      v_old.name, v_match_cnt, v_ob_cnt, v_pay_cnt;
  END IF;

  DELETE FROM public.group_members WHERE id = p_member_id;
  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value)
  VALUES (p_group_id, auth.uid(), 'DELETE', 'MEMBER', p_member_id::TEXT, to_jsonb(v_old));
END;
$$;

-- Liên kết tài khoản Auth (theo email đã đăng ký) với thành viên & phân quyền ADMIN / MEMBER
CREATE OR REPLACE FUNCTION public.rpc_link_member_account(
  p_group_id UUID,
  p_member_id UUID,
  p_email TEXT,
  p_role TEXT DEFAULT 'MEMBER'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_user_id UUID;
  v_clean_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_old RECORD;
  v_admin_count INT;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được liên kết tài khoản và phân quyền.';
  END IF;

  IF p_role NOT IN ('ADMIN', 'MEMBER') THEN
    RAISE EXCEPTION 'Vai trò không hợp lệ (chỉ chấp nhận ADMIN hoặc MEMBER).';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  SELECT * INTO v_old FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy thành viên.';
  END IF;

  IF v_clean_email = '' THEN
    -- Gỡ liên kết tài khoản
    IF v_old.user_id = auth.uid() THEN
      RAISE EXCEPTION 'Không thể tự gỡ liên kết tài khoản quản trị đang đăng nhập.';
    END IF;
    UPDATE public.group_members
    SET user_id = NULL, role = 'MEMBER', updated_at = NOW()
    WHERE id = p_member_id;
  ELSE
    SELECT id INTO v_target_user_id FROM public.profiles WHERE lower(email) = v_clean_email LIMIT 1;
    IF v_target_user_id IS NULL THEN
      RAISE EXCEPTION 'Không tìm thấy tài khoản nào đã đăng ký với email "%". Hãy yêu cầu thành viên đăng ký tài khoản trước.', p_email;
    END IF;

    IF v_old.user_id = auth.uid() AND p_role <> 'ADMIN' THEN
      SELECT COUNT(*) INTO v_admin_count
      FROM public.group_members
      WHERE group_id = p_group_id AND role = 'ADMIN' AND active = TRUE AND user_id IS NOT NULL;
      IF v_admin_count <= 1 THEN
        RAISE EXCEPTION 'Không thể hạ quyền quản trị viên duy nhất của nhóm.';
      END IF;
    END IF;

    UPDATE public.group_members
    SET user_id = v_target_user_id, role = p_role, updated_at = NOW()
    WHERE id = p_member_id;
  END IF;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id,
    auth.uid(),
    'UPDATE',
    'MEMBER_LINK',
    p_member_id::TEXT,
    jsonb_build_object('user_id', v_old.user_id, 'role', v_old.role),
    jsonb_build_object('email', v_clean_email, 'role', p_role)
  );

  RETURN jsonb_build_object('id', p_member_id, 'role', p_role);
END;
$$;

-- =====================================================================
-- 5. TRẬN ĐẤU: TẠO / SỬA / XÓA NGUYÊN TỬ + TÍNH LẠI FIFO
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_match(
  p_group_id UUID,
  p_match_date DATE,
  p_match_number INT,
  p_team_a1 UUID,
  p_team_a2 UUID,
  p_team_b1 UUID,
  p_team_b2 UUID,
  p_winner_team TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_match_id UUID;
  v_win_fee BIGINT;
  v_lose_fee BIGINT;
  v_a_fee BIGINT;
  v_b_fee BIGINT;
  v_valid_players INT;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được ghi nhận trận đấu.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  SELECT COUNT(*) INTO v_valid_players
  FROM public.group_members
  WHERE group_id = p_group_id AND id IN (p_team_a1, p_team_a2, p_team_b1, p_team_b2);

  IF v_valid_players <> 4 THEN
    RAISE EXCEPTION 'Phải chọn đủ 4 thành viên khác nhau thuộc nhóm.';
  END IF;

  SELECT winner_fee_per_person, loser_fee_per_person
  INTO v_win_fee, v_lose_fee
  FROM public.group_settings WHERE group_id = p_group_id;

  v_win_fee := COALESCE(v_win_fee, 5000);
  v_lose_fee := COALESCE(v_lose_fee, 10000);
  v_a_fee := CASE WHEN p_winner_team = 'A' THEN v_win_fee ELSE v_lose_fee END;
  v_b_fee := CASE WHEN p_winner_team = 'B' THEN v_win_fee ELSE v_lose_fee END;

  INSERT INTO public.matches (
    group_id, match_date, match_number,
    team_a_player1, team_a_player2, team_b_player1, team_b_player2,
    winner_team, created_by
  )
  VALUES (
    p_group_id, p_match_date, p_match_number,
    p_team_a1, p_team_a2, p_team_b1, p_team_b2,
    p_winner_team, auth.uid()
  )
  RETURNING id INTO v_match_id;

  INSERT INTO public.obligations (group_id, match_id, member_id, amount, remaining_amount)
  VALUES
    (p_group_id, v_match_id, p_team_a1, v_a_fee, v_a_fee),
    (p_group_id, v_match_id, p_team_a2, v_a_fee, v_a_fee),
    (p_group_id, v_match_id, p_team_b1, v_b_fee, v_b_fee),
    (p_group_id, v_match_id, p_team_b2, v_b_fee, v_b_fee);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, new_value)
  VALUES (
    p_group_id, auth.uid(), 'CREATE', 'MATCH', v_match_id::TEXT,
    jsonb_build_object('matchDate', p_match_date, 'matchNumber', p_match_number, 'winnerTeam', p_winner_team)
  );

  v_existing := jsonb_build_object('id', v_match_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'CREATE_MATCH', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_update_match(
  p_group_id UUID,
  p_match_id UUID,
  p_match_date DATE,
  p_match_number INT,
  p_team_a1 UUID,
  p_team_a2 UUID,
  p_team_b1 UUID,
  p_team_b2 UUID,
  p_winner_team TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_old RECORD;
  v_win_fee BIGINT;
  v_lose_fee BIGINT;
  v_a_fee BIGINT;
  v_b_fee BIGINT;
  v_affected UUID[];
  v_pid UUID;
  v_valid_players INT;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được sửa trận đấu.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  SELECT * INTO v_old FROM public.matches WHERE id = p_match_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy trận đấu.';
  END IF;

  SELECT COUNT(*) INTO v_valid_players
  FROM public.group_members
  WHERE group_id = p_group_id AND id IN (p_team_a1, p_team_a2, p_team_b1, p_team_b2);

  IF v_valid_players <> 4 THEN
    RAISE EXCEPTION 'Phải chọn đủ 4 thành viên khác nhau thuộc nhóm.';
  END IF;

  SELECT winner_fee_per_person, loser_fee_per_person
  INTO v_win_fee, v_lose_fee
  FROM public.group_settings WHERE group_id = p_group_id;

  v_win_fee := COALESCE(v_win_fee, 5000);
  v_lose_fee := COALESCE(v_lose_fee, 10000);
  v_a_fee := CASE WHEN p_winner_team = 'A' THEN v_win_fee ELSE v_lose_fee END;
  v_b_fee := CASE WHEN p_winner_team = 'B' THEN v_win_fee ELSE v_lose_fee END;

  v_affected := ARRAY(
    SELECT DISTINCT x FROM unnest(ARRAY[
      v_old.team_a_player1, v_old.team_a_player2, v_old.team_b_player1, v_old.team_b_player2,
      p_team_a1, p_team_a2, p_team_b1, p_team_b2
    ]) AS x
  );

  UPDATE public.matches
  SET match_date = p_match_date,
      match_number = p_match_number,
      team_a_player1 = p_team_a1,
      team_a_player2 = p_team_a2,
      team_b_player1 = p_team_b1,
      team_b_player2 = p_team_b2,
      winner_team = p_winner_team,
      updated_at = NOW()
  WHERE id = p_match_id;

  -- Xóa obligation của người không còn trong trận, cập nhật/thêm obligation cho 4 người mới
  DELETE FROM public.obligations
  WHERE match_id = p_match_id
    AND member_id NOT IN (p_team_a1, p_team_a2, p_team_b1, p_team_b2);

  INSERT INTO public.obligations (group_id, match_id, member_id, amount, remaining_amount)
  VALUES
    (p_group_id, p_match_id, p_team_a1, v_a_fee, v_a_fee),
    (p_group_id, p_match_id, p_team_a2, v_a_fee, v_a_fee),
    (p_group_id, p_match_id, p_team_b1, v_b_fee, v_b_fee),
    (p_group_id, p_match_id, p_team_b2, v_b_fee, v_b_fee)
  ON CONFLICT (match_id, member_id) DO UPDATE
  SET amount = EXCLUDED.amount,
      remaining_amount = EXCLUDED.amount;

  FOREACH v_pid IN ARRAY v_affected LOOP
    PERFORM public._recompute_member_fifo(p_group_id, v_pid);
  END LOOP;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id, auth.uid(), 'UPDATE', 'MATCH', p_match_id::TEXT,
    to_jsonb(v_old),
    jsonb_build_object('matchDate', p_match_date, 'matchNumber', p_match_number, 'winnerTeam', p_winner_team)
  );

  v_existing := jsonb_build_object('id', p_match_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'UPDATE_MATCH', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_delete_match(
  p_group_id UUID,
  p_match_id UUID,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_old RECORD;
  v_affected UUID[];
  v_pid UUID;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được xóa trận đấu.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  SELECT * INTO v_old FROM public.matches WHERE id = p_match_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy trận đấu.';
  END IF;

  v_affected := ARRAY[v_old.team_a_player1, v_old.team_a_player2, v_old.team_b_player1, v_old.team_b_player2];

  DELETE FROM public.matches WHERE id = p_match_id; -- cascade deletes obligations & allocations

  FOREACH v_pid IN ARRAY v_affected LOOP
    PERFORM public._recompute_member_fifo(p_group_id, v_pid);
  END LOOP;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value)
  VALUES (p_group_id, auth.uid(), 'DELETE', 'MATCH', p_match_id::TEXT, to_jsonb(v_old));

  v_existing := jsonb_build_object('deleted', p_match_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'DELETE_MATCH', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

-- =====================================================================
-- 6. THU TIỀN: TẠO / SỬA / HỦY NGUYÊN TỬ + FIFO + KIỂM TRA SỐ DƯ LỊCH SỬ
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_payment(
  p_group_id UUID,
  p_member_id UUID,
  p_amount BIGINT,
  p_paid_at TIMESTAMPTZ,
  p_note TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_payment_id UUID;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được ghi nhận thu tiền.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Số tiền thanh toán phải là số nguyên VNĐ lớn hơn 0.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  INSERT INTO public.payments (group_id, member_id, amount, paid_at, note, created_by)
  VALUES (p_group_id, p_member_id, p_amount, p_paid_at, COALESCE(trim(p_note), ''), auth.uid())
  RETURNING id INTO v_payment_id;

  PERFORM public._recompute_member_fifo(p_group_id, p_member_id);
  PERFORM public._validate_fund_balance_history(p_group_id);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, new_value)
  VALUES (
    p_group_id, auth.uid(), 'CREATE', 'PAYMENT', v_payment_id::TEXT,
    jsonb_build_object('memberId', p_member_id, 'amount', p_amount, 'paidAt', p_paid_at)
  );

  v_existing := jsonb_build_object('id', v_payment_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'CREATE_PAYMENT', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_update_payment(
  p_group_id UUID,
  p_payment_id UUID,
  p_amount BIGINT,
  p_paid_at TIMESTAMPTZ,
  p_note TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_old RECORD;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được sửa giao dịch thu tiền.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Số tiền thanh toán phải lớn hơn 0.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  SELECT * INTO v_old FROM public.payments WHERE id = p_payment_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy giao dịch thu tiền.';
  END IF;

  UPDATE public.payments
  SET amount = p_amount,
      paid_at = p_paid_at,
      note = COALESCE(trim(p_note), ''),
      updated_at = NOW()
  WHERE id = p_payment_id;

  PERFORM public._recompute_member_fifo(p_group_id, v_old.member_id);
  PERFORM public._validate_fund_balance_history(p_group_id);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id, auth.uid(), 'UPDATE', 'PAYMENT', p_payment_id::TEXT,
    to_jsonb(v_old),
    jsonb_build_object('amount', p_amount, 'paidAt', p_paid_at)
  );

  v_existing := jsonb_build_object('id', p_payment_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'UPDATE_PAYMENT', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_delete_payment(
  p_group_id UUID,
  p_payment_id UUID,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_old RECORD;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được hủy giao dịch thu tiền.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  SELECT * INTO v_old FROM public.payments WHERE id = p_payment_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy giao dịch thu tiền.';
  END IF;

  DELETE FROM public.payments WHERE id = p_payment_id;

  PERFORM public._recompute_member_fifo(p_group_id, v_old.member_id);
  PERFORM public._validate_fund_balance_history(p_group_id);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value)
  VALUES (p_group_id, auth.uid(), 'DELETE', 'PAYMENT', p_payment_id::TEXT, to_jsonb(v_old));

  v_existing := jsonb_build_object('deleted', p_payment_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'DELETE_PAYMENT', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

-- =====================================================================
-- 7. CHI QUỸ & DANH MỤC CHI (CHỈ ADMIN)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rpc_create_expense(
  p_group_id UUID,
  p_expense_date DATE,
  p_amount BIGINT,
  p_category_id UUID,
  p_description TEXT,
  p_paid_by TEXT,
  p_note TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_expense_id UUID;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được ghi nhận chi quỹ.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Số tiền chi phải lớn hơn 0.';
  END IF;
  IF length(trim(COALESCE(p_description, ''))) = 0 THEN
    RAISE EXCEPTION 'Nội dung chi không được để trống.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  INSERT INTO public.expenses (group_id, expense_date, amount, category_id, description, paid_by, note, created_by)
  VALUES (
    p_group_id, p_expense_date, p_amount, p_category_id,
    trim(p_description), COALESCE(trim(p_paid_by), ''), COALESCE(trim(p_note), ''), auth.uid()
  )
  RETURNING id INTO v_expense_id;

  PERFORM public._validate_fund_balance_history(p_group_id);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, new_value)
  VALUES (
    p_group_id, auth.uid(), 'CREATE', 'EXPENSE', v_expense_id::TEXT,
    jsonb_build_object('expenseDate', p_expense_date, 'amount', p_amount, 'description', trim(p_description))
  );

  v_existing := jsonb_build_object('id', v_expense_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'CREATE_EXPENSE', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_update_expense(
  p_group_id UUID,
  p_expense_id UUID,
  p_expense_date DATE,
  p_amount BIGINT,
  p_category_id UUID,
  p_description TEXT,
  p_paid_by TEXT,
  p_note TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_old RECORD;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được sửa khoản chi.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Số tiền chi phải lớn hơn 0.';
  END IF;
  IF length(trim(COALESCE(p_description, ''))) = 0 THEN
    RAISE EXCEPTION 'Nội dung chi không được để trống.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  SELECT * INTO v_old FROM public.expenses WHERE id = p_expense_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy khoản chi.';
  END IF;

  UPDATE public.expenses
  SET expense_date = p_expense_date,
      amount = p_amount,
      category_id = p_category_id,
      description = trim(p_description),
      paid_by = COALESCE(trim(p_paid_by), ''),
      note = COALESCE(trim(p_note), ''),
      updated_at = NOW()
  WHERE id = p_expense_id;

  PERFORM public._validate_fund_balance_history(p_group_id);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id, auth.uid(), 'UPDATE', 'EXPENSE', p_expense_id::TEXT,
    to_jsonb(v_old),
    jsonb_build_object('expenseDate', p_expense_date, 'amount', p_amount, 'description', trim(p_description))
  );

  v_existing := jsonb_build_object('id', p_expense_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'UPDATE_EXPENSE', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_delete_expense(
  p_group_id UUID,
  p_expense_id UUID,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_old RECORD;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được xóa khoản chi.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  SELECT * INTO v_old FROM public.expenses WHERE id = p_expense_id AND group_id = p_group_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy khoản chi.';
  END IF;

  DELETE FROM public.expenses WHERE id = p_expense_id;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value)
  VALUES (p_group_id, auth.uid(), 'DELETE', 'EXPENSE', p_expense_id::TEXT, to_jsonb(v_old));

  v_existing := jsonb_build_object('deleted', p_expense_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'DELETE_EXPENSE', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_manage_expense_category(
  p_group_id UUID,
  p_category_id UUID DEFAULT NULL,
  p_name TEXT DEFAULT NULL,
  p_active BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được quản lý danh mục chi.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_category_id IS NULL THEN
    IF length(trim(COALESCE(p_name, ''))) = 0 THEN
      RAISE EXCEPTION 'Tên danh mục không được để trống.';
    END IF;
    INSERT INTO public.expense_categories (group_id, name, active)
    VALUES (p_group_id, trim(p_name), TRUE)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.expense_categories
    SET name = COALESCE(NULLIF(trim(p_name), ''), name),
        active = COALESCE(p_active, active)
    WHERE id = p_category_id AND group_id = p_group_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Không tìm thấy danh mục chi.';
    END IF;
  END IF;

  RETURN jsonb_build_object('id', v_id);
END;
$$;

-- =====================================================================
-- 8. CÔNG CỤ CHUYỂN ĐỔI DỮ LIỆU TỪ BACKUP JSON INDEXEDDB LÊN SUPABASE (CHỈ ADMIN)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rpc_import_legacy_backup(
  p_group_id UUID,
  p_payload JSONB,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_existing_matches INT;
  v_data JSONB;
  v_m JSONB;
  v_cat JSONB;
  v_match JSONB;
  v_pay JSONB;
  v_exp JSONB;
  v_mapped_rec RECORD;
  v_new_id UUID;
  v_member_map JSONB := '{}'::jsonb;
  v_cat_map JSONB := '{}'::jsonb;
  v_cat_id UUID;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được nhập dữ liệu chuyển đổi.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  -- Chặn nhập đè nếu nhóm trên Supabase đã có dữ liệu trận đấu/thu/chi để tránh trùng lặp
  SELECT COUNT(*) INTO v_existing_matches FROM public.matches WHERE group_id = p_group_id;
  IF v_existing_matches > 0 THEN
    RAISE EXCEPTION 'Nhóm trên Supabase đã có sẵn dữ liệu (% trận đấu). Chỉ hỗ trợ nhập chuyển đổi vào nhóm chưa có giao dịch để tránh trùng lặp dữ liệu.', v_existing_matches;
  END IF;

  v_data := p_payload->'data';
  IF v_data IS NULL THEN
    RAISE EXCEPTION 'Payload JSON không hợp lệ (thiếu khối data).';
  END IF;

  -- 1. Tạo / ánh xạ danh mục chi
  FOR v_cat IN SELECT * FROM jsonb_array_elements(COALESCE(v_data->'expenseCategories', '[]'::jsonb)) LOOP
    SELECT id INTO v_cat_id
    FROM public.expense_categories
    WHERE group_id = p_group_id AND lower(name) = lower(trim(v_cat->>'name'))
    LIMIT 1;

    IF v_cat_id IS NULL THEN
      INSERT INTO public.expense_categories (group_id, name, active)
      VALUES (p_group_id, trim(v_cat->>'name'), COALESCE((v_cat->>'active')::BOOLEAN, TRUE))
      RETURNING id INTO v_cat_id;
    END IF;
    v_cat_map := jsonb_set(v_cat_map, ARRAY[v_cat->>'id'], to_jsonb(v_cat_id::TEXT));
  END LOOP;

  -- 2. Tạo thành viên mới (giữ nguyên ADMIN hiện tại bằng cách không xóa member đang liên kết auth.uid())
  FOR v_m IN SELECT * FROM jsonb_array_elements(COALESCE(v_data->'members', '[]'::jsonb)) LOOP
    INSERT INTO public.group_members (group_id, name, avatar, role, active)
    VALUES (
      p_group_id,
      trim(v_m->>'name'),
      COALESCE(v_m->>'avatar', ''),
      'MEMBER',
      COALESCE((v_m->>'active')::BOOLEAN, TRUE)
    )
    RETURNING id INTO v_new_id;
    v_member_map := jsonb_set(v_member_map, ARRAY[v_m->>'id'], to_jsonb(v_new_id::TEXT));
  END LOOP;

  -- 3. Nhập trận đấu & tự động tạo obligations
  FOR v_match IN SELECT * FROM jsonb_array_elements(COALESCE(v_data->'matches', '[]'::jsonb)) LOOP
    INSERT INTO public.matches (
      group_id, match_date, match_number,
      team_a_player1, team_a_player2, team_b_player1, team_b_player2,
      winner_team, created_by
    )
    VALUES (
      p_group_id,
      (v_match->>'matchDate')::DATE,
      (v_match->>'matchNumber')::INT,
      (v_member_map->>(v_match->'teamA'->>0))::UUID,
      (v_member_map->>(v_match->'teamA'->>1))::UUID,
      (v_member_map->>(v_match->'teamB'->>0))::UUID,
      (v_member_map->>(v_match->'teamB'->>1))::UUID,
      v_match->>'winnerTeam',
      auth.uid()
    )
    RETURNING id INTO v_new_id;

    INSERT INTO public.obligations (group_id, match_id, member_id, amount, remaining_amount)
    VALUES
      (p_group_id, v_new_id, (v_member_map->>(v_match->'teamA'->>0))::UUID, CASE WHEN v_match->>'winnerTeam' = 'A' THEN 5000 ELSE 10000 END, CASE WHEN v_match->>'winnerTeam' = 'A' THEN 5000 ELSE 10000 END),
      (p_group_id, v_new_id, (v_member_map->>(v_match->'teamA'->>1))::UUID, CASE WHEN v_match->>'winnerTeam' = 'A' THEN 5000 ELSE 10000 END, CASE WHEN v_match->>'winnerTeam' = 'A' THEN 5000 ELSE 10000 END),
      (p_group_id, v_new_id, (v_member_map->>(v_match->'teamB'->>0))::UUID, CASE WHEN v_match->>'winnerTeam' = 'B' THEN 5000 ELSE 10000 END, CASE WHEN v_match->>'winnerTeam' = 'B' THEN 5000 ELSE 10000 END),
      (p_group_id, v_new_id, (v_member_map->>(v_match->'teamB'->>1))::UUID, CASE WHEN v_match->>'winnerTeam' = 'B' THEN 5000 ELSE 10000 END, CASE WHEN v_match->>'winnerTeam' = 'B' THEN 5000 ELSE 10000 END);
  END LOOP;

  -- 4. Nhập giao dịch thu tiền & tính lại FIFO cho từng thành viên
  FOR v_pay IN SELECT * FROM jsonb_array_elements(COALESCE(v_data->'payments', '[]'::jsonb)) LOOP
    INSERT INTO public.payments (group_id, member_id, amount, paid_at, note, created_by)
    VALUES (
      p_group_id,
      (v_member_map->>(v_pay->>'memberId'))::UUID,
      (v_pay->>'amount')::BIGINT,
      (v_pay->>'paidAt')::TIMESTAMPTZ,
      COALESCE(v_pay->>'note', ''),
      auth.uid()
    );
  END LOOP;

  FOR v_mapped_rec IN SELECT value FROM jsonb_each_text(v_member_map) LOOP
    PERFORM public._recompute_member_fifo(p_group_id, v_mapped_rec.value::UUID);
  END LOOP;

  -- 5. Nhập chi quỹ & kiểm tra toàn vẹn số dư lịch sử
  FOR v_exp IN SELECT * FROM jsonb_array_elements(COALESCE(v_data->'expenses', '[]'::jsonb)) LOOP
    INSERT INTO public.expenses (group_id, expense_date, amount, category_id, description, paid_by, note, created_by)
    VALUES (
      p_group_id,
      (v_exp->>'expenseDate')::DATE,
      (v_exp->>'amount')::BIGINT,
      (v_cat_map->>(v_exp->>'categoryId'))::UUID,
      trim(v_exp->>'description'),
      COALESCE(v_exp->>'paidBy', ''),
      COALESCE(v_exp->>'note', ''),
      auth.uid()
    );
  END LOOP;

  PERFORM public._validate_fund_balance_history(p_group_id);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, new_value)
  VALUES (
    p_group_id, auth.uid(), 'RESTORE', 'SYSTEM', 'legacy-import',
    jsonb_build_object(
      'members', jsonb_array_length(COALESCE(v_data->'members', '[]'::jsonb)),
      'matches', jsonb_array_length(COALESCE(v_data->'matches', '[]'::jsonb)),
      'payments', jsonb_array_length(COALESCE(v_data->'payments', '[]'::jsonb)),
      'expenses', jsonb_array_length(COALESCE(v_data->'expenses', '[]'::jsonb))
    )
  );

  v_existing := jsonb_build_object('imported', TRUE);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'IMPORT_LEGACY', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;
