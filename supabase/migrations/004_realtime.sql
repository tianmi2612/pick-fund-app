-- 004_realtime.sql: Kích hoạt Supabase Realtime cho các bảng nghiệp vụ

ALTER TABLE public.groups REPLICA IDENTITY FULL;
ALTER TABLE public.group_members REPLICA IDENTITY FULL;
ALTER TABLE public.group_settings REPLICA IDENTITY FULL;
ALTER TABLE public.matches REPLICA IDENTITY FULL;
ALTER TABLE public.obligations REPLICA IDENTITY FULL;
ALTER TABLE public.payments REPLICA IDENTITY FULL;
ALTER TABLE public.payment_allocations REPLICA IDENTITY FULL;
ALTER TABLE public.expense_categories REPLICA IDENTITY FULL;
ALTER TABLE public.expenses REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE
      public.groups,
      public.group_members,
      public.group_settings,
      public.matches,
      public.obligations,
      public.payments,
      public.payment_allocations,
      public.expense_categories,
      public.expenses;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
