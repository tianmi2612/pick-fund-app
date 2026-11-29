import {
  Expense,
  FundSummary,
  Obligation,
  Payment,
} from '../types/domain';
import { formatVND } from '../utils/currency';
import { formatDateVN, todayVN, toVNDateString } from '../utils/date';

export function calculateFundSummary(
  obligations: Obligation[],
  payments: Payment[],
  expenses: Expense[],
  overdueMemberCount: number,
  referenceDateStr: string = todayVN()
): FundSummary {
  const totalObligated = obligations.reduce((sum, ob) => sum + ob.amount, 0);
  const totalCollected = payments.reduce((sum, p) => sum + p.amount, 0);
  const totalDebt = totalObligated - totalCollected;
  const totalExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
  const fundBalance = totalCollected - totalExpenses;

  // Note: todayObligated uses obligations linked to today's matches when available,
  // or caller can compute via match map; here we return 0 if matchMap isn't passed.
  const todayCollected = payments.reduce((sum, p) => {
    return toVNDateString(p.paidAt) === referenceDateStr ? sum + p.amount : sum;
  }, 0);

  return {
    totalObligated,
    totalCollected,
    totalDebt,
    totalExpenses,
    fundBalance,
    todayObligated: 0,
    todayCollected,
    overdueMemberCount,
  };
}

/**
 * Validates that across the entire chronological history (by VN calendar date),
 * end-of-day fund balance never drops below 0, and overall balance never drops below 0.
 * Inflows on date D are available to cover outflows on date D.
 */
export function validateFundBalanceHistory(
  payments: Payment[],
  expenses: Expense[]
): void {
  const dailyDelta = new Map<string, { inflow: number; outflow: number }>();

  for (const p of payments) {
    const dateKey = toVNDateString(p.paidAt);
    const entry = dailyDelta.get(dateKey) ?? { inflow: 0, outflow: 0 };
    entry.inflow += p.amount;
    dailyDelta.set(dateKey, entry);
  }

  for (const e of expenses) {
    const dateKey = e.expenseDate;
    const entry = dailyDelta.get(dateKey) ?? { inflow: 0, outflow: 0 };
    entry.outflow += e.amount;
    dailyDelta.set(dateKey, entry);
  }

  const sortedDates = Array.from(dailyDelta.keys()).sort((a, b) => a.localeCompare(b));
  let runningBalance = 0;

  for (const dateKey of sortedDates) {
    const { inflow, outflow } = dailyDelta.get(dateKey)!;
    const balanceBeforeOutflow = runningBalance + inflow;
    runningBalance = balanceBeforeOutflow - outflow;

    if (runningBalance < 0) {
      throw new Error(
        `Thao tác bị chặn: Tại ngày ${formatDateVN(dateKey)}, số dư quỹ sẽ bị âm (${formatVND(runningBalance)}). Số dư khả dụng tính đến ngày này chỉ có ${formatVND(Math.max(0, balanceBeforeOutflow))}.`
      );
    }
  }

  const totalIn = payments.reduce((sum, p) => sum + p.amount, 0);
  const totalOut = expenses.reduce((sum, e) => sum + e.amount, 0);
  if (totalIn - totalOut < 0) {
    throw new Error(
      `Thao tác bị chặn: Tổng chi (${formatVND(totalOut)}) vượt quá tổng tiền đã thu (${formatVND(totalIn)}).`
    );
  }
}
