import {
  Expense,
  ExpenseCategory,
  Match,
  Member,
  Obligation,
  Payment,
  PaymentAllocation,
} from '../types/domain';
import { formatDateVN, toVNDateString, toVNMonthKey } from '../utils/date';

export interface CashflowPeriodReport {
  startDate: string;
  endDate: string;
  openingBalance: number;
  periodInflow: number;
  periodOutflow: number;
  netCashflow: number;
  closingBalance: number;
  closingDebt: number;
  inflowCount: number;
  outflowCount: number;
}

export interface MonthlyChartPoint {
  month: string; // YYYY-MM
  label: string; // MM/YYYY
  inflow: number;
  outflow: number;
  net: number;
}

export interface CategoryBreakdownPoint {
  categoryId: string;
  name: string;
  amount: number;
  percentage: number;
}

export interface BalanceTrendPoint {
  date: string;
  label: string;
  balance: number;
}

export interface MemberWinLossPoint {
  memberId: string;
  name: string;
  wins: number;
  losses: number;
  matchesPlayed: number;
}

export function computePeriodCashflowReport(
  startDate: string,
  endDate: string,
  payments: Payment[],
  expenses: Expense[],
  obligations: Obligation[],
  allocations: PaymentAllocation[],
  matches: Match[]
): CashflowPeriodReport {
  let inflowBefore = 0;
  let inflowDuring = 0;
  let inflowCount = 0;

  for (const p of payments) {
    const paidDate = toVNDateString(p.paidAt);
    if (paidDate < startDate) {
      inflowBefore += p.amount;
    } else if (paidDate >= startDate && paidDate <= endDate) {
      inflowDuring += p.amount;
      inflowCount += 1;
    }
  }

  let outflowBefore = 0;
  let outflowDuring = 0;
  let outflowCount = 0;

  for (const e of expenses) {
    if (e.expenseDate < startDate) {
      outflowBefore += e.amount;
    } else if (e.expenseDate >= startDate && e.expenseDate <= endDate) {
      outflowDuring += e.amount;
      outflowCount += 1;
    }
  }

  const openingBalance = inflowBefore - outflowBefore;
  const netCashflow = inflowDuring - outflowDuring;
  const closingBalance = openingBalance + inflowDuring - outflowDuring;

  // Closing debt as of endDate: obligations from matches <= endDate minus allocations from payments <= endDate
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const paymentMap = new Map(payments.map((p) => [p.id, p]));
  const obligationById = new Map(obligations.map((o) => [o.id, o]));

  let obligatedUpToEnd = 0;
  for (const ob of obligations) {
    const obDate = (ob.matchId ? matchMap.get(ob.matchId)?.matchDate : undefined) ?? ob.occurredDate;
    if (obDate && obDate <= endDate) {
      obligatedUpToEnd += ob.amount;
    }
  }

  let paidForThoseObligationsUpToEnd = 0;
  for (const alloc of allocations) {
    const p = paymentMap.get(alloc.paymentId);
    const ob = obligationById.get(alloc.obligationId);
    const obDate = ob
      ? (ob.matchId ? matchMap.get(ob.matchId)?.matchDate : undefined) ?? ob.occurredDate
      : undefined;
    if (p && obDate && obDate <= endDate && toVNDateString(p.paidAt) <= endDate) {
      paidForThoseObligationsUpToEnd += alloc.allocatedAmount;
    }
  }

  const closingDebt = Math.max(0, obligatedUpToEnd - paidForThoseObligationsUpToEnd);

  return {
    startDate,
    endDate,
    openingBalance,
    periodInflow: inflowDuring,
    periodOutflow: outflowDuring,
    netCashflow,
    closingBalance,
    closingDebt,
    inflowCount,
    outflowCount,
  };
}

export function computeMonthlyChartData(
  payments: Payment[],
  expenses: Expense[]
): MonthlyChartPoint[] {
  const map = new Map<string, { inflow: number; outflow: number }>();

  for (const p of payments) {
    const m = toVNMonthKey(p.paidAt);
    const entry = map.get(m) ?? { inflow: 0, outflow: 0 };
    entry.inflow += p.amount;
    map.set(m, entry);
  }

  for (const e of expenses) {
    const m = toVNMonthKey(e.expenseDate);
    const entry = map.get(m) ?? { inflow: 0, outflow: 0 };
    entry.outflow += e.amount;
    map.set(m, entry);
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, { inflow, outflow }]) => {
      const [y, m] = month.split('-');
      return {
        month,
        label: `${m}/${y}`,
        inflow,
        outflow,
        net: inflow - outflow,
      };
    });
}

export function computeExpenseCategoryBreakdown(
  expenses: Expense[],
  categories: ExpenseCategory[]
): CategoryBreakdownPoint[] {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const totals = new Map<string, number>();
  let grandTotal = 0;

  for (const e of expenses) {
    totals.set(e.categoryId, (totals.get(e.categoryId) ?? 0) + e.amount);
    grandTotal += e.amount;
  }

  return Array.from(totals.entries())
    .map(([categoryId, amount]) => ({
      categoryId,
      name: catMap.get(categoryId) ?? 'Danh mục khác',
      amount,
      percentage: grandTotal > 0 ? Math.round((amount / grandTotal) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.amount - a.amount);
}

export function computeBalanceTrendData(
  payments: Payment[],
  expenses: Expense[]
): BalanceTrendPoint[] {
  const daily = new Map<string, { inflow: number; outflow: number }>();

  for (const p of payments) {
    const d = toVNDateString(p.paidAt);
    const entry = daily.get(d) ?? { inflow: 0, outflow: 0 };
    entry.inflow += p.amount;
    daily.set(d, entry);
  }

  for (const e of expenses) {
    const d = e.expenseDate;
    const entry = daily.get(d) ?? { inflow: 0, outflow: 0 };
    entry.outflow += e.amount;
    daily.set(d, entry);
  }

  let running = 0;
  return Array.from(daily.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, { inflow, outflow }]) => {
      running += inflow - outflow;
      return {
        date,
        label: formatDateVN(date).slice(0, 5),
        balance: running,
      };
    });
}

export function computeMemberWinLossChart(
  members: Member[],
  matches: Match[]
): MemberWinLossPoint[] {
  return members
    .map((member) => {
      let wins = 0;
      let losses = 0;
      for (const m of matches) {
        const inA = m.teamA[0] === member.id || m.teamA[1] === member.id;
        const inB = m.teamB[0] === member.id || m.teamB[1] === member.id;
        if (inA || inB) {
          const won = (inA && m.winnerTeam === 'A') || (inB && m.winnerTeam === 'B');
          if (won) wins += 1;
          else losses += 1;
        }
      }
      return {
        memberId: member.id,
        name: member.name,
        wins,
        losses,
        matchesPlayed: wins + losses,
      };
    })
    .filter((pt) => pt.matchesPlayed > 0 || members.length <= 8);
}
