import React, { useEffect, useState } from 'react';
import { Database, Download, Terminal } from 'lucide-react';
import { useToast } from '../components/ToastContext';
import {
  exportLegacyIndexedDbBackup,
  inspectLegacyIndexedDb,
  LegacyIndexedDbStatus,
} from '../services/legacyIndexedDb';
import { downloadTextFile } from '../utils/csv';
import { formatTimestampForFilename } from '../utils/date';

export const SetupRequiredPage: React.FC = () => {
  const { showToast } = useToast();
  const [legacyStatus, setLegacyStatus] = useState<LegacyIndexedDbStatus | null>(null);

  useEffect(() => {
    inspectLegacyIndexedDb().then(setLegacyStatus);
  }, []);

  const handleExportLegacy = async () => {
    try {
      const backup = await exportLegacyIndexedDbBackup();
      const filename = `PickleballFund_LegacyBackup_${formatTimestampForFilename()}.json`;
      downloadTextFile(filename, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
      showToast(`Đã xuất dữ liệu IndexedDB cũ ra file ${filename}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xuất dữ liệu cũ.', 'error');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 p-4 sm:p-8 flex items-center justify-center">
      <div className="w-full max-w-2xl rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm space-y-6">
        <div className="flex items-start gap-3">
          <div className="h-11 w-11 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
              Cấu hình kết nối Supabase PostgreSQL
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Ứng dụng đã chuyển sang kiến trúc đa người dùng dùng Supabase PostgreSQL làm nguồn dữ liệu chính duy nhất.
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-4 space-y-3 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
          <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-slate-100">
            <Terminal className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
            <span>Các bước kích hoạt hệ thống</span>
          </div>
          <ol className="list-decimal list-inside space-y-2 leading-relaxed">
            <li>
              Tạo dự án tại <strong>supabase.com</strong> và chạy lần lượt các file SQL trong thư mục{' '}
              <code className="font-mono text-xs bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                supabase/migrations/001..007
              </code>{' '}
              bằng <strong>SQL Editor</strong>.
            </li>
            <li>
              Cấu hình biến môi trường{' '}
              <code className="font-mono text-xs bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                VITE_SUPABASE_URL
              </code>{' '}
              và{' '}
              <code className="font-mono text-xs bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                VITE_SUPABASE_PUBLISHABLE_KEY
              </code>{' '}
              trong <code className="font-mono text-xs">.env</code> hoặc Cloudflare Pages Environment Variables (chỉ dùng Publishable/Anon Key, tuyệt đối không dùng service_role key).
            </li>
            <li>
              Đăng ký tài khoản đầu tiên và chạy{' '}
              <code className="font-mono text-xs bg-slate-200 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                supabase/bootstrap_first_admin.sql
              </code>{' '}
              để khởi tạo nhóm và gán quyền ADMIN an toàn.
            </li>
          </ol>
        </div>

        {legacyStatus?.hasDatabase && (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3">
            <p className="text-sm font-bold text-amber-950 dark:text-amber-100">
              Phát hiện dữ liệu phiên bản cũ trong IndexedDB trên trình duyệt này
            </p>
            <p className="text-xs text-amber-900/90 dark:text-amber-200/90">
              Hiện có {legacyStatus.memberCount} thành viên, {legacyStatus.matchCount} trận đấu, {legacyStatus.paymentCount} giao dịch thu và {legacyStatus.expenseCount} khoản chi. Dữ liệu cũ vẫn được giữ nguyên. Bạn có thể tải bản sao lưu JSON ngay bây giờ để nhập lên Supabase sau khi đăng nhập quyền ADMIN.
            </p>
            <button
              type="button"
              onClick={handleExportLegacy}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-amber-700 px-4 py-2 text-xs font-bold text-white hover:bg-amber-800"
            >
              <Download className="h-4 w-4" />
              <span>Xuất JSON từ IndexedDB cũ</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
