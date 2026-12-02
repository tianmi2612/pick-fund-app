import assert from 'node:assert/strict';
import { buildBackupPayload, validateBackupPayload } from '../src/domain/backup';
import { recomputeMemberFifo } from '../src/domain/fifoEngine';
import { calculateFundSummary, validateFundBalanceHistory } from '../src/domain/ledgerEngine';
import { buildMatchObligations, validateMatchInput } from '../src/domain/matchPricing';
import { computeMemberFinancialSummaries } from '../src/domain/overdueEngine';
import { computePeriodCashflowReport } from '../src/domain/reportEngine';
import {
  AppSettings,
  Expense,
  ExpenseCategory,
  Match,
  Member,
  Obligation,
  Payment,
  PaymentAllocation,
} from '../src/types/domain';

const SETTINGS: AppSettings = {
  id: 'default',
  winnerFeePerPerson: 5000,
  loserFeePerPerson: 10000,
  lateFeeAmount: 20000,
  absentFeeAmount: 50000,
  overdueCalendarDays: 2,
  timezone: 'Asia/Ho_Chi_Minh',
  schemaVersion: 1,
  theme: 'light',
};

const CATEGORIES: ExpenseCategory[] = [
  { id: 'cat-san', name: 'Thuê sân', active: true },
  { id: 'cat-bong', name: 'Mua bóng', active: true },
];

const MEMBERS: Member[] = ['A', 'B', 'C', 'D'].map((name) => ({
  id: `m-${name}`,
  name,
  avatar: '',
  active: true,
  createdAt: '2026-11-10T00:00:00.000Z',
  updatedAt: '2026-11-10T00:00:00.000Z',
}));

function makeMatch(
  id: string,
  matchDate: string,
  matchNumber: number,
  teamA: [string, string],
  teamB: [string, string],
  winnerTeam: 'A' | 'B'
): Match {
  return {
    id,
    matchDate,
    matchNumber,
    teamA,
    teamB,
    winnerTeam,
    createdAt: `${matchDate}T10:00:00+07:00`,
    updatedAt: `${matchDate}T10:00:00+07:00`,
  };
}

// Test 1 & 3 & 4: Match pricing, partner swap, duplicate prevention
{
  assert.throws(() => {
    validateMatchInput({
      matchDate: '2026-11-10',
      matchNumber: 1,
      teamA: ['m-A', 'm-A'],
      teamB: ['m-C', 'm-D'],
      winnerTeam: 'A',
    });
  }, /khác nhau/);

  const m1 = makeMatch('match-1', '2026-11-10', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'A');
  const obs1 = buildMatchObligations(m1, SETTINGS);
  assert.equal(obs1.reduce((s, o) => s + o.amount, 0), 30000);
  assert.equal(obs1.find((o) => o.memberId === 'm-A')?.amount, 5000);
  assert.equal(obs1.find((o) => o.memberId === 'm-C')?.amount, 10000);

  // Match 2: swap partners (A+C win vs B+D lose)
  const m2 = makeMatch('match-2', '2026-11-10', 2, ['m-A', 'm-C'], ['m-B', 'm-D'], 'A');
  const obs2 = buildMatchObligations(m2, SETTINGS);
  const m3 = makeMatch('match-3', '2026-11-11', 1, ['m-A', 'm-D'], ['m-B', 'm-C'], 'B');
  const obs3 = buildMatchObligations(m3, SETTINGS);

  const allObs = [...obs1, ...obs2, ...obs3];
  assert.equal(allObs.reduce((s, o) => s + o.amount, 0), 90000); // 3 matches = 90.000đ

  // A: 5k + 5k + 10k = 20k; B: 5k + 10k + 5k = 20k; C: 10k + 5k + 5k = 20k; D: 10k + 10k + 10k = 30k
  const sumFor = (id: string) => allObs.filter((o) => o.memberId === id).reduce((s, o) => s + o.amount, 0);
  assert.equal(sumFor('m-A'), 20000);
  assert.equal(sumFor('m-B'), 20000);
  assert.equal(sumFor('m-C'), 20000);
  assert.equal(sumFor('m-D'), 30000);
}

// Test 5, 6, 9, 10, 11: FIFO allocation, partial payment, match edit/delete protection, payment edit/cancel
{
  const m10 = makeMatch('m-10', '2026-11-10', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'B'); // A owes 10k -> wait make A owe 15k via 2 matches on 10/11
  const m10b = makeMatch('m-10b', '2026-11-10', 2, ['m-A', 'm-B'], ['m-C', 'm-D'], 'A'); // A owes 5k -> total 10/11 = 15k
  const m11a = makeMatch('m-11a', '2026-11-11', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'B'); // A owes 10k
  const m11b = makeMatch('m-11b', '2026-11-11', 2, ['m-A', 'm-B'], ['m-C', 'm-D'], 'B'); // A owes 10k -> total 11/11 = 20k
  const m12 = makeMatch('m-12', '2026-11-12', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'B'); // A owes 10k

  const matches = [m10, m10b, m11a, m11b, m12];
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const allObs = matches.flatMap((m) => buildMatchObligations(m, SETTINGS));
  const aObs = allObs.filter((o) => o.memberId === 'm-A');
  assert.equal(aObs.reduce((s, o) => s + o.amount, 0), 45000);

  // A pays 25.000đ lumped
  const p1: Payment = {
    id: 'pay-1',
    memberId: 'm-A',
    amount: 25000,
    paidAt: '2026-11-12T18:00:00+07:00',
    note: 'Nộp gộp',
    createdAt: '2026-11-12T18:00:00+07:00',
    updatedAt: '2026-11-12T18:00:00+07:00',
  };

  const fifo = recomputeMemberFifo(aObs, [p1], matchMap, 'A');
  const remByMatch = new Map(fifo.updatedObligations.map((o) => [o.matchId, o.remainingAmount]));
  assert.equal(remByMatch.get('m-10'), 0);
  assert.equal(remByMatch.get('m-10b'), 0);
  assert.equal(remByMatch.get('m-11a'), 0); // 15k + 10k = 25k paid!
  assert.equal(remByMatch.get('m-11b'), 10000);
  assert.equal(remByMatch.get('m-12'), 10000);
  assert.equal(
    fifo.allocations.reduce((s, a) => s + a.allocatedAmount, 0),
    25000
  );

  // Payment cannot exceed total debt
  const pExcess: Payment = { ...p1, id: 'pay-2', amount: 25000 };
  assert.throws(() => {
    recomputeMemberFifo(aObs, [p1, pExcess], matchMap, 'A');
  }, /vượt quá|lớn hơn/);

  // Deleting matches so total obligated < total paid (25k) must throw!
  const reducedObs = aObs.filter((o) => o.matchId === 'm-10' || o.matchId === 'm-10b'); // total 15k < 25k
  assert.throws(() => {
    recomputeMemberFifo(reducedObs, [p1], matchMap, 'A');
  }, /Thao tác bị chặn/);
}

// Test 7 & 8: Overdue rules (D=10/11 -> D..D+2 normal, D+3 = 13/11 orange, D+6 = 16/11 red; cleared when paid)
{
  const m10 = makeMatch('m-10', '2026-11-10', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'A');
  const obs = buildMatchObligations(m10, SETTINGS);

  const checkDate = (d: string) =>
    computeMemberFinancialSummaries(MEMBERS, [m10], obs, [], SETTINGS, d);

  assert.equal(checkDate('2026-11-10').overdueAlerts.length, 0);
  assert.equal(checkDate('2026-11-11').overdueAlerts.length, 0);
  assert.equal(checkDate('2026-11-12').overdueAlerts.length, 0);

  const nov13 = checkDate('2026-11-13');
  assert.equal(nov13.overdueAlerts.length, 4);
  assert.equal(nov13.overdueAlerts[0].overdueDays, 1);
  assert.equal(nov13.overdueAlerts[0].severity, 'warning'); // Orange 1-3 days

  const nov16 = checkDate('2026-11-16');
  assert.equal(nov16.overdueAlerts[0].overdueDays, 4);
  assert.equal(nov16.overdueAlerts[0].severity, 'critical'); // Red >= 4 days

  // Pay off m-A completely -> alert for m-A disappears!
  const payA: Payment = {
    id: 'pay-a',
    memberId: 'm-A',
    amount: 5000,
    paidAt: '2026-11-16T09:00:00+07:00',
    note: '',
    createdAt: '2026-11-16T09:00:00+07:00',
    updatedAt: '2026-11-16T09:00:00+07:00',
  };
  const matchMap = new Map([[m10.id, m10]]);
  const aObs = obs.filter((o) => o.memberId === 'm-A');
  const fifoA = recomputeMemberFifo(aObs, [payA], matchMap, 'A');
  const updatedAllObs = obs.map(
    (o) => fifoA.updatedObligations.find((u) => u.id === o.id) ?? o
  );
  const afterPay = computeMemberFinancialSummaries(
    MEMBERS,
    [m10],
    updatedAllObs,
    [payA],
    SETTINGS,
    '2026-11-16'
  );
  assert.equal(afterPay.overdueAlerts.some((a) => a.memberId === 'm-A'), false);
  assert.equal(afterPay.overdueAlerts.length, 3);
}

// Test 12, 13, 14, 15, 16, 17, 18, 19: Fund balance, expenses, historical negative guard, cashflow report, backup validation
{
  const matches = [
    makeMatch('m1', '2026-11-01', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'A'), // 30k
    makeMatch('m2', '2026-11-01', 2, ['m-A', 'm-B'], ['m-C', 'm-D'], 'A'), // 30k
    makeMatch('m3', '2026-11-05', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'A'), // 30k
    makeMatch('m4', '2026-11-05', 2, ['m-A', 'm-B'], ['m-C', 'm-D'], 'A'), // 30k -> total obligated 120k
  ];
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  let obs: Obligation[] = matches.flatMap((m) => buildMatchObligations(m, SETTINGS));

  // Collect 100.000đ (A:20k, B:20k, C:40k, D:20k -> 20k unpaid debt remains on D)
  const payments: Payment[] = [
    { id: 'p1', memberId: 'm-A', amount: 20000, paidAt: '2026-11-05T18:00:00+07:00', note: '', createdAt: '2026-11-05T18:00:00+07:00', updatedAt: '2026-11-05T18:00:00+07:00' },
    { id: 'p2', memberId: 'm-B', amount: 20000, paidAt: '2026-11-05T18:05:00+07:00', note: '', createdAt: '2026-11-05T18:05:00+07:00', updatedAt: '2026-11-05T18:05:00+07:00' },
    { id: 'p3', memberId: 'm-C', amount: 40000, paidAt: '2026-11-06T10:00:00+07:00', note: '', createdAt: '2026-11-06T10:00:00+07:00', updatedAt: '2026-11-06T10:00:00+07:00' },
    { id: 'p4', memberId: 'm-D', amount: 20000, paidAt: '2026-11-06T11:00:00+07:00', note: '', createdAt: '2026-11-06T11:00:00+07:00', updatedAt: '2026-11-06T11:00:00+07:00' },
  ];

  const allocs: PaymentAllocation[] = [];
  for (const m of MEMBERS) {
    const mObs = obs.filter((o) => o.memberId === m.id);
    const mPay = payments.filter((p) => p.memberId === m.id);
    const res = recomputeMemberFifo(mObs, mPay, matchMap, m.name);
    obs = obs.map((o) => res.updatedObligations.find((u) => u.id === o.id) ?? o);
    allocs.push(...res.allocations);
  }

  // Test 12: Collect 100k, spend 30k -> 70k
  const exp1: Expense = {
    id: 'e1',
    expenseDate: '2026-11-06',
    amount: 30000,
    categoryId: 'cat-san',
    description: 'Thuê sân',
    paidBy: 'A',
    note: '',
    createdAt: '2026-11-06T12:00:00+07:00',
    updatedAt: '2026-11-06T12:00:00+07:00',
  };
  validateFundBalanceHistory(payments, [exp1]);
  assert.equal(calculateFundSummary(obs, payments, [exp1], 0).fundBalance, 70000);
  assert.equal(calculateFundSummary(obs, payments, [exp1], 0).totalDebt, 20000);

  // Test 13: Spend another 20k -> 50k
  const exp2: Expense = {
    id: 'e2',
    expenseDate: '2026-11-07',
    amount: 20000,
    categoryId: 'cat-bong',
    description: 'Mua bóng',
    paidBy: 'B',
    note: '',
    createdAt: '2026-11-07T12:00:00+07:00',
    updatedAt: '2026-11-07T12:00:00+07:00',
  };
  validateFundBalanceHistory(payments, [exp1, exp2]);
  assert.equal(calculateFundSummary(obs, payments, [exp1, exp2], 0).fundBalance, 50000);

  // Test 14: Edit 20k to 10k -> 60k
  const exp2Edited = { ...exp2, amount: 10000 };
  validateFundBalanceHistory(payments, [exp1, exp2Edited]);
  assert.equal(calculateFundSummary(obs, payments, [exp1, exp2Edited], 0).fundBalance, 60000);

  // Test 15: Delete 30k expense -> 90k (with exp2Edited = 10k)
  assert.equal(calculateFundSummary(obs, payments, [exp2Edited], 0).fundBalance, 90000);

  // Test 16 & 17: Cannot spend exceeding fund balance (even though totalObligated is 120k, collected is 100k!)
  const expOver: Expense = { ...exp2, id: 'e-over', expenseDate: '2026-11-08', amount: 80000 };
  assert.throws(() => {
    validateFundBalanceHistory(payments, [exp1, expOver]); // 30k + 80k = 110k > 100k collected!
  }, /bị âm|vượt quá/);

  // Cannot backdate expense before inflows existed (e.g. 2026-11-02 when inflows only started 2026-11-05)
  const expBackdated: Expense = { ...exp1, expenseDate: '2026-11-02' };
  assert.throws(() => {
    validateFundBalanceHistory(payments, [expBackdated]);
  }, /02\/11\/2026/);

  // Test 18: Cashflow period report accuracy
  const report = computePeriodCashflowReport(
    '2026-11-06',
    '2026-11-10',
    payments,
    [exp1, exp2],
    obs,
    allocs,
    matches
  );
  // Before 06/11: payments p1+p2 = 40.000đ, expenses = 0 -> opening = 40.000đ
  // During 06/11..10/11: payments p3+p4 = 60.000đ, expenses = 50.000đ -> closing = 40k + 60k - 50k = 50.000đ
  assert.equal(report.openingBalance, 40000);
  assert.equal(report.periodInflow, 60000);
  assert.equal(report.periodOutflow, 50000);
  assert.equal(report.closingBalance, 50000);
  assert.equal(report.closingDebt, 20000);

  // Test 20: Backup payload validation & tamper detection
  const backup = buildBackupPayload({
    members: MEMBERS,
    matches,
    obligations: obs,
    payments,
    paymentAllocations: allocs,
    expenses: [exp1, exp2],
    expenseCategories: CATEGORIES,
    settings: [SETTINGS],
    auditLogs: [],
  });
  const validated = validateBackupPayload(JSON.parse(JSON.stringify(backup)));
  assert.equal(validated.summary.fundBalance, 50000);
  assert.equal(validated.summary.totalDebt, 20000);

  // Tampered backup must be rejected
  const tampered = JSON.parse(JSON.stringify(backup));
  tampered.data.payments[0].amount = 999999;
  assert.throws(() => validateBackupPayload(tampered));
}

// Test 21: Custom winner/loser fees in group settings
{
  const customSettings: AppSettings = {
    ...SETTINGS,
    winnerFeePerPerson: 15000,
    loserFeePerPerson: 25000,
  };
  const match = makeMatch('match-custom-1', '2026-11-15', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'B');
  const obs = buildMatchObligations(match, customSettings);
  assert.equal(obs.reduce((s, o) => s + o.amount, 0), 80000); // 15k*2 + 25k*2
  assert.equal(obs.find((o) => o.memberId === 'm-C')?.amount, 15000);
  assert.equal(obs.find((o) => o.memberId === 'm-A')?.amount, 25000);

  // Zero winner fee (winner pays nothing, loser pays 20k)
  const winnerFreeSettings: AppSettings = {
    ...SETTINGS,
    winnerFeePerPerson: 0,
    loserFeePerPerson: 20000,
  };
  const obsFree = buildMatchObligations(match, winnerFreeSettings);
  assert.equal(obsFree.find((o) => o.memberId === 'm-C')?.amount, 0);
  assert.equal(obsFree.find((o) => o.memberId === 'm-A')?.amount, 20000);
}

// Test 22: Late fee & absence fee isolation from match FIFO debt, cashflow, and backup
{
  const match = makeMatch('match-pen-1', '2026-11-10', 1, ['m-A', 'm-B'], ['m-C', 'm-D'], 'A');
  const matchObs = buildMatchObligations(match, SETTINGS);

  // Member A has 5.000đ match debt (unpaid), AND pays a 20.000đ LATE_FEE + 50.000đ ABSENT_FEE
  const lateOb: Obligation = {
    id: 'ob-late-1',
    matchId: null,
    memberId: 'm-A',
    sourceType: 'LATE_FEE',
    occurredDate: '2026-11-12',
    note: 'Đi trễ',
    amount: 20000,
    remainingAmount: 20000,
    createdAt: '2026-11-12T18:00:00+07:00',
  };
  const absentOb: Obligation = {
    id: 'ob-absent-1',
    matchId: null,
    memberId: 'm-A',
    sourceType: 'ABSENT_FEE',
    occurredDate: '2026-11-14',
    note: 'Bỏ buổi',
    amount: 50000,
    remainingAmount: 50000,
    createdAt: '2026-11-14T18:00:00+07:00',
  };
  const latePay: Payment = {
    id: 'pay-late-1',
    memberId: 'm-A',
    amount: 20000,
    paidAt: '2026-11-12T18:00:00+07:00',
    note: 'Đi trễ',
    paymentType: 'LATE_FEE',
    linkedObligationId: lateOb.id,
    createdAt: '2026-11-12T18:00:00+07:00',
    updatedAt: '2026-11-12T18:00:00+07:00',
  };
  const absentPay: Payment = {
    id: 'pay-absent-1',
    memberId: 'm-A',
    amount: 50000,
    paidAt: '2026-11-14T18:00:00+07:00',
    note: 'Bỏ buổi',
    paymentType: 'ABSENT_FEE',
    linkedObligationId: absentOb.id,
    createdAt: '2026-11-14T18:00:00+07:00',
    updatedAt: '2026-11-14T18:00:00+07:00',
  };

  const aObs = [...matchObs.filter((o) => o.memberId === 'm-A'), lateOb, absentOb];
  const fifoA = recomputeMemberFifo(aObs, [latePay, absentPay], new Map([[match.id, match]]), 'A');

  // Penalty payments must NOT pay off m-A's 5.000đ match debt!
  const updatedMatchObA = fifoA.updatedObligations.find((o) => o.matchId === match.id);
  const updatedLateObA = fifoA.updatedObligations.find((o) => o.id === lateOb.id);
  const updatedAbsentObA = fifoA.updatedObligations.find((o) => o.id === absentOb.id);
  assert.equal(updatedMatchObA?.remainingAmount, 5000);
  assert.equal(updatedLateObA?.remainingAmount, 0);
  assert.equal(updatedAbsentObA?.remainingAmount, 0);

  const allObs = [
    ...matchObs.filter((o) => o.memberId !== 'm-A'),
    ...fifoA.updatedObligations,
  ];
  const summary = calculateFundSummary(allObs, [latePay, absentPay], [], 0);
  assert.equal(summary.totalCollected, 70000);
  assert.equal(summary.fundBalance, 70000);
  assert.equal(summary.totalObligated, 100000); // 30k match + 20k late + 50k absent
  assert.equal(summary.totalDebt, 30000);

  // Overdue summary must handle nullable matchId obligations cleanly
  const memberResult = computeMemberFinancialSummaries(
    MEMBERS,
    [match],
    allObs,
    [latePay, absentPay],
    SETTINGS,
    '2026-11-15'
  );
  const summaryA = memberResult.summaries.find((s) => s.member.id === 'm-A');
  assert.equal(summaryA?.totalDebt, 5000);
  assert.equal(summaryA?.overdueAmount, 5000);

  // Period cashflow report and backup validation must work with penalty obligations
  const report = computePeriodCashflowReport(
    '2026-11-12',
    '2026-11-15',
    [latePay, absentPay],
    [],
    allObs,
    fifoA.allocations,
    [match]
  );
  assert.equal(report.periodInflow, 70000);
  assert.equal(report.closingBalance, 70000);
  assert.equal(report.closingDebt, 30000);

  const backup = buildBackupPayload({
    members: MEMBERS,
    matches: [match],
    obligations: allObs,
    payments: [latePay, absentPay],
    paymentAllocations: fifoA.allocations,
    expenses: [],
    expenseCategories: CATEGORIES,
    settings: [SETTINGS],
    auditLogs: [],
  });
  const validated = validateBackupPayload(backup);
  assert.equal(validated.summary.fundBalance, 70000);
  assert.equal(validated.summary.totalDebt, 30000);
}

console.log('ALL PICKLEBALL FUND DOMAIN TESTS PASSED');
