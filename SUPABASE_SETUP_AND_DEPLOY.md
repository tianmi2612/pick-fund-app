# HƯỚNG DẪN CÀI ĐẶT SUPABASE POSTGRESQL & TRIỂN KHAI CLOUDFLARE PAGES

Tài liệu này hướng dẫn từng bước đưa ứng dụng **PICKLEBALL FUND** lên **Supabase PostgreSQL + Supabase Auth + Supabase Realtime** và xuất bản frontend lên **Cloudflare Pages**.

---

## Bước 1: Tạo Project trên Supabase

1. Truy cập [https://supabase.com](https://supabase.com) và đăng nhập.
2. Nhấn **New Project**, chọn Organization và đặt tên dự án (ví dụ: `pickleball-fund`).
3. Đặt **Database Password** mạnh (lưu lại ở nơi an toàn) và chọn Region gần Việt Nam nhất (khuyến nghị: **Southeast Asia (Singapore)**).
4. Chờ 1–2 phút để Supabase khởi tạo PostgreSQL, Auth và Realtime.

---

## Bước 2: Chạy các file SQL Migration trong SQL Editor

Vào **SQL Editor** trên thanh bên trái Supabase Dashboard, nhấn **New query** và chạy lần lượt **7 file** theo đúng thứ tự sau:

1. `supabase/migrations/001_schema.sql` — Tạo 12 bảng (`groups`, `profiles`, `group_members`, `group_settings`, `matches`, `obligations`, `payments`, `payment_allocations`, `expense_categories`, `expenses`, `audit_logs`, `idempotency_keys`), khóa ngoại, chỉ mục, ràng buộc số nguyên `BIGINT` và trigger tự tạo `profiles`.
2. `supabase/migrations/002_rls_and_security.sql` — Bật Row Level Security (RLS) cho toàn bộ bảng và áp dụng chính sách phân quyền chặt chẽ (`ADMIN` ghi qua RPC, `MEMBER` chỉ xem được nợ & lịch sử thanh toán của chính mình, chặn truy cập trực tiếp `idempotency_keys`).
3. `supabase/migrations/003_rpc_transactions.sql` — Cài đặt các hàm RPC giao dịch nguyên tử (`FOR UPDATE`, kiểm tra idempotency, tự động phân bổ FIFO, kiểm tra số dư quỹ lịch sử không bao giờ âm, ghi `audit_logs`, và công cụ nhập dữ liệu chuyển đổi JSON).
4. `supabase/migrations/004_realtime.sql` — Bật `REPLICA IDENTITY FULL` và đăng ký các bảng vào `supabase_realtime` để đồng bộ đa thiết bị theo thời gian thực.
5. `supabase/migrations/005_public_guest_view.sql` — Bật chế độ **Xem công khai không cần đăng nhập (chỉ xem)** cho cả nhóm: thành viên mở link vào thẳng trang chủ xem số dư, trận đấu, công nợ và chi quỹ; chỉ Quản trị viên (`ADMIN`) cần đăng nhập để thêm/sửa/xóa.
6. `supabase/migrations/006_reset_fund_data.sql` — Cài đặt hàm `rpc_reset_fund_data` (chỉ ADMIN) để xóa sạch toàn bộ dữ liệu thu, chi, trận đấu khi muốn nhập lại từ đầu (giữ nguyên thành viên, tài khoản liên kết và danh mục chi).
7. `supabase/migrations/007_settings_and_penalties.sql` — Cho phép ADMIN chỉnh sửa quy tắc tài chính (`rpc_update_group_settings`) và bổ sung thu tiền **phạt đi trễ (`LATE_FEE`)**, **phạt bỏ buổi (`ABSENT_FEE`)** hạch toán độc lập khỏi công nợ trận đấu.

---

## Bước 3: Lấy URL & Publishable/Anon Key và cấu hình biến môi trường

1. Trong Supabase Dashboard, vào **Project Settings** → **API** (hoặc **Connect / API Keys**).
2. Sao chép 2 giá trị:
   - **Project URL** (ví dụ: `https://xyzcompany.supabase.co`)
   - **Publishable Key** (hoặc **anon public** key — tuyệt đối **KHÔNG** dùng `service_role` key hay `secret` key ở frontend).
3. Nếu chạy cục bộ, tạo file `.env` ở thư mục gốc dự án dựa theo `.env.example`:
   ```env
   VITE_SUPABASE_URL="https://your-project-id.supabase.co"
   VITE_SUPABASE_PUBLISHABLE_KEY="your-publishable-or-anon-key"
   ```

---

## Bước 4: Tạo tài khoản ADMIN đầu tiên một cách an toàn

Hệ thống **không bao giờ** cho phép người dùng tự cấp quyền `ADMIN` từ giao diện. Để khởi tạo nhóm và tài khoản Quản trị viên đầu tiên:

1. Mở ứng dụng web, bấm **Đăng nhập Quản trị (ADMIN)** → chuyển sang tab **Đăng ký** và tạo tài khoản bằng email của bạn (hoặc tạo trực tiếp trong **Supabase Dashboard → Authentication → Users → Add user** và bật *Auto Confirm User*).
2. Mở file `supabase/bootstrap_first_admin.sql`, thay `'admin@email.com'` bằng **email thực tế của bạn**, sửa tên nhóm / tên ADMIN nếu muốn.
3. Dán vào **Supabase SQL Editor** và nhấn **Run**.
4. Quay lại ứng dụng web, bấm **Kiểm tra lại** (hoặc đăng nhập lại bằng nút **Đăng nhập Quản trị**) — từ đây bạn có toàn quyền `ADMIN`, còn các thành viên khác chỉ cần mở link là xem được ngay mà không cần đăng nhập.

### Cách bật/tắt chế độ xem công khai & phân quyền thêm ADMIN phụ:
- Trong **Cài đặt**, Quản trị viên có thể bật/tắt mục **Xem công khai không cần đăng nhập** bất kỳ lúc nào.
- Nếu muốn thêm người quản trị khác hoặc phân quyền riêng từng người: nhờ người đó đăng ký tài khoản email, rồi ADMIN vào **Cài đặt → Thành viên & Liên kết tài khoản**, nhập email và chọn vai trò `ADMIN` hoặc `MEMBER`.

---

## Bước 5: Triển khai Frontend lên Cloudflare Pages

1. Đưa mã nguồn lên GitHub (chú ý `.env` không được commit lên Git; chỉ commit `.env.example`).
2. Đăng nhập [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
3. Chọn repository và cấu hình Build:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Trong mục **Environment variables (Production & Preview)**, thêm 2 biến:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
5. Nhấn **Save and Deploy**.
6. Sau khi có domain `https://<ten-du-an>.pages.dev`, quay lại Supabase Dashboard → **Authentication → URL Configuration**:
   - Đặt **Site URL** = `https://<ten-du-an>.pages.dev`
   - Thêm vào **Redirect URLs** = `https://<ten-du-an>.pages.dev/**`

---

## Bước 5B: Hoặc triển khai miễn phí trên GitHub Pages (đã cấu hình sẵn Workflow)

1. Đưa toàn bộ mã nguồn lên một repository trên GitHub (ví dụ `pickleball-fund`).
2. Trong repository GitHub, vào **Settings → Secrets and variables → Actions → Variables** (hoặc **Secrets**), thêm 2 biến:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
3. Vào **Settings → Pages**: ở mục **Build and deployment → Source**, chọn **GitHub Actions**.
4. Vào tab **Actions**, chạy workflow **Deploy Pickleball Fund to GitHub Pages** (hoặc push một thay đổi lên nhánh `main`).
5. Khi chạy xong, web sẽ có địa chỉ miễn phí `https://<ten-github-cua-ban>.github.io/<ten-repo>/`.
6. Quay lại **Supabase Dashboard → Authentication → URL Configuration**, cập nhật **Site URL** và **Redirect URLs** khớp với địa chỉ GitHub Pages đó.

---

## Bước 6: Chuyển đổi dữ liệu cũ từ IndexedDB (nếu đã dùng bản cũ)

1. Mở ứng dụng trên trình duyệt đang lưu dữ liệu IndexedDB cũ:
   - Nếu thấy thông báo phát hiện dữ liệu IndexedDB cũ, bấm **Xuất JSON từ IndexedDB cũ** để lưu một file dự phòng an toàn.
2. Đăng nhập vào nhóm mới trên Supabase bằng tài khoản **ADMIN** (nhóm chưa có trận đấu nào).
3. Vào **Cài đặt → Sao lưu & Chuyển đổi dữ liệu JSON**:
   - Bấm **Đối soát & Chuyển lên Supabase** (hoặc tải file JSON đã xuất lên).
   - Kiểm tra kỹ bảng đối soát: *Tổng phát sinh, Tổng đã thu, Tổng đã chi, Tổng công nợ, Số dư quỹ*.
   - Bấm **Xác nhận nhập lên Supabase**. Dữ liệu cũ trên IndexedDB vẫn được giữ nguyên, không bị tự động xóa.
