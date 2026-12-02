import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  MinusCircle,
  Plus,
  Receipt,
  Trash2,
  Trophy,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MemberAvatar } from '../components/MemberAvatar';
import { useToast } from '../components/ToastContext';
import { rpcCreateMember, rpcResetFundData } from '../services/supabaseRepository';
import {
  DailyPaymentStatus,
  FundSummary,
  MemberFinancialSummary,
  OverdueAlert,
  PaymentType,
  RecentTransactionItem,
} from '../types/domain';
import { formatSignedVND, formatVND } from '../utils/currency';
import { formatDateTimeVN, formatDateVN } from '../utils/date';
import { generateId } from '../utils/id';

interface DashboardPageProps {
  groupId: string;
  isAdmin: boolean;
  isGuest?: boolean;
  todayStr: string;
  fundSummary: FundSummary;
  memberSummaries: MemberFinancialSummary[];
  personalSummary: MemberFinancialSummary | null;
  overdueAlerts: OverdueAlert[];
  recentTransactions: RecentTransactionItem[];
  onOpenAddMatch: () => void;
  onOpenCollectPayment: (memberId?: string, initialPaymentType?: PaymentType) => void;
  onOpenAddExpense: () => void;
  onOpenMemberDetail: (memberId: string) => void;
  onSuccessSync?: () => Promise<void>;
}

const DAILY_STATUS_META: Record<
  DailyPaymentStatus,
  { label: string; colorClass: string; Icon: React.FC<{ className?: string }> }
> = {
  PAID: {
    label: 'ĐÃ NỘP',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
  UNPAID: {
    label: 'CHƯA NỘP',
    colorClass: 'text-red-600 dark:text-red-400',
    Icon: AlertTriangle,
  },
  PARTIAL: {
    label: 'NỘP MỘT PHẦN',
    colorClass: 'text-amber-700 dark:text-amber-400',
    Icon: Clock,
  },
  NONE: {
    label: 'CHƯA PHÁT SINH',
    colorClass: 'text-slate-500 dark:text-slate-400',
    Icon: MinusCircle,
  },
};

export const DashboardPage: React.FC<DashboardPageProps> = ({
  groupId,
  isAdmin,
  isGuest = false,
  todayStr,
  fundSummary,
  memberSummaries,
  personalSummary,
  overdueAlerts,
  recentTransactions,
  onOpenAddMatch,
  onOpenCollectPayment,
  onOpenAddExpense,
  onOpenMemberDetail,
  onSuccessSync,
}) => {
  const { showToast } = useToast();
  const [showInactive, setShowInactive] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [isSavingMember, setIsSavingMember] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [resetIdempotencyKey, setResetIdempotencyKey] = useState(() => generateId());

  const visibleMembers =
    isAdmin || isGuest
      ? showInactive
        ? memberSummaries
        : memberSummaries.filter((s) => s.member.active)
      : personalSummary
      ? [personalSummary]
      : memberSummaries;

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isSavingMember) return;
    setIsSavingMember(true);
    try {
      await rpcCreateMember(groupId, { name: newMemberName });
      await onSuccessSync?.();
      showToast(`Đã thêm thành viên "${newMemberName.trim()}".`, 'success');
      setNewMemberName('');
      setAddingMember(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể thêm thành viên.', 'error');
    } finally {
      setIsSavingMember(false);
    }
  };

  const handleConfirmResetFund = async () => {
    if (!isAdmin || isResetting) return;
    setIsResetting(true);
    try {
      await rpcResetFundData(groupId, resetIdempotencyKey);
      await onSuccessSync?.();
      showToast('Đã xóa toàn bộ dữ liệu thu chi. Bạn có thể nhập lại từ đầu.', 'success');
      setConfirmResetOpen(false);
      setResetIdempotencyKey(generateId());
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa dữ liệu thu chi.', 'error');
    } finally {
      setIsResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Primary Hero Balance & Quick Actions */}
      <section className="rounded-3xl border border-emerald-800/20 bg-gradient-to-br from-emerald-800 via-emerald-700 to-green-800 p-6 sm:p-7 text-white shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div>
            <p className="text-xs font-semibold tracking-wide text-emerald-100/90">
              SỐ DƯ QUỸ HIỆN TẠI · Hôm nay {formatDateVN(todayStr)}
            </p>
            <p className="mt-2 text-4xl sm:text-5xl font-extrabold font-mono-num tracking-tight text-white">
              {formatVND(fundSummary.fundBalance)}
            </p>
            <p className="mt-2 text-xs text-emerald-100/85">
              Số dư thực tế = Đã thu ({formatVND(fundSummary.totalCollected)}) − Đã chi ({formatVND(fundSummary.totalExpenses)}). Công nợ chưa thu không cộng vào số dư này.
            </p>
          </div>

          {isAdmin && (
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onOpenAddMatch}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-emerald-900 hover:bg-emerald-50 transition-colors whitespace-nowrap"
              >
                <Trophy className="h-4 w-4 shrink-0" />
                <span>THÊM TRẬN</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenCollectPayment()}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-950/40 border border-white/25 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-950/60 transition-colors whitespace-nowrap"
              >
                <Wallet className="h-4 w-4 shrink-0" />
                <span>THU TIỀN</span>
              </button>
              <button
                type="button"
                onClick={onOpenAddExpense}
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-950/40 border border-white/25 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-950/60 transition-colors whitespace-nowrap"
              >
                <Receipt className="h-4 w-4 shrink-0" />
                <span>CHI QUỸ</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetIdempotencyKey(generateId());
                  setConfirmResetOpen(true);
                }}
                title="Xóa toàn bộ dữ liệu thu chi để nhập lại từ đầu"
                className="min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-950/40 border border-white/25 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700/80 hover:border-red-200/50 transition-colors whitespace-nowrap"
              >
                <Trash2 className="h-4 w-4 shrink-0" />
                <span>CLEAR DATA</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Key Financial Indicators */}
      <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {[
          {
            label: 'Tổng đã thu',
            value: formatVND(fundSummary.totalCollected),
            tone: 'text-emerald-700 dark:text-emerald-400',
          },
          {
            label: 'Tổng đã chi',
            value: formatVND(fundSummary.totalExpenses),
            tone: 'text-slate-900 dark:text-slate-100',
          },
          {
            label: 'Tổng công nợ',
            value: formatVND(fundSummary.totalDebt),
            tone:
              fundSummary.totalDebt > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-900 dark:text-slate-100',
          },
          {
            label: 'Tổng phát sinh',
            value: formatVND(fundSummary.totalObligated),
            tone: 'text-slate-900 dark:text-slate-100',
          },
          {
            label: 'Phát sinh hôm nay',
            value: formatVND(fundSummary.todayObligated),
            tone: 'text-slate-900 dark:text-slate-100',
          },
          {
            label: 'Thu hôm nay',
            value: formatVND(fundSummary.todayCollected),
            tone: 'text-emerald-700 dark:text-emerald-400',
          },
          {
            label: 'Quá hạn nộp',
            value: `${fundSummary.overdueMemberCount} người`,
            tone:
              fundSummary.overdueMemberCount > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-slate-100',
          },
        ].map((metric) => (
          <div
            key={metric.label}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
          >
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              {metric.label}
            </p>
            <p className={`mt-1.5 text-lg font-bold font-mono-num ${metric.tone}`}>
              {metric.value}
            </p>
          </div>
        ))}
      </section>

      {/* Overdue Warnings */}
      {overdueAlerts.length > 0 && (
        <section className="rounded-2xl border border-amber-300 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/20 p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Cảnh báo chậm nộp tiền ({overdueAlerts.length} thành viên)
              </h2>
            </div>
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Quá hạn từ 00:00 ngày D+3 (Asia/Ho_Chi_Minh)
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {overdueAlerts.map((alert) => {
              const isCritical = alert.severity === 'critical';
              return (
                <div
                  key={alert.memberId}
                  className={`rounded-xl border bg-white dark:bg-slate-900 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isCritical
                      ? 'border-red-300 dark:border-red-800'
                      : 'border-amber-300 dark:border-amber-700'
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <MemberAvatar
                      name={alert.memberName}
                      avatar={alert.memberAvatar}
                      size="md"
                      active={alert.memberActive}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {alert.memberName}
                        </p>
                        <span
                          className={`text-xs font-bold ${
                            isCritical
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          · Quá hạn {alert.overdueDays} ngày ({isCritical ? 'Cảnh báo đỏ' : 'Cảnh báo cam'})
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        Nợ quá hạn:{' '}
                        <strong className="font-mono-num text-slate-900 dark:text-slate-100">
                          {formatVND(alert.overdueAmount)}
                        </strong>{' '}
                        · Cũ nhất: {formatDateVN(alert.oldestMatchDate)} (Trận #{alert.oldestMatchNumber})
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenMemberDetail(alert.memberId)}
                      className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Chi tiết
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => onOpenCollectPayment(alert.memberId)}
                        className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs font-bold text-white whitespace-nowrap ${
                          isCritical
                            ? 'bg-red-600 hover:bg-red-700'
                            : 'bg-amber-600 hover:bg-amber-700'
                        }`}
                      >
                        Thu tiền
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Content Split: Member Cards + Recent Transactions */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        {/* Member Cards */}
        <section className="xl:col-span-2 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {isAdmin || isGuest ? `Thành viên nhóm (${visibleMembers.length})` : 'Hồ sơ & Công nợ cá nhân'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Trạng thái ngày {formatDateVN(todayStr)} và công nợ lũy kế
              </p>
            </div>

            {(isAdmin || isGuest) && (
              <div className="flex items-center gap-2">
                {memberSummaries.some((s) => !s.member.active) && (
                  <button
                    type="button"
                    onClick={() => setShowInactive((v) => !v)}
                    className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {showInactive ? 'Ẩn ngừng hoạt động' : 'Hiện tất cả'}
                  </button>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setAddingMember((v) => !v)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Thêm thành viên</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {isAdmin && addingMember && (
            <form
              onSubmit={handleAddMember}
              className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-4 flex flex-col sm:flex-row gap-3"
            >
              <input
                type="text"
                value={newMemberName}
                onChange={(e) => setNewMemberName(e.target.value)}
                placeholder="Nhập họ tên thành viên mới..."
                required
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm font-medium text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAddingMember(false)}
                  className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingMember}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" />
                  <span>{isSavingMember ? 'Đang thêm...' : 'Lưu thành viên'}</span>
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {visibleMembers.map((s) => {
              const statusMeta = DAILY_STATUS_META[s.todayStatus];
              const StatusIcon = statusMeta.Icon;

              return (
                <div
                  key={s.member.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenMemberDetail(s.member.id)}
                      className="flex items-center gap-3 min-w-0 text-left group"
                      title="Mở hồ sơ & sửa tên thành viên"
                    >
                      <MemberAvatar
                        name={s.member.name}
                        avatar={s.member.avatar}
                        size="md"
                        active={s.member.active}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate group-hover:text-emerald-700 dark:group-hover:text-emerald-400">
                            {s.member.name}
                          </h3>
                          {isAdmin && (
                            <Edit3 className="h-3.5 w-3.5 text-slate-400 group-hover:text-emerald-700 dark:group-hover:text-emerald-400 shrink-0" />
                          )}
                        </div>
                        <div className={`mt-0.5 flex items-center gap-1.5 text-xs font-semibold ${statusMeta.colorClass}`}>
                          <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>{statusMeta.label}</span>
                          {!s.member.active && (
                            <span className="text-slate-400 dark:text-slate-500">· Đã tắt</span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="text-right shrink-0">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Hôm nay</p>
                      <p className="text-sm font-bold font-mono-num text-slate-900 dark:text-slate-100">
                        {formatVND(s.todayObligated)}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <div>
                      <p className="text-slate-500 dark:text-slate-400">Tổng công nợ</p>
                      <p
                        className={`mt-0.5 text-sm font-bold font-mono-num ${
                          s.totalDebt > 0
                            ? 'text-slate-900 dark:text-slate-100'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formatVND(s.totalDebt)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-slate-500 dark:text-slate-400">Quá hạn</p>
                      <p
                        className={`mt-0.5 text-sm font-bold font-mono-num ${
                          s.overdueAmount > 0
                            ? s.overdueSeverity === 'critical'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {formatVND(s.overdueAmount)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenMemberDetail(s.member.id)}
                      className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{isAdmin ? 'Hồ sơ & Sửa' : 'Xem chi tiết'}</span>
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenCollectPayment(s.member.id, s.totalDebt > 0 ? 'MATCH' : 'LATE_FEE')
                        }
                        className={`flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold whitespace-nowrap ${
                          s.totalDebt > 0
                            ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                            : 'border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70'
                        }`}
                      >
                        <Wallet className="h-3.5 w-3.5" />
                        <span>{s.totalDebt > 0 ? 'Thu tiền' : 'Thu phạt'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Recent Transactions */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Giao dịch gần đây
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              10 mới nhất
            </span>
          </div>

          {recentTransactions.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                Chưa có giao dịch thu hoặc chi nào.
              </p>
              <p className="text-xs text-slate-400 dark:text-slate-500">
                Hãy ghi nhận trận đấu đầu tiên hoặc thu tiền quỹ để bắt đầu theo dõi.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentTransactions.map((tx) => {
                const isInflow = tx.type === 'INFLOW';
                return (
                  <div key={tx.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`h-9 w-9 shrink-0 rounded-xl flex items-center justify-center ${
                          isInflow
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                            : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400'
                        }`}
                      >
                        {isInflow ? (
                          <ArrowDownLeft className="h-4 w-4" />
                        ) : (
                          <ArrowUpRight className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {tx.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {tx.type === 'INFLOW'
                            ? formatDateTimeVN(tx.timestamp)
                            : formatDateVN(tx.dateStr)}{' '}
                          · {tx.subtitle}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 text-sm font-bold font-mono-num ${
                        isInflow
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatSignedVND(tx.amount, tx.type)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {isAdmin && (
        <ConfirmDialog
          open={confirmResetOpen}
          title="Xác nhận xóa toàn bộ dữ liệu thu chi"
          message={`Thao tác này sẽ xóa sạch toàn bộ Trận đấu, Nghĩa vụ đóng tiền, Giao dịch thu tiền (hiện có ${formatVND(
            fundSummary.totalCollected
          )}) và Khoản chi quỹ (hiện có ${formatVND(
            fundSummary.totalExpenses
          )}) để bạn nhập lại từ đầu. Danh sách thành viên, tài khoản quản trị và danh mục chi vẫn được giữ nguyên. Bạn có chắc chắn muốn xóa không?`}
          confirmLabel="Xóa toàn bộ thu chi"
          cancelLabel="Hủy"
          danger
          isBusy={isResetting}
          onConfirm={handleConfirmResetFund}
          onCancel={() => {
            if (!isResetting) setConfirmResetOpen(false);
          }}
        />
      )}
    </div>
  );
};
