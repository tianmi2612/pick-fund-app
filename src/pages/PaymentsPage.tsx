import React, { useMemo, useState } from 'react';
import { Clock, Edit3, Plus, Trash2, Wallet } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MemberAvatar } from '../components/MemberAvatar';
import { useToast } from '../components/ToastContext';
import { rpcDeletePayment } from '../services/supabaseRepository';
import {
  Match,
  Member,
  MemberFinancialSummary,
  Obligation,
  Payment,
  PaymentAllocation,
  PaymentType,
} from '../types/domain';
import { formatVND } from '../utils/currency';
import { formatDateTimeVN, formatDateVN } from '../utils/date';

interface PaymentsPageProps {
  groupId: string;
  isAdmin: boolean;
  isGuest?: boolean;
  members: Member[];
  memberSummaries: MemberFinancialSummary[];
  personalSummary: MemberFinancialSummary | null;
  payments: Payment[];
  paymentAllocations: PaymentAllocation[];
  obligations: Obligation[];
  matches: Match[];
  onAddPayment: (memberId?: string, initialPaymentType?: PaymentType) => void;
  onEditPayment: (payment: Payment) => void;
  onSuccessSync?: () => Promise<void>;
}

const PAYMENT_TYPE_LABELS: Record<PaymentType, string> = {
  MATCH: 'Tiền trận đấu',
  LATE_FEE: 'Phạt đi trễ',
  ABSENT_FEE: 'Phạt bỏ buổi',
};

export const PaymentsPage: React.FC<PaymentsPageProps> = ({
  groupId,
  isAdmin,
  isGuest = false,
  members,
  memberSummaries,
  personalSummary,
  payments,
  paymentAllocations,
  obligations,
  matches,
  onAddPayment,
  onEditPayment,
  onSuccessSync,
}) => {
  const { showToast } = useToast();
  const [memberFilter, setMemberFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | PaymentType>('ALL');
  const [deletingTarget, setDeletingTarget] = useState<Payment | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const obligationMap = useMemo(() => new Map(obligations.map((o) => [o.id, o])), [obligations]);
  const matchMap = useMemo(() => new Map(matches.map((m) => [m.id, m])), [matches]);

  const debtors = useMemo(
    () =>
      memberSummaries
        .filter((s) => s.totalDebt > 0)
        .sort((a, b) => {
          if (b.overdueAmount !== a.overdueAmount) return b.overdueAmount - a.overdueAmount;
          return b.totalDebt - a.totalDebt;
        }),
    [memberSummaries]
  );

  const totalDebt = debtors.reduce((sum, s) => sum + s.totalDebt, 0);

  const collectionBreakdown = useMemo(() => {
    let total = 0;
    let matchTotal = 0;
    let lateTotal = 0;
    let absentTotal = 0;
    for (const p of payments) {
      total += p.amount;
      if (p.paymentType === 'LATE_FEE') {
        lateTotal += p.amount;
      } else if (p.paymentType === 'ABSENT_FEE') {
        absentTotal += p.amount;
      } else {
        matchTotal += p.amount;
      }
    }
    return { total, matchTotal, lateTotal, absentTotal };
  }, [payments]);

  const filteredPayments = useMemo(() => {
    return payments
      .filter((p) => {
        if (memberFilter && p.memberId !== memberFilter) return false;
        if (typeFilter !== 'ALL' && (p.paymentType ?? 'MATCH') !== typeFilter) return false;
        return true;
      })
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
  }, [payments, memberFilter, typeFilter]);

  const handleConfirmDelete = async () => {
    if (!isAdmin || !deletingTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      await rpcDeletePayment(groupId, deletingTarget.id);
      await onSuccessSync?.();
      showToast(
        deletingTarget.paymentType === 'MATCH'
          ? 'Đã hủy giao dịch thu tiền và tính lại phân bổ FIFO.'
          : 'Đã hủy khoản thu tiền phạt.',
        'success'
      );
      setDeletingTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể hủy giao dịch.', 'error');
      setDeletingTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {isAdmin
              ? 'Quản lý thu tiền & Công nợ'
              : isGuest
              ? 'Công nợ & Lịch sử thu tiền'
              : 'Công nợ & Thanh toán cá nhân'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Thu tiền trận đấu theo FIFO · Ghi nhận phạt đi trễ và phạt bỏ buổi vào quỹ
          </p>
        </div>
        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onAddPayment(undefined, 'LATE_FEE')}
              className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-sm font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 whitespace-nowrap"
            >
              <Clock className="h-4 w-4" />
              <span>Thu tiền phạt</span>
            </button>
            <button
              type="button"
              onClick={() => onAddPayment(undefined, 'MATCH')}
              className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Thu tiền mới</span>
            </button>
          </div>
        )}
      </div>

      {/* Collection Breakdown Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: 'Tổng đã thu',
            value: formatVND(collectionBreakdown.total),
            tone: 'text-emerald-700 dark:text-emerald-400',
          },
          {
            label: 'Tiền trận đấu',
            value: formatVND(collectionBreakdown.matchTotal),
            tone: 'text-slate-900 dark:text-slate-100',
          },
          {
            label: 'Phạt đi trễ',
            value: formatVND(collectionBreakdown.lateTotal),
            tone:
              collectionBreakdown.lateTotal > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-900 dark:text-slate-100',
          },
          {
            label: 'Phạt bỏ buổi',
            value: formatVND(collectionBreakdown.absentTotal),
            tone:
              collectionBreakdown.absentTotal > 0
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

      {/* Debtors Quick Action Section (ADMIN / Guest Read-Only) or Personal Debt Card (MEMBER) */}
      {isAdmin || isGuest ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Công nợ trận đấu hiện tại ({debtors.length} người đang nợ)
            </h2>
            <span className="text-sm font-bold font-mono-num text-amber-700 dark:text-amber-400">
              Tổng nợ: {formatVND(totalDebt)}
            </span>
          </div>

          {debtors.length === 0 ? (
            <p className="py-4 text-sm text-emerald-700 dark:text-emerald-400 font-medium">
              Tất cả thành viên đã hoàn thành nghĩa vụ đóng tiền trận đấu.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {debtors.map((s) => (
                <div
                  key={s.member.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <MemberAvatar
                      name={s.member.name}
                      avatar={s.member.avatar}
                      size="sm"
                      active={s.member.active}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {s.member.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Tổng nợ:{' '}
                        <strong className="font-mono-num text-slate-900 dark:text-slate-100">
                          {formatVND(s.totalDebt)}
                        </strong>
                        {s.overdueAmount > 0 && (
                          <span className="text-red-600 dark:text-red-400 font-semibold">
                            {' '}
                            · Quá hạn {formatVND(s.overdueAmount)}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => onAddPayment(s.member.id, 'MATCH')}
                      className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      <span>Thu tiền</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        personalSummary && (
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Tổng hợp công nợ của bạn ({personalSummary.member.name})
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Tổng phải đóng</p>
                <p className="mt-1 text-base font-bold font-mono-num text-slate-900 dark:text-slate-100">
                  {formatVND(personalSummary.totalObligated)}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Đã nộp</p>
                <p className="mt-1 text-base font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                  {formatVND(personalSummary.totalPaid)}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Công nợ hiện tại</p>
                <p className="mt-1 text-base font-bold font-mono-num text-amber-700 dark:text-amber-400">
                  {formatVND(personalSummary.totalDebt)}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">Quá hạn</p>
                <p
                  className={`mt-1 text-base font-bold font-mono-num ${
                    personalSummary.overdueAmount > 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {formatVND(personalSummary.overdueAmount)}
                </p>
              </div>
            </div>
          </section>
        )
      )}

      {/* Payment History */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {isAdmin || isGuest
              ? `Lịch sử giao dịch thu tiền (${filteredPayments.length})`
              : `Lịch sử thanh toán của bạn (${filteredPayments.length})`}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'ALL' | PaymentType)}
              className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
              aria-label="Lọc lịch sử thu tiền theo loại khoản thu"
            >
              <option value="ALL">Tất cả loại thu</option>
              <option value="MATCH">Tiền trận đấu</option>
              <option value="LATE_FEE">Phạt đi trễ</option>
              <option value="ABSENT_FEE">Phạt bỏ buổi</option>
            </select>
            {(isAdmin || isGuest) && (
              <select
                value={memberFilter}
                onChange={(e) => setMemberFilter(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
                aria-label="Lọc lịch sử thu tiền theo thành viên"
              >
                <option value="">Tất cả thành viên</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {filteredPayments.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Chưa có giao dịch thu tiền nào khớp bộ lọc.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredPayments.map((p) => {
              const member = memberMap.get(p.memberId);
              const allocs = paymentAllocations.filter((a) => a.paymentId === p.id);
              const pType: PaymentType = p.paymentType ?? 'MATCH';
              const typeToneClass =
                pType === 'LATE_FEE'
                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                  : pType === 'ABSENT_FEE'
                  ? 'text-red-600 dark:text-red-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-400 font-medium';

              return (
                <div key={p.id} className="py-4 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <MemberAvatar
                        name={member?.name ?? '?'}
                        avatar={member?.avatar}
                        size="sm"
                        active={member?.active ?? true}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {member?.name ?? 'Thành viên'}
                          <span className={`ml-1.5 text-xs ${typeToneClass}`}>
                            · {PAYMENT_TYPE_LABELS[pType]}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {formatDateTimeVN(p.paidAt)}
                          {p.note ? ` · ${p.note}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3">
                      <span className="text-base font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                        +{formatVND(p.amount)}
                      </span>
                      {isAdmin && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onEditPayment(p)}
                            className="min-h-[38px] inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Sửa</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingTarget(p)}
                            className="min-h-[38px] inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Hủy</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {allocs.length > 0 && (
                    <div className="ml-0 sm:ml-12 rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3 py-2 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                      {allocs.map((a) => {
                        const ob = obligationMap.get(a.obligationId);
                        const match = ob?.matchId ? matchMap.get(ob.matchId) : undefined;
                        return (
                          <div key={a.id} className="flex items-center justify-between gap-2">
                            <span>
                              {ob?.sourceType === 'LATE_FEE'
                                ? `Khoản phạt đi trễ · Ngày ${formatDateVN(
                                    ob.occurredDate ?? ob.createdAt.slice(0, 10)
                                  )}`
                                : ob?.sourceType === 'ABSENT_FEE'
                                ? `Khoản phạt bỏ buổi · Ngày ${formatDateVN(
                                    ob.occurredDate ?? ob.createdAt.slice(0, 10)
                                  )}`
                                : `Phân bổ FIFO: ${
                                    match
                                      ? `Ngày ${formatDateVN(match.matchDate)} · Trận #${match.matchNumber}`
                                      : 'Khoản nợ'
                                  }`}
                            </span>
                            <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                              {formatVND(a.allocatedAmount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(deletingTarget)}
        title="Xác nhận hủy giao dịch thu tiền"
        message={
          deletingTarget
            ? (deletingTarget.paymentType ?? 'MATCH') === 'MATCH'
              ? `Bạn có chắc muốn hủy giao dịch thu ${formatVND(
                  deletingTarget.amount
                )}? Hệ thống sẽ tự động tính lại phân bổ FIFO cho thành viên và kiểm tra số dư quỹ lịch sử.`
              : `Bạn có chắc muốn hủy khoản thu ${PAYMENT_TYPE_LABELS[
                  deletingTarget.paymentType ?? 'MATCH'
                ].toLowerCase()} ${formatVND(
                  deletingTarget.amount
                )}? Nghĩa vụ phạt đi kèm sẽ được xóa và số dư quỹ lịch sử sẽ được kiểm tra.`
            : ''
        }
        confirmLabel="Hủy giao dịch"
        danger
        isBusy={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingTarget(null)}
      />
    </div>
  );
};
