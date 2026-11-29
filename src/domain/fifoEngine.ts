import { Match, Obligation, Payment, PaymentAllocation } from '../types/domain';
import { formatVND } from '../utils/currency';
import { generateId } from '../utils/id';

export interface FifoRecomputeResult {
  updatedObligations: Obligation[];
  allocations: PaymentAllocation[];
}

export function sortObligationsFifo(
  obligations: Obligation[],
  matchMap: Map<string, Match>
): Obligation[] {
  return [...obligations].sort((a, b) => {
    const matchA = matchMap.get(a.matchId);
    const matchB = matchMap.get(b.matchId);
    const dateA = matchA?.matchDate ?? '9999-99-99';
    const dateB = matchB?.matchDate ?? '9999-99-99';
    if (dateA !== dateB) return dateA.localeCompare(dateB);

    const numA = matchA?.matchNumber ?? Number.MAX_SAFE_INTEGER;
    const numB = matchB?.matchNumber ?? Number.MAX_SAFE_INTEGER;
    if (numA !== numB) return numA - numB;

    return a.id.localeCompare(b.id);
  });
}

export function sortPaymentsChronologically(payments: Payment[]): Payment[] {
  return [...payments].sort((a, b) => {
    if (a.paidAt !== b.paidAt) return a.paidAt.localeCompare(b.paidAt);
    if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
    return a.id.localeCompare(b.id);
  });
}

/**
 * Deterministically recomputes all FIFO PaymentAllocations and Obligation.remainingAmount
 * for a single member from source obligations and payments.
 * Throws an explicit error if total collected exceeds total obligated.
 */
export function recomputeMemberFifo(
  memberObligations: Obligation[],
  memberPayments: Payment[],
  matchMap: Map<string, Match>,
  memberName = 'thành viên'
): FifoRecomputeResult {
  const totalObligated = memberObligations.reduce((sum, ob) => sum + ob.amount, 0);
  const totalPaid = memberPayments.reduce((sum, p) => sum + p.amount, 0);

  if (totalPaid > totalObligated) {
    throw new Error(
      `Thao tác bị chặn: Tổng tiền đã thu của ${memberName} (${formatVND(totalPaid)}) lớn hơn tổng nghĩa vụ phải đóng (${formatVND(totalObligated)}). Vui lòng sửa hoặc hủy giao dịch thu tiền liên quan trước.`
    );
  }

  const sortedObligations = sortObligationsFifo(memberObligations, matchMap).map((ob) => ({
    ...ob,
    remainingAmount: ob.amount,
  }));

  const sortedPayments = sortPaymentsChronologically(memberPayments);
  const allocations: PaymentAllocation[] = [];

  for (const payment of sortedPayments) {
    let remainingToAllocate = payment.amount;

    for (const obligation of sortedObligations) {
      if (remainingToAllocate <= 0) break;
      if (obligation.remainingAmount <= 0) continue;

      const allocate = Math.min(remainingToAllocate, obligation.remainingAmount);
      obligation.remainingAmount -= allocate;
      remainingToAllocate -= allocate;

      allocations.push({
        id: generateId(),
        paymentId: payment.id,
        obligationId: obligation.id,
        allocatedAmount: allocate,
      });
    }

    if (remainingToAllocate !== 0) {
      throw new Error(
        `Lỗi phân bổ FIFO cho ${memberName}: còn dư ${formatVND(remainingToAllocate)} chưa được phân bổ.`
      );
    }
  }

  return {
    updatedObligations: sortedObligations,
    allocations,
  };
}
