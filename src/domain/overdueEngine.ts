import {
  AppSettings,
  DailyPaymentStatus,
  Match,
  Member,
  MemberFinancialSummary,
  Obligation,
  OverdueAlert,
  OverdueSeverity,
  Payment,
} from '../types/domain';
import { calendarDaysBetween, todayVN } from '../utils/date';
import { sortObligationsFifo } from './fifoEngine';

export function computeDailyPaymentStatus(
  dayObligations: Obligation[]
): DailyPaymentStatus {
  if (dayObligations.length === 0) {
    return 'NONE';
  }
  const totalDay = dayObligations.reduce((sum, ob) => sum + ob.amount, 0);
  const remainingDay = dayObligations.reduce((sum, ob) => sum + ob.remainingAmount, 0);
  if (remainingDay === 0) {
    return 'PAID';
  }
  if (remainingDay === totalDay) {
    return 'UNPAID';
  }
  return 'PARTIAL';
}

export function getOverdueSeverity(overdueDays: number): OverdueSeverity {
  if (overdueDays <= 0) return 'normal';
  if (overdueDays <= 3) return 'warning';
  return 'critical';
}

export function computeMemberFinancialSummaries(
  members: Member[],
  matches: Match[],
  obligations: Obligation[],
  payments: Payment[],
  settings: Pick<AppSettings, 'overdueCalendarDays'>,
  referenceDateStr: string = todayVN()
): {
  summaries: MemberFinancialSummary[];
  overdueAlerts: OverdueAlert[];
  todayObligatedTotal: number;
} {
  const matchMap = new Map<string, Match>(matches.map((m) => [m.id, m]));
  const obligationsByMember = new Map<string, Obligation[]>();
  const paymentsByMember = new Map<string, Payment[]>();

  for (const ob of obligations) {
    const list = obligationsByMember.get(ob.memberId) ?? [];
    list.push(ob);
    obligationsByMember.set(ob.memberId, list);
  }

  for (const p of payments) {
    const list = paymentsByMember.get(p.memberId) ?? [];
    list.push(p);
    paymentsByMember.set(p.memberId, list);
  }

  let todayObligatedTotal = 0;
  for (const ob of obligations) {
    const obDate = (ob.matchId ? matchMap.get(ob.matchId)?.matchDate : undefined) ?? ob.occurredDate;
    if (obDate === referenceDateStr) {
      todayObligatedTotal += ob.amount;
    }
  }

  const overdueAlerts: OverdueAlert[] = [];

  const summaries: MemberFinancialSummary[] = members.map((member) => {
    const memberObligations = obligationsByMember.get(member.id) ?? [];
    const memberPayments = paymentsByMember.get(member.id) ?? [];

    let matchesPlayed = 0;
    let wins = 0;
    let losses = 0;

    for (const m of matches) {
      const inA = m.teamA[0] === member.id || m.teamA[1] === member.id;
      const inB = m.teamB[0] === member.id || m.teamB[1] === member.id;
      if (inA || inB) {
        matchesPlayed += 1;
        const won = (inA && m.winnerTeam === 'A') || (inB && m.winnerTeam === 'B');
        if (won) wins += 1;
        else losses += 1;
      }
    }

    const totalObligated = memberObligations.reduce((sum, ob) => sum + ob.amount, 0);
    const totalPaid = memberPayments.reduce((sum, p) => sum + p.amount, 0);
    const totalDebt = totalObligated - totalPaid;

    const todayObs = memberObligations.filter((ob) => {
      const obDate = (ob.matchId ? matchMap.get(ob.matchId)?.matchDate : undefined) ?? ob.occurredDate;
      return obDate === referenceDateStr;
    });
    const todayObligated = todayObs.reduce((sum, ob) => sum + ob.amount, 0);
    const todayRemaining = todayObs.reduce((sum, ob) => sum + ob.remainingAmount, 0);
    const todayStatus = computeDailyPaymentStatus(todayObs);

    const sortedUnpaid = sortObligationsFifo(
      memberObligations.filter((ob) => ob.remainingAmount > 0),
      matchMap
    );

    const overdueObs = sortedUnpaid.filter((ob) => {
      const obDate = (ob.matchId ? matchMap.get(ob.matchId)?.matchDate : undefined) ?? ob.occurredDate;
      if (!obDate) return false;
      const elapsedDays = calendarDaysBetween(obDate, referenceDateStr);
      return elapsedDays > settings.overdueCalendarDays;
    });

    const overdueAmount = overdueObs.reduce((sum, ob) => sum + ob.remainingAmount, 0);
    let maxOverdueDays = 0;
    let severity: OverdueSeverity = 'normal';

    if (overdueObs.length > 0 && overdueAmount > 0) {
      const oldestOb = overdueObs[0];
      const oldestMatch = oldestOb.matchId ? matchMap.get(oldestOb.matchId) : undefined;
      const oldestDate = oldestMatch?.matchDate ?? oldestOb.occurredDate ?? referenceDateStr;
      const elapsedDays = calendarDaysBetween(oldestDate, referenceDateStr);
      maxOverdueDays = elapsedDays - settings.overdueCalendarDays;
      severity = getOverdueSeverity(maxOverdueDays);

      if (severity !== 'normal') {
        overdueAlerts.push({
          memberId: member.id,
          memberName: member.name,
          memberAvatar: member.avatar,
          memberActive: member.active,
          overdueAmount,
          oldestObligationId: oldestOb.id,
          oldestMatchDate: oldestDate,
          oldestMatchNumber: oldestMatch?.matchNumber ?? 0,
          overdueDays: maxOverdueDays,
          severity,
        });
      }
    }

    return {
      member,
      matchesPlayed,
      wins,
      losses,
      totalObligated,
      totalPaid,
      totalDebt,
      overdueAmount,
      overdueDays: maxOverdueDays,
      overdueSeverity: severity,
      todayObligated,
      todayRemaining,
      todayStatus,
    };
  });

  overdueAlerts.sort((a, b) => {
    if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
    return b.overdueAmount - a.overdueAmount;
  });

  return {
    summaries,
    overdueAlerts,
    todayObligatedTotal,
  };
}
