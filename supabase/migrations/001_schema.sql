-- 001_schema.sql: Schema hoàn chỉnh cho Pickleball Fund trên Supabase PostgreSQL
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Bảng nhóm Pickleball
CREATE TABLE IF NOT EXISTS public.groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Bảng hồ sơ người dùng liên kết Supabase Auth
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tự động tạo profile cơ bản khi người dùng đăng ký (KHÔNG bao giờ tự cấp quyền ADMIN)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data->>'full_name', '')
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 3. Bảng thành viên nhóm và vai trò phân quyền (ADMIN | MEMBER)
CREATE TABLE IF NOT EXISTS public.group_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('ADMIN', 'MEMBER')),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  avatar TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_group_members_group ON public.group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_group_members_user ON public.group_members(user_id);

-- 4. Bảng cài đặt nhóm
CREATE TABLE IF NOT EXISTS public.group_settings (
  group_id UUID PRIMARY KEY REFERENCES public.groups(id) ON DELETE CASCADE,
  winner_fee_per_person BIGINT NOT NULL DEFAULT 5000 CHECK (winner_fee_per_person >= 0),
  loser_fee_per_person BIGINT NOT NULL DEFAULT 10000 CHECK (loser_fee_per_person >= 0),
  overdue_calendar_days INT NOT NULL DEFAULT 2 CHECK (overdue_calendar_days >= 0),
  timezone TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  schema_version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Bảng trận đấu đánh đôi 4 người
CREATE TABLE IF NOT EXISTS public.matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  match_date DATE NOT NULL,
  match_number INT NOT NULL CHECK (match_number >= 1),
  team_a_player1 UUID NOT NULL REFERENCES public.group_members(id),
  team_a_player2 UUID NOT NULL REFERENCES public.group_members(id),
  team_b_player1 UUID NOT NULL REFERENCES public.group_members(id),
  team_b_player2 UUID NOT NULL REFERENCES public.group_members(id),
  winner_team TEXT NOT NULL CHECK (winner_team IN ('A', 'B')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_four_distinct_players CHECK (
    team_a_player1 <> team_a_player2 AND
    team_a_player1 <> team_b_player1 AND
    team_a_player1 <> team_b_player2 AND
    team_a_player2 <> team_b_player1 AND
    team_a_player2 <> team_b_player2 AND
    team_b_player1 <> team_b_player2
  )
);

CREATE INDEX IF NOT EXISTS idx_matches_group_date ON public.matches(group_id, match_date DESC, match_number DESC);

-- 6. Bảng khoản tiền phải đóng của từng người cho mỗi trận
CREATE TABLE IF NOT EXISTS public.obligations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  match_id UUID NOT NULL REFERENCES public.matches(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.group_members(id),
  amount BIGINT NOT NULL CHECK (amount >= 0),
  remaining_amount BIGINT NOT NULL CHECK (remaining_amount >= 0 AND remaining_amount <= amount),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_obligations_group_member ON public.obligations(group_id, member_id);
CREATE INDEX IF NOT EXISTS idx_obligations_match ON public.obligations(match_id);

-- 7. Bảng giao dịch thu tiền
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.group_members(id),
  amount BIGINT NOT NULL CHECK (amount > 0),
  paid_at TIMESTAMPTZ NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_group_member ON public.payments(group_id, member_id);
CREATE INDEX IF NOT EXISTS idx_payments_group_paid_at ON public.payments(group_id, paid_at DESC);

-- 8. Bảng phân bổ thanh toán FIFO
CREATE TABLE IF NOT EXISTS public.payment_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE CASCADE,
  obligation_id UUID NOT NULL REFERENCES public.obligations(id) ON DELETE CASCADE,
  allocated_amount BIGINT NOT NULL CHECK (allocated_amount > 0),
  UNIQUE (payment_id, obligation_id)
);

CREATE INDEX IF NOT EXISTS idx_allocations_group_payment ON public.payment_allocations(group_id, payment_id);
CREATE INDEX IF NOT EXISTS idx_allocations_obligation ON public.payment_allocations(obligation_id);

-- 9. Bảng danh mục chi quỹ
CREATE TABLE IF NOT EXISTS public.expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, name)
);

CREATE INDEX IF NOT EXISTS idx_expense_categories_group ON public.expense_categories(group_id);

-- 10. Bảng giao dịch chi quỹ
CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  expense_date DATE NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  category_id UUID NOT NULL REFERENCES public.expense_categories(id),
  description TEXT NOT NULL CHECK (length(trim(description)) > 0),
  paid_by TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_group_date ON public.expenses(group_id, expense_date DESC);

-- 11. Bảng nhật ký thay đổi dữ liệu (Audit Logs)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  old_value JSONB,
  new_value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_group_time ON public.audit_logs(group_id, created_at DESC);

-- 12. Bảng chống gửi trùng lặp (Idempotency Keys)
CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  group_id UUID NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  action TEXT NOT NULL,
  result_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, idempotency_key)
);
