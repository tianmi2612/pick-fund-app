-- 002_rls_and_security.sql: Bật Row Level Security và chính sách phân quyền chặt chẽ

-- Hàm kiểm tra người dùng hiện tại có thuộc nhóm không
CREATE OR REPLACE FUNCTION public.is_group_member(p_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.group_members gm
    WHERE gm.group_id = p_group_id
      AND gm.user_id = auth.uid()
  );
$$;

-- Hàm kiểm tra người dùng hiện tại có phải ADMIN đang hoạt động của nhóm không
CREATE OR REPLACE FUNCTION public.is_group_admin(p_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.group_members gm
    WHERE gm.group_id = p_group_id
      AND gm.user_id = auth.uid()
      AND gm.role = 'ADMIN'
      AND gm.active = TRUE
  );
$$;

-- Lấy member_id của tài khoản đang đăng nhập trong nhóm
CREATE OR REPLACE FUNCTION public.current_member_id(p_group_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT gm.id
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id
    AND gm.user_id = auth.uid()
  LIMIT 1;
$$;

-- Bật RLS trên tất cả các bảng
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obligations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

-- 1. groups: Chỉ thành viên thuộc nhóm được xem; chỉ ADMIN được sửa tên nhóm
CREATE POLICY "groups_select_member" ON public.groups
  FOR SELECT USING (public.is_group_member(id));

CREATE POLICY "groups_update_admin" ON public.groups
  FOR UPDATE USING (public.is_group_admin(id))
  WITH CHECK (public.is_group_admin(id));

-- 2. profiles: Chỉ xem được hồ sơ của chính mình; ADMIN chỉ xem được hồ sơ thành viên trong nhóm mình quản lý
CREATE POLICY "profiles_select_self_or_group_admin" ON public.profiles
  FOR SELECT USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.group_members target_gm
      JOIN public.group_members admin_gm ON admin_gm.group_id = target_gm.group_id
      WHERE target_gm.user_id = profiles.id
        AND admin_gm.user_id = auth.uid()
        AND admin_gm.role = 'ADMIN'
        AND admin_gm.active = TRUE
    )
  );

CREATE POLICY "profiles_update_self" ON public.profiles
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- 3. group_members: Thành viên trong nhóm được xem danh sách thành viên (để hiển thị đội hình trận đấu);
--    mọi thao tác ghi bắt buộc đi qua RPC của ADMIN (không cho user tự nâng role).
CREATE POLICY "group_members_select_member" ON public.group_members
  FOR SELECT USING (public.is_group_member(group_id));

-- 4. group_settings: Thành viên được xem cấu hình phí; chỉ ADMIN được sửa qua RPC
CREATE POLICY "group_settings_select_member" ON public.group_settings
  FOR SELECT USING (public.is_group_member(group_id));

-- 5. matches: Thành viên được xem kết quả trận đấu; chỉ ADMIN được ghi qua RPC
CREATE POLICY "matches_select_member" ON public.matches
  FOR SELECT USING (public.is_group_member(group_id));

-- 6. obligations: ADMIN xem toàn bộ; MEMBER CHỈ xem khoản phải đóng của chính mình
CREATE POLICY "obligations_select_scoped" ON public.obligations
  FOR SELECT USING (
    public.is_group_admin(group_id)
    OR member_id = public.current_member_id(group_id)
  );

-- 7. payments: ADMIN xem toàn bộ; MEMBER CHỈ xem lịch sử thanh toán của chính mình
CREATE POLICY "payments_select_scoped" ON public.payments
  FOR SELECT USING (
    public.is_group_admin(group_id)
    OR member_id = public.current_member_id(group_id)
  );

-- 8. payment_allocations: ADMIN xem toàn bộ; MEMBER CHỈ xem phân bổ thuộc thanh toán của chính mình
CREATE POLICY "allocations_select_scoped" ON public.payment_allocations
  FOR SELECT USING (
    public.is_group_admin(group_id)
    OR EXISTS (
      SELECT 1
      FROM public.payments p
      WHERE p.id = payment_allocations.payment_id
        AND p.member_id = public.current_member_id(payment_allocations.group_id)
    )
  );

-- 9. expense_categories & expenses: Thành viên xem được chi quỹ chung; chỉ ADMIN được ghi qua RPC
CREATE POLICY "expense_categories_select_member" ON public.expense_categories
  FOR SELECT USING (public.is_group_member(group_id));

CREATE POLICY "expenses_select_member" ON public.expenses
  FOR SELECT USING (public.is_group_member(group_id));

-- 10. audit_logs: Chỉ ADMIN của nhóm mới được xem nhật ký chỉnh sửa
CREATE POLICY "audit_logs_select_admin" ON public.audit_logs
  FOR SELECT USING (public.is_group_admin(group_id));

-- 11. idempotency_keys: Chặn truy cập trực tiếp từ client (chỉ thao tác bên trong SECURITY DEFINER RPC)
CREATE POLICY "idempotency_deny_all" ON public.idempotency_keys
  FOR ALL USING (FALSE) WITH CHECK (FALSE);
