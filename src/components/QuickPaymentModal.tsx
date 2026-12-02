import React, { useEffect, useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import { sortObligationsFifo } from '../domain/fifoEngine';
import { rpcCreatePayment, rpcUpdatePayment } from '../services/supabaseRepository';
import {
  AppSettings,
  Match,
  MemberFinancialSummary,
  Obligation,
  Payment,
  PaymentType,
} from '../types/domain';
import { formatVND, parseVNDInput } from '../utils/currency';
import {
  formatDateVN,
  fromVNLocalDateTimeInput,
  toVNLocalDateTimeInput,
} from '../utils/date';
import { generateId } from '../utils/id';
import { useToast } from './ToastContext';

interface QuickPaymentModalProps {
  open: boolean;
  groupId: string;
  initialMemberId?: string;
  initialPaymentType?: PaymentType;
  editingPayment?: Payment | null;
  settings: AppSettings;
  summaries: MemberFinancialSummary[];
  obligations: Obligation[];
  matches: Match[];
  onSuccessSync?: () => Promise<void>;
  onClose: () => void;
}

const PAYMENT_TYPE_OPTIONS: Array<{
  id: PaymentType;
  label: string;
  shortDesc: string;
}> = [
  { id: 'MATCH', label: 'Tiền trận đấu', shortDesc: 'Trừ công nợ trận đấu theo FIFO' },
  { id: 'LATE_FEE', label: 'Phạt đi trễ', shortDesc: 'Ghi nhận trực tiếp vào quỹ' },
  { id: 'ABSENT_FEE', label: 'Phạt bỏ buổi', shortDesc: 'Ghi nhận trực tiếp vào quỹ' },
];

export const QuickPaymentModal: React.FC<QuickPaymentModalProps> = ({
  open,
  groupId,
  initialMemberId,
  initialPaymentType = 'MATCH',
  editingPayment,
  settings,
  summaries,
  obligations,
  matches,
  onSuccessSync,
  onClose,
}) => {
  const { showToast } = useToast();
  const [paymentType, setPaymentType] = useState<PaymentType>('MATCH');
  const [memberId, setMemberId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [paidAtInput, setPaidAtInput] = useState('');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateId());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const getDefaultPenaltyAmount = (type: PaymentType): string => {
    if (type === 'LATE_FEE') {
      return settings.lateFeeAmount > 0 ? String(settings.lateFeeAmount) : '';
    }
    if (type === 'ABSENT_FEE') {
      return settings.absentFeeAmount > 0 ? String(settings.absentFeeAmount) : '';
    }
    return '';
  };

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setIsSubmitting(false);
    setIdempotencyKey(generateId());

    if (editingPayment) {
      setPaymentType(editingPayment.paymentType ?? 'MATCH');
      setMemberId(editingPayment.memberId);
      setAmountInput(String(editingPayment.amount));
      setPaidAtInput(toVNLocalDateTimeInput(editingPayment.paidAt));
      setNote(editingPayment.note);
    } else {
      const nextType: PaymentType = initialPaymentType ?? 'MATCH';
      setPaymentType(nextType);
      const preferredMember =
        summaries.find((s) => s.member.id === initialMemberId) ??
        (nextType === 'MATCH'
          ? summaries.find((s) => s.totalDebt > 0) ?? summaries[0]
          : summaries.find((s) => s.member.active) ?? summaries[0]);
      const chosenId = initialMemberId || preferredMember?.member.id || '';
      setMemberId(chosenId);

      if (nextType === 'MATCH') {
        const chosenSummary = summaries.find((s) => s.member.id === chosenId);
        setAmountInput(
          chosenSummary && chosenSummary.totalDebt > 0 ? String(chosenSummary.totalDebt) : ''
        );
      } else {
        setAmountInput(getDefaultPenaltyAmount(nextType));
      }
      setPaidAtInput(toVNLocalDateTimeInput());
      setNote('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMemberId, initialPaymentType, editingPayment]);

  const selectedSummary = useMemo(
    () => summaries.find((s) => s.member.id === memberId),
    [summaries, memberId]
  );

  const numericAmount = parseVNDInput(amountInput);
  const isPenaltyMode = paymentType !== 'MATCH';

  // Maximum allowed only applies to MATCH payments (no overpayment beyond match debt).
  // Penalties create a 1-to-1 obligation + payment and can always be collected.
  const maxPayable = useMemo(() => {
    if (!selectedSummary) return 0;
    if (paymentType !== 'MATCH') return Number.MAX_SAFE_INTEGER;
    if (
      editingPayment &&
      editingPayment.paymentType === 'MATCH' &&
      editingPayment.memberId === selectedSummary.member.id
    ) {
      return selectedSummary.totalDebt + editingPayment.amount;
    }
    return selectedSummary.totalDebt;
  }, [selectedSummary, editingPayment, paymentType]);

  // Live FIFO preview for new MATCH payments
  const fifoPreview = useMemo(() => {
    if (!memberId || numericAmount <= 0 || editingPayment || paymentType !== 'MATCH') {
      return [];
    }
    const matchMap = new Map(matches.map((m) => [m.id, m]));
    const unpaidObs = sortObligationsFifo(
      obligations.filter(
        (o) =>
          o.memberId === memberId &&
          o.remainingAmount > 0 &&
          (o.sourceType ?? 'MATCH') === 'MATCH'
      ),
      matchMap
    );

    let rem = numericAmount;
    const rows: Array<{
      obligationId: string;
      matchDate: string;
      matchNumber: number;
      allocated: number;
      remainingAfter: number;
    }> = [];

    for (const ob of unpaidObs) {
      if (rem <= 0) break;
      const alloc = Math.min(rem, ob.remainingAmount);
      rem -= alloc;
      const m = ob.matchId ? matchMap.get(ob.matchId) : undefined;
      rows.push({
        obligationId: ob.id,
        matchDate: m?.matchDate ?? ob.occurredDate ?? '',
        matchNumber: m?.matchNumber ?? 1,
        allocated: alloc,
        remainingAfter: ob.remainingAmount - alloc,
      });
    }
    return rows;
  }, [memberId, numericAmount, editingPayment, paymentType, obligations, matches]);

  if (!open) return null;

  const handlePaymentTypeChange = (nextType: PaymentType) => {
    if (editingPayment) return;
    setPaymentType(nextType);
    setErrorMsg(null);
    if (nextType === 'MATCH') {
      setAmountInput(
        selectedSummary && selectedSummary.totalDebt > 0 ? String(selectedSummary.totalDebt) : ''
      );
    } else {
      setAmountInput(getDefaultPenaltyAmount(nextType));
    }
  };

  const handleMemberChange = (nextId: string) => {
    setMemberId(nextId);
    setErrorMsg(null);
    if (!editingPayment && paymentType === 'MATCH') {
      const s = summaries.find((item) => item.member.id === nextId);
      setAmountInput(s && s.totalDebt > 0 ? String(s.totalDebt) : '');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg(null);

    if (!memberId) {
      setErrorMsg('Vui lòng chọn thành viên.');
      return;
    }
    if (numericAmount <= 0) {
      setErrorMsg('Số tiền thanh toán phải lớn hơn 0đ.');
      return;
    }
    if (paymentType === 'MATCH' && numericAmount > maxPayable) {
      setErrorMsg(
        `Số tiền thu (${formatVND(numericAmount)}) vượt quá công nợ trận đấu tối đa có thể thu (${formatVND(maxPayable)}). Hệ thống không hỗ trợ trả trước tiền trận.`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const paidAtIso = fromVNLocalDateTimeInput(paidAtInput);
      if (editingPayment) {
        await rpcUpdatePayment(
          groupId,
          editingPayment.id,
          {
            amount: numericAmount,
            paidAt: paidAtIso,
            note,
          },
          idempotencyKey
        );
        showToast(
          editingPayment.paymentType === 'MATCH'
            ? 'Đã cập nhật giao dịch thu tiền và phân bổ lại FIFO.'
            : 'Đã cập nhật khoản thu tiền phạt.',
          'success'
        );
      } else {
        await rpcCreatePayment(
          groupId,
          {
            memberId,
            amount: numericAmount,
            paidAt: paidAtIso,
            note,
            paymentType,
          },
          idempotencyKey
        );
        const successLabel =
          paymentType === 'LATE_FEE'
            ? `Đã thu phạt đi trễ ${formatVND(numericAmount)} thành công.`
            : paymentType === 'ABSENT_FEE'
            ? `Đã thu phạt bỏ buổi ${formatVND(numericAmount)} thành công.`
            : `Đã thu ${formatVND(numericAmount)} thành công.`;
        showToast(successLabel, 'success');
      }
      await onSuccessSync?.();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể lưu giao dịch thu tiền.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      setIdempotencyKey(generateId());
    } finally {
      setIsSubmitting(false);
    }
  };

  const currentTypeOption = PAYMENT_TYPE_OPTIONS.find((opt) => opt.id === paymentType);
  const canSubmit =
    !isSubmitting &&
    Boolean(memberId) &&
    numericAmount > 0 &&
    (paymentType !== 'MATCH' || maxPayable > 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
    >
      <div className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <h2 id="payment-modal-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
            {editingPayment ? 'Sửa giao dịch thu tiền' : 'Ghi nhận thu tiền'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm font-medium text-red-800 dark:text-red-200">
              {errorMsg}
            </div>
          )}

          {/* Payment Type Selector */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Loại khoản thu
            </label>
            {editingPayment ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {currentTypeOption?.label ?? 'Tiền trận đấu'}
                <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                  · {currentTypeOption?.shortDesc}
                </span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {PAYMENT_TYPE_OPTIONS.map((opt) => {
                    const isSelected = paymentType === opt.id;
                    const activeStyle =
                      opt.id === 'MATCH'
                        ? 'border-emerald-700 bg-emerald-700 text-white shadow-xs'
                        : opt.id === 'LATE_FEE'
                        ? 'border-amber-600 bg-amber-600 text-white shadow-xs'
                        : 'border-red-600 bg-red-600 text-white shadow-xs';
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handlePaymentTypeChange(opt.id)}
                        className={`min-h-[42px] rounded-xl border px-2.5 py-2 text-xs font-bold transition-colors whitespace-nowrap ${
                          isSelected
                            ? activeStyle
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                  {currentTypeOption?.shortDesc}
                </p>
              </>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Thành viên nộp tiền
            </label>
            <select
              value={memberId}
              onChange={(e) => handleMemberChange(e.target.value)}
              disabled={Boolean(editingPayment)}
              required
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-semibold text-slate-900 dark:text-slate-100 disabled:opacity-60 focus:border-emerald-600 focus:outline-none"
            >
              <option value="">-- Chọn thành viên --</option>
              {summaries.map((s) => (
                <option key={s.member.id} value={s.member.id}>
                  {s.member.name}
                  {paymentType === 'MATCH'
                    ? ` (Nợ: ${formatVND(s.totalDebt)})`
                    : s.totalDebt > 0
                    ? ` (Nợ trận: ${formatVND(s.totalDebt)})`
                    : ''}
                  {!s.member.active ? ' · Ngừng hoạt động' : ''}
                </option>
              ))}
            </select>
            {selectedSummary && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                <span>
                  Nợ trận đấu hiện tại:{' '}
                  <strong className="font-mono-num text-slate-900 dark:text-slate-100">
                    {formatVND(selectedSummary.totalDebt)}
                  </strong>
                </span>
                {selectedSummary.overdueAmount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-red-600 dark:text-red-400 font-semibold">
                      Quá hạn: <span className="font-mono-num">{formatVND(selectedSummary.overdueAmount)}</span>
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                {isPenaltyMode ? 'Số tiền phạt (VNĐ)' : 'Số tiền thanh toán (VNĐ)'}
              </label>
              {!editingPayment && paymentType === 'MATCH' && selectedSummary && selectedSummary.totalDebt > 0 && (
                <div className="flex items-center gap-2">
                  {selectedSummary.overdueAmount > 0 &&
                    selectedSummary.overdueAmount < selectedSummary.totalDebt && (
                      <button
                        type="button"
                        onClick={() => setAmountInput(String(selectedSummary.overdueAmount))}
                        className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                      >
                        Nộp đủ quá hạn ({formatVND(selectedSummary.overdueAmount)})
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => setAmountInput(String(selectedSummary.totalDebt))}
                    className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    Nộp hết ({formatVND(selectedSummary.totalDebt)})
                  </button>
                </div>
              )}
              {!editingPayment && paymentType === 'LATE_FEE' && settings.lateFeeAmount > 0 && (
                <button
                  type="button"
                  onClick={() => setAmountInput(String(settings.lateFeeAmount))}
                  className="text-xs font-semibold text-amber-700 dark:text-amber-400 hover:underline"
                >
                  Mức mặc định ({formatVND(settings.lateFeeAmount)})
                </button>
              )}
              {!editingPayment && paymentType === 'ABSENT_FEE' && settings.absentFeeAmount > 0 && (
                <button
                  type="button"
                  onClick={() => setAmountInput(String(settings.absentFeeAmount))}
                  className="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline"
                >
                  Mức mặc định ({formatVND(settings.absentFeeAmount)})
                </button>
              )}
            </div>
            <input
              type="text"
              inputMode="numeric"
              value={numericAmount > 0 ? numericAmount.toLocaleString('vi-VN') : ''}
              onChange={(e) => setAmountInput(e.target.value.replace(/[^\d]/g, ''))}
              placeholder={isPenaltyMode ? 'Ví dụ: 20.000' : 'Ví dụ: 25.000'}
              required
              className="w-full min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-lg font-mono-num font-bold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Ngày giờ thanh toán
            </label>
            <input
              type="datetime-local"
              value={paidAtInput}
              onChange={(e) => setPaidAtInput(e.target.value)}
              required
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-medium text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Ghi chú (tùy chọn)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                paymentType === 'LATE_FEE'
                  ? 'Ví dụ: Đi trễ 20 phút buổi đánh tối thứ 4'
                  : paymentType === 'ABSENT_FEE'
                  ? 'Ví dụ: Bỏ buổi không báo trước'
                  : 'Ví dụ: Chuyển khoản Vietcombank / Tiền mặt'
              }
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
            />
          </div>

          {!editingPayment && paymentType === 'MATCH' && fifoPreview.length > 0 && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 p-3.5">
              <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200 mb-2">
                Dự kiến phân bổ tự động theo FIFO (cũ nhất trước)
              </p>
              <div className="space-y-1.5 text-xs">
                {fifoPreview.map((row) => (
                  <div key={row.obligationId} className="flex items-center justify-between text-slate-700 dark:text-slate-300">
                    <span>
                      Ngày {formatDateVN(row.matchDate)} · Trận #{row.matchNumber}
                    </span>
                    <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                      +{formatVND(row.allocated)}
                      {row.remainingAfter > 0 ? ` (còn ${formatVND(row.remainingAfter)})` : ' (đủ)'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!editingPayment && isPenaltyMode && numericAmount > 0 && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200">
              Khoản thu <strong>{currentTypeOption?.label.toLowerCase()}</strong> ({formatVND(numericAmount)}) sẽ cộng thẳng vào số dư quỹ hiện tại và không cấn trừ vào công nợ các trận đấu.
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-6 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Check className="h-4 w-4" />
              <span>
                {isSubmitting
                  ? 'Đang thu...'
                  : paymentType === 'LATE_FEE' && !editingPayment
                  ? 'Thu phạt đi trễ'
                  : paymentType === 'ABSENT_FEE' && !editingPayment
                  ? 'Thu phạt bỏ buổi'
                  : 'Xác nhận thu tiền'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
