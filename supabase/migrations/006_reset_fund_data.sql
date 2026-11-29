-- 006_reset_fund_data.sql: Cho phép ADMIN xóa toàn bộ dữ liệu thu chi & trận đấu để nhập lại từ đầu
-- Vẫn giữ nguyên danh sách thành viên, tài khoản liên kết, danh mục chi và cài đặt nhóm.

CREATE OR REPLACE FUNCTION public.rpc_reset_fund_data(
  p_group_id UUID,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing JSONB;
  v_deleted_matches INT := 0;
  v_deleted_obligations INT := 0;
  v_deleted_payments INT := 0;
  v_deleted_allocations INT := 0;
  v_deleted_expenses INT := 0;
  v_prev_collected BIGINT := 0;
  v_prev_expenses BIGINT := 0;
BEGIN
  IF NOT public.is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'Chỉ Quản trị viên (ADMIN) mới có quyền xóa toàn bộ dữ liệu thu chi.';
  END IF;

  PERFORM 1 FROM public.groups WHERE id = p_group_id FOR UPDATE;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT result_payload INTO v_existing
    FROM public.idempotency_keys
    WHERE group_id = p_group_id AND idempotency_key = p_idempotency_key;
    IF FOUND THEN RETURN v_existing; END IF;
  END IF;

  SELECT COUNT(*)::INT, COALESCE(SUM(amount), 0)
  INTO v_deleted_payments, v_prev_collected
  FROM public.payments WHERE group_id = p_group_id;

  SELECT COUNT(*)::INT, COALESCE(SUM(amount), 0)
  INTO v_deleted_expenses, v_prev_expenses
  FROM public.expenses WHERE group_id = p_group_id;

  SELECT COUNT(*)::INT INTO v_deleted_matches
  FROM public.matches WHERE group_id = p_group_id;

  SELECT COUNT(*)::INT INTO v_deleted_obligations
  FROM public.obligations WHERE group_id = p_group_id;

  SELECT COUNT(*)::INT INTO v_deleted_allocations
  FROM public.payment_allocations WHERE group_id = p_group_id;

  -- Xóa toàn bộ dữ liệu giao dịch thu, chi, nghĩa vụ và trận đấu theo thứ tự khóa ngoại
  DELETE FROM public.payment_allocations WHERE group_id = p_group_id;
  DELETE FROM public.payments WHERE group_id = p_group_id;
  DELETE FROM public.obligations WHERE group_id = p_group_id;
  DELETE FROM public.matches WHERE group_id = p_group_id;
  DELETE FROM public.expenses WHERE group_id = p_group_id;

  -- Cập nhật timestamp nhóm để kích hoạt đồng bộ Realtime
  UPDATE public.groups
  SET updated_at = NOW()
  WHERE id = p_group_id;

  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, old_value, new_value)
  VALUES (
    p_group_id,
    auth.uid(),
    'CLEAR_ALL',
    'SYSTEM',
    p_group_id::TEXT,
    jsonb_build_object(
      'matches', v_deleted_matches,
      'obligations', v_deleted_obligations,
      'payments', v_deleted_payments,
      'paymentAllocations', v_deleted_allocations,
      'expenses', v_deleted_expenses,
      'totalCollected', v_prev_collected,
      'totalExpenses', v_prev_expenses
    ),
    jsonb_build_object('reset', TRUE)
  );

  v_existing := jsonb_build_object(
    'reset', TRUE,
    'deletedMatches', v_deleted_matches,
    'deletedPayments', v_deleted_payments,
    'deletedExpenses', v_deleted_expenses
  );

  IF p_idempotency_key IS NOT NULL THEN
    INSERT INTO public.idempotency_keys (group_id, idempotency_key, action, result_payload)
    VALUES (p_group_id, p_idempotency_key, 'RESET_FUND_DATA', v_existing);
  END IF;

  RETURN v_existing;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_reset_fund_data(UUID, TEXT) TO authenticated;
