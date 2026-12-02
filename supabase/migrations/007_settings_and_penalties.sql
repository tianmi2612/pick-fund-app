-- 007_settings_and_penalties.sql:
-- 1. Cho phép ADMIN chỉnh sửa quy tắc tài chính (tiền thắng, tiền thua, mức phạt mặc định, hạn nộp)
-- 2. Hỗ trợ thu tiền phạt đi trễ (LATE_FEE) và phạt bỏ buổi (ABSENT_FEE) tách biệt với công nợ trận đấu

-- =====================================================================
-- 1. BỔ SUNG CỘT CẤU HÌNH PHẠT VÀO group_settings
-- =====================================================================
ALTER TABLE public.group_settings
  ADD COLUMN IF NOT EXISTS late_fee_amount BIGINT NOT NULL DEFAULT 20000 CHECK (late_fee_amount >= 0),
  ADD COLUMN IF NOT EXISTS absent_fee_amount BIGINT NOT NULL DEFAULT 50000 CHECK (absent_fee_amount >= 0);

-- =====================================================================
-- 2. MỞ RỘNG obligations VÀ payments CHO PHẠT ĐI TRỄ / BỎ BUỔI
-- =====================================================================
ALTER TABLE public.obligations
  ALTER COLUMN match_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'MATCH',
  ADD COLUMN IF NOT EXISTS occurred_date DATE,
  ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT '';

ALTER TABLE public.obligations
  DROP CONSTRAINT IF EXISTS chk_obligations_source_type;
ALTER TABLE public.obligations
  ADD CONSTRAINT chk_obligations_source_type
  CHECK (source_type IN ('MATCH', 'LATE_FEE', 'ABSENT_FEE'));

ALTER TABLE public.obligations
  DROP CONSTRAINT IF EXISTS chk_obligations_match_or_penalty;
ALTER TABLE public.obligations
  ADD CONSTRAINT chk_obligations_match_or_penalty
  CHECK (
    (source_type = 'MATCH' AND match_id IS NOT NULL)
    OR (source_type IN ('LATE_FEE', 'ABSENT_FEE') AND match_id IS NULL)
  );

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS payment_type TEXT NOT NULL DEFAULT 'MATCH',
  ADD COLUMN IF NOT EXISTS linked_obligation_id UUID REFERENCES public.obligations(id) ON DELETE SET NULL;

ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS chk_payments_type;
ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_type
  CHECK (payment_type IN ('MATCH', 'LATE_FEE', 'ABSENT_FEE'));

CREATE INDEX IF NOT EXISTS idx_obligations_group_source ON public.obligations(group_id, source_type);
CREATE INDEX IF NOT EXISTS idx_payments_group_type ON public.payments(group_id, payment_type);

-- =====================================================================
-- 3. CẬP NHẬT HÀM PHÂN BỔ FIFO: TÁCH BẠCH TIỀN TRẬN ĐẤU VÀ TIỀN PHẠT
-- =====================================================================
CREATE OR REPLACE FUNCTION public._recompute_member_fifo(p_group_id UUID, p_member_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_match_obligated BIGINT := 0;
  v_match_paid BIGINT := 0;
  v_member_name TEXT;
  v_pay RECORD;
  v_ob RECORD;
  v_rem_pay BIGINT;
  v_alloc BIGINT;
BEGIN
  SELECT name INTO v_member_name
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  SELECT COALESCE(SUM(amount), 0) INTO v_match_obligated
  FROM public.obligations
  WHERE group_id = p_group_id
    AND member_id = p_member_id
    AND source_type = 'MATCH';

  SELECT COALESCE(SUM(amount), 0) INTO v_match_paid
  FROM public.payments
  WHERE group_id = p_group_id
    AND member_id = p_member_id
    AND payment_type = 'MATCH';

  IF v_match_paid > v_match_obligated THEN
    RAISE EXCEPTION 'Thao tác bị chặn: Tổng tiền đã thu trận đấu của % (% đ) vượt quá tổng nghĩa vụ trận đấu phải đóng (% đ). Vui lòng sửa hoặc hủy giao dịch thu tiền liên quan trước.',
      COALESCE(v_member_name, 'thành viên'), v_match_paid, v_match_obligated;
  END IF;

  -- Xóa phân bổ cũ và đặt lại remaining_amount = amount cho thành viên
  DELETE FROM public.payment_allocations
  WHERE group_id = p_group_id
    AND payment_id IN (
      SELECT id FROM public.payments WHERE group_id = p_group_id AND member_id = p_member_id
    );

  UPDATE public.obligations
  SET remaining_amount = amount
  WHERE group_id = p_group_id AND member_id = p_member_id;

  -- 1. Phân bổ trực tiếp 1-1 cho các giao dịch thu tiền phạt (đi trễ / bỏ buổi)
  FOR v_pay IN
    SELECT id, amount, linked_obligation_id
    FROM public.payments
    WHERE group_id = p_group_id
      AND member_id = p_member_id
      AND payment_type IN ('LATE_FEE', 'ABSENT_FEE')
      AND linked_obligation_id IS NOT NULL
    ORDER BY paid_at ASC, created_at ASC, id ASC
  LOOP
    INSERT INTO public.payment_allocations (group_id, payment_id, obligation_id, allocated_amount)
    VALUES (p_group_id, v_pay.id, v_pay.linked_obligation_id, v_pay.amount);

    UPDATE public.obligations
    SET remaining_amount = GREATEST(0, remaining_amount - v_pay.amount)
    WHERE id = v_pay.linked_obligation_id AND group_id = p_group_id;
  END LOOP;

  -- 2. Phân bổ FIFO cho các giao dịch thu tiền trận đấu (trận cũ nhất trước)
  FOR v_pay IN
    SELECT id, amount
    FROM public.payments
    WHERE group_id = p_group_id
      AND member_id = p_member_id
      AND payment_type = 'MATCH'
    ORDER BY paid_at ASC, created_at ASC, id ASC
  LOOP
    v_rem_pay := v_pay.amount;

    FOR v_ob IN
      SELECT o.id, o.remaining_amount
      FROM public.obligations o
      JOIN public.matches m ON m.id = o.match_id
      WHERE o.group_id = p_group_id
        AND o.member_id = p_member_id
        AND o.source_type = 'MATCH'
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
-- 4. HÀM ADMIN CẬP NHẬT QUY TẮC TÀI CHÍNH
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rpc_update_group_settings(
  p_group_id UUID,
  p_winner_fee_per_person BIGINT,
  p_loser_fee_per_person BIGINT,
  p_late_fee_amount BIGINT DEFAULT NULL,
  p_absent_fee_amount BIGINT DEFAULT NULL,
  p_overdue_calendar_days INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old RECORD;
  v_next_late BIGINT;
  v_next_absent BIGINT;
  v_next_overdue INT;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (ADMIN) mới có quyền chỉnh sửa quy tắc tài chính.';
  END IF;

  IF p_winner_fee_per_person IS NULL OR p_winner_fee_per_person < 0 THEN
    RAISE EXCEPTION 'Số tiền đội thắng phải là số nguyên VNĐ lớn hơn hoặc bằng 0.';
  END IF;

  IF p_loser_fee_per_person IS NULL OR p_loser_fee_per_person < 0 THEN
    RAISE EXCEPTION 'Số tiền đội thua phải là số nguyên VNĐ lớn hơn hoặc bằng 0.';
  END IF;

  IF p_late_fee_amount IS NOT NULL AND p_late_fee_amount < 0 THEN
    RAISE EXCEPTION 'Mức phạt đi trễ phải lớn hơn hoặc bằng 0.';
  END IF;

  IF p_absent_fee_amount IS NOT NULL AND p_absent_fee_amount < 0 THEN
    RAISE EXCEPTION 'Mức phạt bỏ buổi phải lớn hơn hoặc bằng 0.';
  END IF;

  IF p_overdue_calendar_days IS NOT NULL AND (p_overdue_calendar_days < 0 OR p_overdue_calendar_days > 365) THEN
    RAISE EXCEPTION 'Số ngày cho phép nộp phải từ 0 đến 365 ngày.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  SELECT * INTO v_old FROM public.group_settings WHERE group_id = p_group_id;

  v_next_late := COALESCE(p_late_fee_amount, v_old.late_fee_amount, 20000);
  v_next_absent := COALESCE(p_absent_fee_amount, v_old.absent_fee_amount, 50000);
  v_next_overdue := COALESCE(p_overdue_calendar_days, v_old.overdue_calendar_days, 2);

  INSERT INTO public.group_settings (
    group_id,
    winner_fee_per_person,
    loser_fee_per_person,
    late_fee_amount,
    absent_fee_amount,
    overdue_calendar_days,
    updated_at
  )
  VALUES (
    p_group_id,
    p_winner_fee_per_person,
    p_loser_fee_per_person,
    v_next_late,
    v_next_absent,
    v_next_overdue,
    NOW()
  )
  ON CONFLICT (group_id) DO UPDATE
  SET winner_fee_per_person = EXCLUDED.winner_fee_per_person,
      loser_fee_per_person = EXCLUDED.loser_fee_per_person,
      late_fee_amount = EXCLUDED.late_fee_amount,
      absent_fee_amount = EXCLUDED.absent_fee_amount,
      overdue_calendar_days = EXCLUDED.overdue_calendar_days,
      updated_at = NOW();

  UPDATE public.groups
  SET updated_at = NOW()
  WHERE id = p_group_id;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id,
    auth.uid(),
    'UPDATE',
    'SETTINGS',
    p_group_id::TEXT,
    CASE WHEN v_old IS NULL THEN NULL ELSE to_jsonb(v_old) END,
    jsonb_build_object(
      'winnerFeePerPerson', p_winner_fee_per_person,
      'loserFeePerPerson', p_loser_fee_per_person,
      'lateFeeAmount', v_next_late,
      'absentFeeAmount', v_next_absent,
      'overdueCalendarDays', v_next_overdue
    )
  );

  RETURN jsonb_build_object(
    'winnerFeePerPerson', p_winner_fee_per_person,
    'loserFeePerPerson', p_loser_fee_per_person,
    'lateFeeAmount', v_next_late,
    'absentFeeAmount', v_next_absent,
    'overdueCalendarDays', v_next_overdue
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_update_group_settings(UUID, BIGINT, BIGINT, BIGINT, BIGINT, INT) TO authenticated;

-- =====================================================================
-- 5. CẬP NHẬT THU TIỀN (TẠO / SỬA / HỦY) HỖ TRỢ PHẠT ĐI TRỄ & BỎ BUỔI
-- =====================================================================
DROP FUNCTION IF EXISTS public.rpc_create_payment(UUID, UUID, BIGINT, TIMESTAMPTZ, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.rpc_create_payment(
  p_group_id UUID,
  p_member_id UUID,
  p_amount BIGINT,
  p_paid_at TIMESTAMPTZ,
  p_note TEXT,
  p_idempotency_key TEXT,
  p_payment_type TEXT DEFAULT 'MATCH'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_payment_id UUID;
  v_ob_id UUID;
  v_type TEXT := COALESCE(NULLIF(trim(p_payment_type), ''), 'MATCH');
  v_tz TEXT := 'Asia/Ho_Chi_Minh';
  v_occurred_date DATE;
  v_clean_note TEXT := COALESCE(trim(p_note), '');
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ quản trị viên mới được ghi nhận thu tiền.';
  END IF;

  IF v_type NOT IN ('MATCH', 'LATE_FEE', 'ABSENT_FEE') THEN
    RAISE EXCEPTION 'Loại khoản thu không hợp lệ.';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Số tiền thanh toán phải là số nguyên VNĐ lớn hơn 0.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1 FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id
  ) THEN
    RAISE EXCEPTION 'Thành viên không thuộc nhóm này.';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  IF v_type IN ('LATE_FEE', 'ABSENT_FEE') THEN
    SELECT COALESCE(timezone, 'Asia/Ho_Chi_Minh') INTO v_tz
    FROM public.group_settings WHERE group_id = p_group_id;
    v_occurred_date := (p_paid_at AT TIME ZONE v_tz)::date;

    INSERT INTO public.obligations (
      group_id, match_id, member_id, source_type, occurred_date, note, amount, remaining_amount
    )
    VALUES (
      p_group_id,
      NULL,
      p_member_id,
      v_type,
      v_occurred_date,
      CASE
        WHEN length(v_clean_note) > 0 THEN v_clean_note
        WHEN v_type = 'LATE_FEE' THEN 'Phạt đi trễ'
        ELSE 'Phạt bỏ buổi'
      END,
      p_amount,
      p_amount
    )
    RETURNING id INTO v_ob_id;
  END IF;

  INSERT INTO public.payments (
    group_id, member_id, amount, paid_at, note, payment_type, linked_obligation_id, created_by
  )
  VALUES (
    p_group_id, p_member_id, p_amount, p_paid_at, v_clean_note, v_type, v_ob_id, auth.uid()
  )
  RETURNING id INTO v_payment_id;

  PERFORM public._recompute_member_fifo(p_group_id, p_member_id);
  PERFORM public._validate_fund_balance_history(p_group_id);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, new_value)
  VALUES (
    p_group_id, auth.uid(), 'CREATE', 'PAYMENT', v_payment_id::TEXT,
    jsonb_build_object(
      'memberId', p_member_id,
      'amount', p_amount,
      'paidAt', p_paid_at,
      'paymentType', v_type
    )
  );

  v_existing := jsonb_build_object('id', v_payment_id);
  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'CREATE_PAYMENT', v_existing);
  END IF;
  RETURN v_existing;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_create_payment(UUID, UUID, BIGINT, TIMESTAMPTZ, TEXT, TEXT, TEXT) TO authenticated;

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
  v_tz TEXT := 'Asia/Ho_Chi_Minh';
  v_occurred_date DATE;
  v_clean_note TEXT := COALESCE(trim(p_note), '');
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

  IF v_old.linked_obligation_id IS NOT NULL THEN
    SELECT COALESCE(timezone, 'Asia/Ho_Chi_Minh') INTO v_tz
    FROM public.group_settings WHERE group_id = p_group_id;
    v_occurred_date := (p_paid_at AT TIME ZONE v_tz)::date;

    UPDATE public.obligations
    SET amount = p_amount,
        remaining_amount = p_amount,
        occurred_date = v_occurred_date,
        note = CASE
          WHEN length(v_clean_note) > 0 THEN v_clean_note
          WHEN v_old.payment_type = 'LATE_FEE' THEN 'Phạt đi trễ'
          ELSE 'Phạt bỏ buổi'
        END
    WHERE id = v_old.linked_obligation_id AND group_id = p_group_id;
  END IF;

  UPDATE public.payments
  SET amount = p_amount,
      paid_at = p_paid_at,
      note = v_clean_note,
      updated_at = NOW()
  WHERE id = p_payment_id;

  PERFORM public._recompute_member_fifo(p_group_id, v_old.member_id);
  PERFORM public._validate_fund_balance_history(p_group_id);

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id, auth.uid(), 'UPDATE', 'PAYMENT', p_payment_id::TEXT,
    to_jsonb(v_old),
    jsonb_build_object('amount', p_amount, 'paidAt', p_paid_at, 'paymentType', v_old.payment_type)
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

  IF v_old.linked_obligation_id IS NOT NULL THEN
    DELETE FROM public.obligations
    WHERE id = v_old.linked_obligation_id AND group_id = p_group_id;
  END IF;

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
-- 6. CẬP NHẬT TRUY VẤN TỔNG QUAN & SNAPSHOT CÔNG KHAI (BAO GỒM PHẠT & CÀI ĐẶT MỚI)
-- =====================================================================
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
  LEFT JOIN public.matches m ON m.id = o.match_id
  WHERE o.group_id = p_group_id
    AND COALESCE(m.match_date, o.occurred_date) = v_today;

  SELECT COALESCE(SUM(amount), 0) INTO v_today_collected
  FROM public.payments
  WHERE group_id = p_group_id AND (paid_at AT TIME ZONE v_tz)::date = v_today;

  SELECT COUNT(DISTINCT o.member_id)::INT INTO v_overdue_members
  FROM public.obligations o
  LEFT JOIN public.matches m ON m.id = o.match_id
  WHERE o.group_id = p_group_id
    AND o.remaining_amount > 0
    AND COALESCE(m.match_date, o.occurred_date) IS NOT NULL
    AND (v_today - COALESCE(m.match_date, o.occurred_date)) > v_overdue_days;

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

CREATE OR REPLACE FUNCTION public.rpc_get_public_group_snapshot(p_group_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group_name TEXT;
  v_tz TEXT := 'Asia/Ho_Chi_Minh';
  v_today DATE;
  v_overdue_days INT := 2;
  v_winner_fee BIGINT := 5000;
  v_loser_fee BIGINT := 10000;
  v_late_fee BIGINT := 20000;
  v_absent_fee BIGINT := 50000;
  v_schema_ver INT := 1;
  v_total_obligated BIGINT := 0;
  v_total_collected BIGINT := 0;
  v_total_expenses BIGINT := 0;
  v_today_obligated BIGINT := 0;
  v_today_collected BIGINT := 0;
  v_overdue_members INT := 0;
  v_members JSONB;
  v_matches JSONB;
  v_obligations JSONB;
  v_payments JSONB;
  v_allocations JSONB;
  v_expenses JSONB;
  v_categories JSONB;
BEGIN
  SELECT g.name INTO v_group_name
  FROM public.groups g
  WHERE g.id = p_group_id AND g.public_read_enabled = TRUE;

  IF v_group_name IS NULL THEN
    RAISE EXCEPTION 'Nhóm không tồn tại hoặc đã tắt chế độ xem công khai.';
  END IF;

  SELECT
    COALESCE(winner_fee_per_person, 5000),
    COALESCE(loser_fee_per_person, 10000),
    COALESCE(late_fee_amount, 20000),
    COALESCE(absent_fee_amount, 50000),
    COALESCE(overdue_calendar_days, 2),
    COALESCE(timezone, 'Asia/Ho_Chi_Minh'),
    COALESCE(schema_version, 1)
  INTO v_winner_fee, v_loser_fee, v_late_fee, v_absent_fee, v_overdue_days, v_tz, v_schema_ver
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
  LEFT JOIN public.matches m ON m.id = o.match_id
  WHERE o.group_id = p_group_id
    AND COALESCE(m.match_date, o.occurred_date) = v_today;

  SELECT COALESCE(SUM(amount), 0) INTO v_today_collected
  FROM public.payments
  WHERE group_id = p_group_id AND (paid_at AT TIME ZONE v_tz)::date = v_today;

  SELECT COUNT(DISTINCT o.member_id)::INT INTO v_overdue_members
  FROM public.obligations o
  LEFT JOIN public.matches m ON m.id = o.match_id
  WHERE o.group_id = p_group_id
    AND o.remaining_amount > 0
    AND COALESCE(m.match_date, o.occurred_date) IS NOT NULL
    AND (v_today - COALESCE(m.match_date, o.occurred_date)) > v_overdue_days;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', gm.id,
    'name', gm.name,
    'avatar', gm.avatar,
    'active', gm.active,
    'createdAt', gm.created_at,
    'updatedAt', gm.updated_at
  ) ORDER BY gm.created_at ASC), '[]'::jsonb)
  INTO v_members
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'matchDate', m.match_date,
    'matchNumber', m.match_number,
    'teamA', jsonb_build_array(m.team_a_player1, m.team_a_player2),
    'teamB', jsonb_build_array(m.team_b_player1, m.team_b_player2),
    'winnerTeam', m.winner_team,
    'createdAt', m.created_at,
    'updatedAt', m.updated_at
  ) ORDER BY m.match_date DESC, m.match_number DESC), '[]'::jsonb)
  INTO v_matches
  FROM public.matches m
  WHERE m.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', o.id,
    'matchId', o.match_id,
    'memberId', o.member_id,
    'sourceType', o.source_type,
    'occurredDate', o.occurred_date,
    'note', o.note,
    'amount', o.amount,
    'remainingAmount', o.remaining_amount,
    'createdAt', o.created_at
  )), '[]'::jsonb)
  INTO v_obligations
  FROM public.obligations o
  WHERE o.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'memberId', p.member_id,
    'amount', p.amount,
    'paidAt', p.paid_at,
    'note', p.note,
    'paymentType', p.payment_type,
    'linkedObligationId', p.linked_obligation_id,
    'createdAt', p.created_at,
    'updatedAt', p.updated_at
  ) ORDER BY p.paid_at DESC), '[]'::jsonb)
  INTO v_payments
  FROM public.payments p
  WHERE p.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', pa.id,
    'paymentId', pa.payment_id,
    'obligationId', pa.obligation_id,
    'allocatedAmount', pa.allocated_amount
  )), '[]'::jsonb)
  INTO v_allocations
  FROM public.payment_allocations pa
  WHERE pa.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'expenseDate', e.expense_date,
    'amount', e.amount,
    'categoryId', e.category_id,
    'description', e.description,
    'paidBy', e.paid_by,
    'note', e.note,
    'createdAt', e.created_at,
    'updatedAt', e.updated_at
  ) ORDER BY e.expense_date DESC), '[]'::jsonb)
  INTO v_expenses
  FROM public.expenses e
  WHERE e.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ec.id,
    'name', ec.name,
    'active', ec.active
  ) ORDER BY ec.created_at ASC), '[]'::jsonb)
  INTO v_categories
  FROM public.expense_categories ec
  WHERE ec.group_id = p_group_id;

  RETURN jsonb_build_object(
    'groupName', v_group_name,
    'members', v_members,
    'matches', v_matches,
    'obligations', v_obligations,
    'payments', v_payments,
    'paymentAllocations', v_allocations,
    'expenses', v_expenses,
    'expenseCategories', v_categories,
    'settings', jsonb_build_object(
      'id', p_group_id,
      'winnerFeePerPerson', v_winner_fee,
      'loserFeePerPerson', v_loser_fee,
      'lateFeeAmount', v_late_fee,
      'absentFeeAmount', v_absent_fee,
      'overdueCalendarDays', v_overdue_days,
      'timezone', v_tz,
      'schemaVersion', v_schema_ver
    ),
    'overview', jsonb_build_object(
      'totalObligated', v_total_obligated,
      'totalCollected', v_total_collected,
      'totalDebt', v_total_obligated - v_total_collected,
      'totalExpenses', v_total_expenses,
      'fundBalance', v_total_collected - v_total_expenses,
      'todayObligated', v_today_obligated,
      'todayCollected', v_today_collected,
      'overdueMemberCount', v_overdue_members,
      'todayStr', to_char(v_today, 'YYYY-MM-DD')
    )
  );
END;
$$;
