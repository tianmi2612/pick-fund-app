-- 005_public_guest_view.sql: Chế độ xem công khai không cần đăng nhập (Phương án 1)
-- Cho phép bất kỳ ai mở link đều xem được số dư quỹ, trận đấu, công nợ và chi quỹ ở chế độ CHỈ XEM.
-- Mọi thao tác thêm/sửa/xóa vẫn bắt buộc đăng nhập tài khoản ADMIN qua Supabase Auth.

ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS public_read_enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- Hàm kiểm tra nhóm có cho phép xem công khai không
CREATE OR REPLACE FUNCTION public.is_public_group(p_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.groups g
    WHERE g.id = p_group_id
      AND g.public_read_enabled = TRUE
  );
$$;

-- Chính sách SELECT công khai CHỈ áp dụng cho các bảng không chứa thông tin định danh cá nhân (không chứa email/user_id/audit)
DROP POLICY IF EXISTS "groups_select_public" ON public.groups;
CREATE POLICY "groups_select_public" ON public.groups
  FOR SELECT USING (public_read_enabled = TRUE);

DROP POLICY IF EXISTS "group_settings_select_public" ON public.group_settings;
CREATE POLICY "group_settings_select_public" ON public.group_settings
  FOR SELECT USING (public.is_public_group(group_id));

DROP POLICY IF EXISTS "matches_select_public" ON public.matches;
CREATE POLICY "matches_select_public" ON public.matches
  FOR SELECT USING (public.is_public_group(group_id));

DROP POLICY IF EXISTS "expense_categories_select_public" ON public.expense_categories;
CREATE POLICY "expense_categories_select_public" ON public.expense_categories
  FOR SELECT USING (public.is_public_group(group_id));

DROP POLICY IF EXISTS "expenses_select_public" ON public.expenses;
CREATE POLICY "expenses_select_public" ON public.expenses
  FOR SELECT USING (public.is_public_group(group_id));

-- Kích hoạt Realtime trên bảng groups để thông báo cập nhật công khai khi thu tiền/thành viên thay đổi
ALTER TABLE public.groups REPLICA IDENTITY FULL;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.groups;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE OR REPLACE FUNCTION public._touch_group_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.groups
  SET updated_at = NOW()
  WHERE id = COALESCE(NEW.group_id, OLD.group_id);
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_group_on_payments ON public.payments;
CREATE TRIGGER trg_touch_group_on_payments
  AFTER INSERT OR UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public._touch_group_updated_at();

DROP TRIGGER IF EXISTS trg_touch_group_on_members ON public.group_members;
CREATE TRIGGER trg_touch_group_on_members
  AFTER INSERT OR UPDATE OR DELETE ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION public._touch_group_updated_at();

-- Liệt kê các nhóm cho phép xem công khai (trả về id và tên nhóm)
CREATE OR REPLACE FUNCTION public.rpc_list_public_groups()
RETURNS TABLE (
  group_id UUID,
  group_name TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT g.id AS group_id, g.name AS group_name
  FROM public.groups g
  WHERE g.public_read_enabled = TRUE
  ORDER BY g.created_at ASC;
$$;

-- Lấy toàn bộ ảnh chụp dữ liệu chỉ-xem cho chế độ khách (ẩn hoàn toàn user_id, email, role, audit_logs, idempotency_keys)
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
    COALESCE(overdue_calendar_days, 2),
    COALESCE(timezone, 'Asia/Ho_Chi_Minh'),
    COALESCE(schema_version, 1)
  INTO v_winner_fee, v_loser_fee, v_overdue_days, v_tz, v_schema_ver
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

-- ADMIN bật/tắt chế độ xem công khai không cần đăng nhập
CREATE OR REPLACE FUNCTION public.rpc_set_public_read(p_group_id UUID, p_enabled BOOLEAN)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev BOOLEAN;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (ADMIN) mới có quyền thay đổi chế độ xem công khai.';
  END IF;

  SELECT public_read_enabled INTO v_prev
  FROM public.groups
  WHERE id = p_group_id
  FOR UPDATE;

  UPDATE public.groups
  SET public_read_enabled = p_enabled,
      updated_at = NOW()
  WHERE id = p_group_id;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id,
    auth.uid(),
    'UPDATE',
    'SETTINGS',
    p_group_id::TEXT,
    jsonb_build_object('publicReadEnabled', v_prev),
    jsonb_build_object('publicReadEnabled', p_enabled)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_list_public_groups() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_group_snapshot(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_set_public_read(UUID, BOOLEAN) TO authenticated;
