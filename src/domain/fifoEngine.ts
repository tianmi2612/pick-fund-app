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
    const matchA = a.matchId ? matchMap.get(a.matchId) : undefined;
    const matchB = b.matchId ? matchMap.get(b.matchId) : undefined;
    const dateA = matchA?.matchDate ?? a.occurredDate ?? '9999-99-99';
    const dateB = matchB?.matchDate ?? b.occurredDate ?? '9999-99-99';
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
 * Penalty payments (LATE_FEE / ABSENT_FEE) allocate 1-to-1 to their linked obligation
 * so they never consume or alter match debt FIFO ordering.
 */
export function recomputeMemberFifo(
  memberObligations: Obligation[],
  memberPayments: Payment[],
  matchMap: Map<string, Match>,
  memberName = 'thành viên'
): FifoRecomputeResult {
  const matchObs = memberObligations.filter((ob) => (ob.sourceType ?? 'MATCH') === 'MATCH');
  const matchPayments = memberPayments.filter((p) => (p.paymentType ?? 'MATCH') === 'MATCH');
  const penaltyPayments = memberPayments.filter(
    (p) => p.paymentType === 'LATE_FEE' || p.paymentType === 'ABSENT_FEE'
  );

  const totalMatchObligated = matchObs.reduce((sum, ob) => sum + ob.amount, 0);
  const totalMatchPaid = matchPayments.reduce((sum, p) => sum + p.amount, 0);

  if (totalMatchPaid > totalMatchObligated) {
    throw new Error(
      `Thao tác bị chặn: Tổng tiền đã thu của ${memberName} (${formatVND(totalMatchPaid)}) lớn hơn tổng nghĩa vụ phải đóng (${formatVND(totalMatchObligated)}). Vui lòng sửa hoặc hủy giao dịch thu tiền liên quan trước.`
    );
  }

  const sortedObligations = sortObligationsFifo(memberObligations, matchMap).map((ob) => ({
    ...ob,
    remainingAmount: ob.amount,
  }));
  const obById = new Map(sortedObligations.map((ob) => [ob.id, ob]));

  const allocations: PaymentAllocation[] = [];

  // 1. Direct 1-to-1 allocation for penalty payments
  for (const payment of sortPaymentsChronologically(penaltyPayments)) {
    const linked = payment.linkedObligationId ? obById.get(payment.linkedObligationId) : undefined;
    if (!linked) {
      throw new Error(`Lỗi phân bổ khoản phạt cho ${memberName}: thiếu nghĩa vụ phạt liên kết.`);
    }
    const allocate = Math.min(payment.amount, linked.remainingAmount);
    linked.remainingAmount -= allocate;
    allocations.push({
      id: generateId(),
      paymentId: payment.id,
      obligationId: linked.id,
      allocatedAmount: allocate,
    });
  }

  // 2. FIFO allocation for match payments
  const sortedMatchPayments = sortPaymentsChronologically(matchPayments);
  const sortedMatchObs = sortedObligations.filter((ob) => (ob.sourceType ?? 'MATCH') === 'MATCH');

  for (const payment of sortedMatchPayments) {
    let remainingToAllocate = payment.amount;

    for (const obligation of sortedMatchObs) {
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
