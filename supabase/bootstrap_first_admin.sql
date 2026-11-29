-- bootstrap_first_admin.sql
-- Chạy script này trong Supabase Dashboard -> SQL Editor SAU KHI:
--   1. Đã chạy các file 001_schema.sql -> 004_realtime.sql
--   2. Người quản trị đầu tiên đã đăng ký tài khoản trên màn hình Đăng nhập của ứng dụng (hoặc tạo user trong Authentication -> Users).
--
-- HÃY THAY 'admin@email.com' BẰNG EMAIL THỰC TẾ CỦA BẠN VÀ TÊN NHÓM / TÊN ADMIN PHÙ HỢP.

DO $$
DECLARE
  v_admin_email TEXT := 'admin@email.com';
  v_admin_name TEXT := 'Quản trị viên';
  v_group_name TEXT := 'Pickleball Fund';
  v_user_id UUID;
  v_group_id UUID;
BEGIN
  SELECT id INTO v_user_id
  FROM auth.users
  WHERE lower(email) = lower(trim(v_admin_email))
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Chưa tìm thấy tài khoản Auth với email %. Hãy đăng ký tài khoản trước trong Authentication -> Users hoặc màn hình Đăng nhập.', v_admin_email;
  END IF;

  -- Tạo nhóm mặc định (nếu chưa có)
  INSERT INTO public.groups (name)
  VALUES (v_group_name)
  RETURNING id INTO v_group_id;

  -- Tạo cài đặt mặc định của nhóm
  INSERT INTO public.group_settings (group_id, winner_fee_per_person, loser_fee_per_person, overdue_calendar_days, timezone)
  VALUES (v_group_id, 5000, 10000, 2, 'Asia/Ho_Chi_Minh');

  -- Tạo 6 danh mục chi mặc định
  INSERT INTO public.expense_categories (group_id, name, active)
  VALUES
    (v_group_id, 'Thuê sân', TRUE),
    (v_group_id, 'Mua bóng', TRUE),
    (v_group_id, 'Mua nước uống', TRUE),
    (v_group_id, 'Mua dụng cụ', TRUE),
    (v_group_id, 'Hoạt động nhóm', TRUE),
    (v_group_id, 'Chi khác', TRUE);

  -- Tạo ADMIN đầu tiên và liên kết với tài khoản Auth
  INSERT INTO public.group_members (group_id, user_id, role, name, active)
  VALUES (v_group_id, v_user_id, 'ADMIN', v_admin_name, TRUE);

  -- Ghi audit log khởi tạo
  INSERT INTO public.audit_logs (group_id, actor_user_id, action, entity_type, entity_id, new_value)
  VALUES (v_group_id, v_user_id, 'CREATE', 'SYSTEM', v_group_id::TEXT, jsonb_build_object('adminEmail', v_admin_email));

  RAISE NOTICE 'Đã khởi tạo nhóm "%" (ID: %) và gán quyền ADMIN cho % thành công!', v_group_name, v_group_id, v_admin_email;
END $$;
