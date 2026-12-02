import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  Check,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  Eye,
  Link2,
  Lock,
  LogIn,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { MemberAvatar } from '../components/MemberAvatar';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useToast } from '../components/ToastContext';
import {
  BackupValidationSummary,
  buildBackupPayload,
  validateBackupPayload,
} from '../domain/backup';
import {
  exportLegacyIndexedDbBackup,
  inspectLegacyIndexedDb,
  LegacyIndexedDbStatus,
} from '../services/legacyIndexedDb';
import {
  rpcCreateMember,
  rpcImportLegacyBackup,
  rpcSetPublicRead,
  rpcUpdateGroupSettings,
  rpcUpdateMember,
} from '../services/supabaseRepository';
import {
  AppSettings,
  AuditLog,
  BackupPayload,
  Expense,
  ExpenseCategory,
  GroupMembershipContext,
  Match,
  Member,
  MemberAccountLink,
  MemberFinancialSummary,
  Obligation,
  Payment,
  PaymentAllocation,
} from '../types/domain';
import { formatVND, parseVNDInput } from '../utils/currency';
import { downloadTextFile } from '../utils/csv';
import { formatDateTimeVN, formatTimestampForFilename } from '../utils/date';
import { generateId } from '../utils/id';

interface SettingsPageProps {
  groupId: string;
  isAdmin: boolean;
  isGuest?: boolean;
  publicReadEnabled?: boolean;
  user: User | null;
  activeGroup: GroupMembershipContext;
  settings: AppSettings;
  auditLogs: AuditLog[];
  memberSummaries: MemberFinancialSummary[];
  memberLinks: MemberAccountLink[];
  members: Member[];
  matches: Match[];
  obligations: Obligation[];
  payments: Payment[];
  paymentAllocations: PaymentAllocation[];
  expenses: Expense[];
  expenseCategories: ExpenseCategory[];
  theme: 'light' | 'dark';
  onChangeTheme: (next: 'light' | 'dark') => void;
  onOpenAdminLogin?: () => void;
  onSignOut: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onOpenMemberDetail: (memberId: string) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  groupId,
  isAdmin,
  isGuest = false,
  publicReadEnabled = true,
  user,
  activeGroup,
  settings,
  auditLogs,
  memberSummaries,
  memberLinks,
  members,
  matches,
  obligations,
  payments,
  paymentAllocations,
  expenses,
  expenseCategories,
  theme,
  onChangeTheme,
  onOpenAdminLogin,
  onSignOut,
  onRefreshAll,
  onOpenMemberDetail,
}) => {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [togglingPublicRead, setTogglingPublicRead] = useState(false);

  const [newMemberName, setNewMemberName] = useState('');
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editingMemberName, setEditingMemberName] = useState('');
  const [memberBusy, setMemberBusy] = useState(false);

  const [legacyStatus, setLegacyStatus] = useState<LegacyIndexedDbStatus | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    payload: BackupPayload;
    summary: BackupValidationSummary;
    filename: string;
    idempotencyKey: string;
  } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const [winnerFeeInput, setWinnerFeeInput] = useState(String(settings.winnerFeePerPerson));
  const [loserFeeInput, setLoserFeeInput] = useState(String(settings.loserFeePerPerson));
  const [lateFeeInput, setLateFeeInput] = useState(String(settings.lateFeeAmount));
  const [absentFeeInput, setAbsentFeeInput] = useState(String(settings.absentFeeAmount));
  const [overdueDaysInput, setOverdueDaysInput] = useState(String(settings.overdueCalendarDays));
  const [savingRules, setSavingRules] = useState(false);

  useEffect(() => {
    setWinnerFeeInput(String(settings.winnerFeePerPerson));
    setLoserFeeInput(String(settings.loserFeePerPerson));
    setLateFeeInput(String(settings.lateFeeAmount));
    setAbsentFeeInput(String(settings.absentFeeAmount));
    setOverdueDaysInput(String(settings.overdueCalendarDays));
  }, [
    settings.winnerFeePerPerson,
    settings.loserFeePerPerson,
    settings.lateFeeAmount,
    settings.absentFeeAmount,
    settings.overdueCalendarDays,
  ]);

  const linkMap = useMemo(
    () => new Map(memberLinks.map((l) => [l.memberId, l])),
    [memberLinks]
  );

  useEffect(() => {
    if (!isAdmin) return;
    inspectLegacyIndexedDb().then(setLegacyStatus);
  }, [isAdmin]);

  const handleToggleTheme = (nextTheme: 'light' | 'dark') => {
    onChangeTheme(nextTheme);
    showToast(
      nextTheme === 'dark' ? 'Đã chuyển sang giao diện tối.' : 'Đã chuyển sang giao diện sáng.',
      'info'
    );
  };

  const handleSignOutClick = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể đăng xuất.', 'error');
      setSigningOut(false);
    }
  };

  const handleExportSupabaseBackup = () => {
    try {
      const payload = buildBackupPayload({
        members,
        matches,
        obligations,
        payments,
        paymentAllocations,
        expenses,
        expenseCategories,
        settings: [settings],
        auditLogs,
      });
      const filename = `PickleballFund_SupabaseBackup_${formatTimestampForFilename()}.json`;
      downloadTextFile(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
      showToast(`Đã xuất bản sao lưu ${filename}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xuất sao lưu.', 'error');
    }
  };

  const handleExportLegacyIndexedDb = async () => {
    try {
      const backup = await exportLegacyIndexedDbBackup();
      const filename = `PickleballFund_LegacyIndexedDB_${formatTimestampForFilename()}.json`;
      downloadTextFile(filename, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
      showToast(`Đã xuất dữ liệu IndexedDB cũ ra ${filename}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xuất IndexedDB cũ.', 'error');
    }
  };

  const handlePrepareDirectLegacyImport = async () => {
    try {
      const raw = await exportLegacyIndexedDbBackup();
      const { payload, summary } = validateBackupPayload(raw);
      setPendingImport({
        payload,
        summary,
        filename: 'Dữ liệu IndexedDB trên trình duyệt này',
        idempotencyKey: generateId(),
      });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Dữ liệu IndexedDB cũ không hợp lệ để nhập.',
        'error'
      );
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const { payload, summary } = validateBackupPayload(parsed);
      setPendingImport({
        payload,
        summary,
        filename: file.name,
        idempotencyKey: generateId(),
      });
    } catch (err) {
      const msg =
        err instanceof SyntaxError
          ? 'File JSON không đúng định dạng cú pháp.'
          : err instanceof Error
          ? err.message
          : 'File sao lưu không hợp lệ.';
      showToast(msg, 'error');
    }
  };

  const handleConfirmImport = async () => {
    if (!isAdmin || !pendingImport || importBusy) return;
    setImportBusy(true);
    try {
      await rpcImportLegacyBackup(groupId, pendingImport.payload, pendingImport.idempotencyKey);
      await onRefreshAll();
      showToast('Đã nhập dữ liệu JSON lên Supabase PostgreSQL thành công.', 'success');
      setPendingImport(null);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Nhập dữ liệu thất bại. Dữ liệu trên Supabase giữ nguyên.',
        'error'
      );
    } finally {
      setImportBusy(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || memberBusy || !newMemberName.trim()) return;
    setMemberBusy(true);
    try {
      await rpcCreateMember(groupId, { name: newMemberName });
      await onRefreshAll();
      showToast(`Đã thêm thành viên "${newMemberName.trim()}".`, 'success');
      setNewMemberName('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể thêm thành viên.', 'error');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleSaveRename = async (memberId: string) => {
    if (!isAdmin || memberBusy || !editingMemberName.trim()) return;
    setMemberBusy(true);
    try {
      await rpcUpdateMember(groupId, memberId, { name: editingMemberName });
      await onRefreshAll();
      showToast('Đã đổi tên thành viên.', 'success');
      setEditingMemberId(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể đổi tên thành viên.', 'error');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleTogglePublicRead = async () => {
    if (!isAdmin || togglingPublicRead) return;
    setTogglingPublicRead(true);
    try {
      const next = !publicReadEnabled;
      await rpcSetPublicRead(groupId, next);
      await onRefreshAll();
      showToast(
        next
          ? 'Đã bật chế độ xem công khai không cần đăng nhập.'
          : 'Đã tắt chế độ xem công khai (yêu cầu đăng nhập để xem).',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể cập nhật chế độ xem công khai.', 'error');
    } finally {
      setTogglingPublicRead(false);
    }
  };

  const parsedWinnerFee = parseVNDInput(winnerFeeInput);
  const parsedLoserFee = parseVNDInput(loserFeeInput);
  const parsedLateFee = parseVNDInput(lateFeeInput);
  const parsedAbsentFee = parseVNDInput(absentFeeInput);
  const parsedOverdueDays = Math.min(365, Math.max(0, Number.parseInt(overdueDaysInput || '0', 10) || 0));

  const rulesDirty =
    parsedWinnerFee !== settings.winnerFeePerPerson ||
    parsedLoserFee !== settings.loserFeePerPerson ||
    parsedLateFee !== settings.lateFeeAmount ||
    parsedAbsentFee !== settings.absentFeeAmount ||
    parsedOverdueDays !== settings.overdueCalendarDays;

  const handleResetRuleInputs = () => {
    setWinnerFeeInput(String(settings.winnerFeePerPerson));
    setLoserFeeInput(String(settings.loserFeePerPerson));
    setLateFeeInput(String(settings.lateFeeAmount));
    setAbsentFeeInput(String(settings.absentFeeAmount));
    setOverdueDaysInput(String(settings.overdueCalendarDays));
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || savingRules) return;
    setSavingRules(true);
    try {
      await rpcUpdateGroupSettings(groupId, {
        winnerFeePerPerson: parsedWinnerFee,
        loserFeePerPerson: parsedLoserFee,
        lateFeeAmount: parsedLateFee,
        absentFeeAmount: parsedAbsentFee,
        overdueCalendarDays: parsedOverdueDays,
      });
      await onRefreshAll();
      showToast('Đã lưu quy tắc tài chính mới.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể cập nhật quy tắc tài chính.', 'error');
    } finally {
      setSavingRules(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          {isAdmin ? 'Cài đặt & Quản trị nhóm' : 'Tài khoản & Giao diện'}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {isAdmin
            ? 'Quản lý thành viên, liên kết tài khoản đăng nhập, chuyển đổi JSON lên Supabase và nhật ký thao tác'
            : isGuest
            ? 'Đăng nhập Quản trị viên để chỉnh sửa hoặc tùy chỉnh giao diện sáng/tối trên thiết bị này'
            : 'Thông tin tài khoản đang đăng nhập, giao diện sáng/tối và quy tắc quỹ nhóm'}
        </p>
      </div>

      {/* Auth / Guest Session Card */}
      {isGuest ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                CHẾ ĐỘ XEM CÔNG KHAI (CHỈ XEM)
              </span>
            </div>
            <p className="text-base font-bold text-slate-900 dark:text-slate-100">
              {activeGroup.groupName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mọi thành viên có thể mở link để xem ngay số dư, trận đấu và công nợ. Chỉ Quản trị viên (ADMIN) mới có quyền ghi nhận và chỉnh sửa dữ liệu.
            </p>
          </div>

          {onOpenAdminLogin && (
            <button
              type="button"
              onClick={onOpenAdminLogin}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
            >
              <LogIn className="h-4 w-4" />
              <span>Đăng nhập Quản trị</span>
            </button>
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                {isAdmin ? 'QUẢN TRỊ VIÊN (ADMIN)' : 'THÀNH VIÊN (MEMBER)'}
              </span>
            </div>
            <p className="text-base font-bold text-slate-900 dark:text-slate-100">
              {activeGroup.memberName} · {activeGroup.groupName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Tài khoản đăng nhập: <span className="font-semibold text-slate-700 dark:text-slate-300">{user?.email}</span>
            </p>
          </div>

          <button
            type="button"
            onClick={handleSignOutClick}
            disabled={signingOut}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 dark:border-red-900/60 px-4 py-2 text-xs font-bold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 whitespace-nowrap"
          >
            <LogOut className="h-4 w-4" />
            <span>{signingOut ? 'Đang đăng xuất...' : 'Đăng xuất'}</span>
          </button>
        </section>
      )}

      {/* ADMIN ONLY: Member Profiles, Account Links & Roles */}
      {isAdmin && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Users className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Thành viên & Liên kết tài khoản ({memberSummaries.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Thêm thành viên, đổi tên, gán email tài khoản Auth và phân quyền ADMIN / MEMBER
                </p>
              </div>
            </div>

            <form onSubmit={handleAddMember} className="flex items-center gap-2">
              <input
                type="text"
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                placeholder="Tên thành viên mới..."
                className="min-h-[40px] w-44 sm:w-52 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
              <button
                type="submit"
                disabled={memberBusy || !newMemberName.trim()}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>Thêm</span>
              </button>
            </form>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {memberSummaries.map((s) => {
              const isEditing = editingMemberId === s.member.id;
              const linkInfo = linkMap.get(s.member.id);
              return (
                <div
                  key={s.member.id}
                  className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <MemberAvatar
                      name={s.member.name}
                      avatar={s.member.avatar}
                      size="sm"
                      active={s.member.active}
                    />
                    {isEditing ? (
                      <div className="flex items-center gap-2 flex-1 max-w-sm">
                        <input
                          type="text"
                          value={editingMemberName}
                          onChange={(e) => setEditingMemberName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveRename(s.member.id);
                            } else if (e.key === 'Escape') {
                              setEditingMemberId(null);
                            }
                          }}
                          autoFocus
                          className="flex-1 min-h-[38px] rounded-lg border border-emerald-600 bg-white dark:bg-slate-800 px-3 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveRename(s.member.id)}
                          disabled={memberBusy}
                          className="min-h-[38px] inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Lưu</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingMemberId(null)}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                          aria-label="Hủy đổi tên"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                            {s.member.name}
                          </p>
                          <span
                            className={`text-[11px] font-bold ${
                              (linkInfo?.role ?? s.member.role) === 'ADMIN'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            · {(linkInfo?.role ?? s.member.role) === 'ADMIN' ? 'ADMIN' : 'MEMBER'}
                          </span>
                          {!s.member.active && (
                            <span className="text-xs font-normal text-slate-400">(Đã tắt)</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          <span className="font-mono-num">{s.matchesPlayed}</span> trận · Công nợ{' '}
                          <span className="font-mono-num font-semibold text-slate-700 dark:text-slate-200">
                            {formatVND(s.totalDebt)}
                          </span>
                          {linkInfo?.email ? (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              {' '}
                              · {linkInfo.email}
                            </span>
                          ) : (
                            <span> · Chưa liên kết tài khoản</span>
                          )}
                        </p>
                      </div>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMemberId(s.member.id);
                          setEditingMemberName(s.member.name);
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Đổi tên</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenMemberDetail(s.member.id)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        <span>Hồ sơ & Liên kết</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className={`grid grid-cols-1 ${isAdmin ? 'lg:grid-cols-2' : ''} gap-5`}>
        {/* ADMIN ONLY: Supabase Backup & Legacy IndexedDB Migration */}
        {isAdmin && (
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <Database className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Sao lưu & Chuyển đổi dữ liệu JSON
              </h2>
            </div>

            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  SAO LƯU DỮ LIỆU SUPABASE
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Xuất toàn bộ thành viên, trận đấu, khoản phải thu, thanh toán, phân bổ FIFO, chi quỹ và nhật ký từ Supabase PostgreSQL thành file JSON.
                </p>
                <button
                  type="button"
                  onClick={handleExportSupabaseBackup}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <Download className="h-4 w-4" />
                  <span>Tải file sao lưu JSON</span>
                </button>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  NHẬP TỪ FILE BACKUP JSON LÊN SUPABASE
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Dùng để chuyển dữ liệu từ bản IndexedDB cũ hoặc bản sao lưu JSON lên nhóm mới trên Supabase (chỉ nhập vào nhóm chưa có trận đấu để tránh trùng lặp).
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleSelectRestoreFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Upload className="h-4 w-4" />
                  <span>Chọn file JSON để kiểm tra & nhập</span>
                </button>
              </div>

              {legacyStatus?.hasDatabase && (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-2.5">
                  <p className="text-sm font-bold text-amber-950 dark:text-amber-100">
                    Phát hiện dữ liệu IndexedDB cũ trên trình duyệt này
                  </p>
                  <p className="text-xs text-amber-900/90 dark:text-amber-200/90">
                    Có {legacyStatus.memberCount} thành viên, {legacyStatus.matchCount} trận đấu, {legacyStatus.paymentCount} giao dịch thu và {legacyStatus.expenseCount} khoản chi. Dữ liệu cũ không bị xóa tự động.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleExportLegacyIndexedDb}
                      className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100/60"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Xuất JSON IndexedDB cũ</span>
                    </button>
                    {legacyStatus.hasFinancialData && (
                      <button
                        type="button"
                        onClick={handlePrepareDirectLegacyImport}
                        className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-800"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Đối soát & Chuyển lên Supabase</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Appearance, PWA & Rules */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-3">
              Giao diện & Ứng dụng PWA
            </h2>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 p-1 bg-slate-50 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => handleToggleTheme('light')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                    theme !== 'dark'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Sun className="h-4 w-4" />
                  <span>Giao diện sáng</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleTheme('dark')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                    theme === 'dark'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Moon className="h-4 w-4" />
                  <span>Giao diện tối</span>
                </button>
              </div>

              <PWAInstallButton />
            </div>
          </div>

          {isAdmin && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Xem công khai không cần đăng nhập
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Cho phép thành viên mở link để xem ngay ở chế độ chỉ đọc; chỉnh sửa vẫn bắt buộc đăng nhập ADMIN.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTogglePublicRead}
                disabled={togglingPublicRead}
                className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                  publicReadEnabled
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                }`}
              >
                {publicReadEnabled ? <Eye className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                <span>{publicReadEnabled ? 'Đang bật' : 'Đang tắt'}</span>
              </button>
            </div>
          )}

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Quy tắc tài chính
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isAdmin
                    ? 'Chỉnh sửa mức thu đội thắng/thua, mức phạt mặc định và thời hạn nộp'
                    : 'Quy định thu quỹ và mức phạt hiện hành của nhóm'}
                </p>
              </div>
              <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400 shrink-0">
                {settings.timezone} · v{settings.schemaVersion}
              </span>
            </div>

            {isAdmin ? (
              <form onSubmit={handleSaveRules} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Tiền đội thắng / người (VNĐ)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={winnerFeeInput === '' ? '' : parsedWinnerFee.toLocaleString('vi-VN')}
                      onChange={(e) => setWinnerFeeInput(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="5.000"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-num font-bold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Tiền đội thua / người (VNĐ)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={loserFeeInput === '' ? '' : parsedLoserFee.toLocaleString('vi-VN')}
                      onChange={(e) => setLoserFeeInput(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="10.000"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-num font-bold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Phạt đi trễ mặc định (VNĐ)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={lateFeeInput === '' ? '' : parsedLateFee.toLocaleString('vi-VN')}
                      onChange={(e) => setLateFeeInput(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="20.000"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-num font-bold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Phạt bỏ buổi mặc định (VNĐ)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={absentFeeInput === '' ? '' : parsedAbsentFee.toLocaleString('vi-VN')}
                      onChange={(e) => setAbsentFeeInput(e.target.value.replace(/[^\d]/g, ''))}
                      placeholder="50.000"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-num font-bold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Số ngày cho phép nộp trước quá hạn
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={365}
                      step={1}
                      value={overdueDaysInput}
                      onChange={(e) => setOverdueDaysInput(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-num font-bold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                    />
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                    Tổng phát sinh mỗi trận:{' '}
                    <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                      {formatVND(parsedWinnerFee * 2 + parsedLoserFee * 2)}
                    </strong>{' '}
                    · Quá hạn từ D+{parsedOverdueDays + 1}
                  </div>
                </div>

                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Mức thắng/thua mới áp dụng cho các trận đấu tạo mới hoặc sửa từ thời điểm lưu; các trận đã chốt trước đó giữ nguyên số tiền đã ghi nhận.
                </p>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {rulesDirty && (
                    <button
                      type="button"
                      onClick={handleResetRuleInputs}
                      disabled={savingRules}
                      className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Hoàn tác
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={savingRules || !rulesDirty}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{savingRules ? 'Đang lưu...' : 'Lưu quy tắc tài chính'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <p className="text-slate-500 dark:text-slate-400">Đội thắng</p>
                  <p className="mt-0.5 font-mono-num font-bold text-slate-900 dark:text-slate-100">
                    {formatVND(settings.winnerFeePerPerson)} / người
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <p className="text-slate-500 dark:text-slate-400">Đội thua</p>
                  <p className="mt-0.5 font-mono-num font-bold text-slate-900 dark:text-slate-100">
                    {formatVND(settings.loserFeePerPerson)} / người
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <p className="text-slate-500 dark:text-slate-400">Phạt đi trễ / Bỏ buổi</p>
                  <p className="mt-0.5 font-mono-num font-bold text-slate-900 dark:text-slate-100">
                    {formatVND(settings.lateFeeAmount)} / {formatVND(settings.absentFeeAmount)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
                  <p className="text-slate-500 dark:text-slate-400">Thời hạn nộp</p>
                  <p className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                    D đến D+{settings.overdueCalendarDays} (quá hạn D+{settings.overdueCalendarDays + 1})
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* ADMIN ONLY: Audit Logs */}
      {isAdmin && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Nhật ký thay đổi dữ liệu (100 gần nhất)
            </h2>
            <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
              {auditLogs.length} bản ghi
            </span>
          </div>

          {auditLogs.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">Chưa có nhật ký nào.</p>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {auditLogs.map((log) => (
                <div key={log.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {log.action}
                    </span>{' '}
                    <span className="text-slate-500 dark:text-slate-400">
                      · {log.entityType} · {log.entityId.slice(0, 8)}
                    </span>
                  </div>
                  <span className="font-mono-num text-slate-500 dark:text-slate-400 shrink-0">
                    {formatDateTimeVN(log.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Migration Preview & Reconciliation Modal */}
      {pendingImport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Đối soát dữ liệu trước khi nhập
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {pendingImport.filename} · v{pendingImport.summary.schemaVersion}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span>Thời điểm sao lưu</span>
                <span className="font-mono-num font-semibold">
                  {formatDateTimeVN(pendingImport.summary.exportedAt)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Thành viên / Trận đấu</span>
                <span className="font-mono-num font-semibold">
                  {pendingImport.summary.counts.members} / {pendingImport.summary.counts.matches}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Giao dịch thu / Khoản chi</span>
                <span className="font-mono-num font-semibold">
                  {pendingImport.summary.counts.payments} / {pendingImport.summary.counts.expenses}
                </span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-700">
                <span>Tổng phát sinh</span>
                <span className="font-mono-num font-semibold">
                  {formatVND(pendingImport.summary.totalObligated)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Tổng đã thu</span>
                <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                  {formatVND(pendingImport.summary.totalCollected)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Tổng đã chi</span>
                <span className="font-mono-num font-semibold text-red-600 dark:text-red-400">
                  {formatVND(pendingImport.summary.totalExpenses)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Tổng công nợ</span>
                <span className="font-mono-num font-bold text-amber-700 dark:text-amber-400">
                  {formatVND(pendingImport.summary.totalDebt)}
                </span>
              </div>
              <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-slate-700">
                <span>Số dư quỹ sau đối soát</span>
                <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                  {formatVND(pendingImport.summary.fundBalance)}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400">
              Dữ liệu sẽ được ghi nguyên tử vào nhóm <strong>{activeGroup.groupName}</strong> trên Supabase và tính lại toàn bộ phân bổ FIFO. Dữ liệu IndexedDB cũ trên trình duyệt không bị xóa.
            </p>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                disabled={importBusy}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 text-sm font-semibold text-slate-700 dark:text-slate-200"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={importBusy}
                className="min-h-[44px] rounded-xl bg-emerald-700 px-5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {importBusy ? 'Đang nhập...' : 'Xác nhận nhập lên Supabase'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
