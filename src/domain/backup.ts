import {
  AppSettings,
  AuditLog,
  BackupPayload,
  Expense,
  ExpenseCategory,
  Match,
  Member,
  Obligation,
  Payment,
  PaymentAllocation,
} from '../types/domain';
import { formatVND } from '../utils/currency';
import { isValidDateStr, nowISO } from '../utils/date';
import { validateFundBalanceHistory } from './ledgerEngine';

export const CURRENT_SCHEMA_VERSION = 1;

export interface BackupValidationSummary {
  schemaVersion: number;
  exportedAt: string;
  counts: {
    members: number;
    matches: number;
    obligations: number;
    payments: number;
    paymentAllocations: number;
    expenses: number;
    expenseCategories: number;
    settings: number;
    auditLogs: number;
  };
  totalObligated: number;
  totalCollected: number;
  totalExpenses: number;
  fundBalance: number;
  totalDebt: number;
}

export function buildBackupPayload(data: BackupPayload['data']): BackupPayload {
  return {
    app: 'PickleballFund',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: nowISO(),
    data,
  };
}

function assertArray(val: unknown, name: string): asserts val is unknown[] {
  if (!Array.isArray(val)) {
    throw new Error(`File sao lưu không hợp lệ: thiếu danh sách "${name}".`);
  }
}

export function validateBackupPayload(raw: unknown): {
  payload: BackupPayload;
  summary: BackupValidationSummary;
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('File JSON không đúng cấu trúc đối tượng.');
  }

  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'PickleballFund') {
    throw new Error('File này không phải bản sao lưu của ứng dụng Pickleball Fund.');
  }

  if (
    typeof obj.schemaVersion !== 'number' ||
    !Number.isInteger(obj.schemaVersion) ||
    obj.schemaVersion < 1 ||
    obj.schemaVersion > CURRENT_SCHEMA_VERSION
  ) {
    throw new Error(
      `Phiên bản dữ liệu (${String(obj.schemaVersion)}) không tương thích với phiên bản hiện tại (v${CURRENT_SCHEMA_VERSION}).`
    );
  }

  if (!obj.data || typeof obj.data !== 'object') {
    throw new Error('Thiếu khối dữ liệu "data" trong file sao lưu.');
  }

  const d = obj.data as Record<string, unknown>;
  assertArray(d.members, 'members');
  assertArray(d.matches, 'matches');
  assertArray(d.obligations, 'obligations');
  assertArray(d.payments, 'payments');
  assertArray(d.paymentAllocations, 'paymentAllocations');
  assertArray(d.expenses, 'expenses');
  assertArray(d.expenseCategories, 'expenseCategories');
  assertArray(d.settings, 'settings');
  assertArray(d.auditLogs, 'auditLogs');

  const members = d.members as Member[];
  const matches = d.matches as Match[];
  const obligations = d.obligations as Obligation[];
  const payments = d.payments as Payment[];
  const paymentAllocations = d.paymentAllocations as PaymentAllocation[];
  const expenses = d.expenses as Expense[];
  const expenseCategories = d.expenseCategories as ExpenseCategory[];
  const settings = d.settings as AppSettings[];
  const auditLogs = d.auditLogs as AuditLog[];

  const memberIds = new Set<string>();
  for (const m of members) {
    if (!m?.id || !m?.name || typeof m.active !== 'boolean') {
      throw new Error('Dữ liệu thành viên trong file sao lưu bị lỗi.');
    }
    if (memberIds.has(m.id)) {
      throw new Error(`Trùng ID thành viên: ${m.id}`);
    }
    memberIds.add(m.id);
  }

  const matchIds = new Set<string>();
  for (const match of matches) {
    if (
      !match?.id ||
      !isValidDateStr(match.matchDate) ||
      !Array.isArray(match.teamA) ||
      match.teamA.length !== 2 ||
      !Array.isArray(match.teamB) ||
      match.teamB.length !== 2 ||
      (match.winnerTeam !== 'A' && match.winnerTeam !== 'B')
    ) {
      throw new Error('Dữ liệu trận đấu trong file sao lưu bị lỗi.');
    }
    const allPlayers = [...match.teamA, ...match.teamB];
    if (new Set(allPlayers).size !== 4) {
      throw new Error(`Trận đấu ${match.id} có thành viên bị trùng.`);
    }
    for (const pid of allPlayers) {
      if (!memberIds.has(pid)) {
        throw new Error(`Trận đấu ${match.id} tham chiếu thành viên không tồn tại (${pid}).`);
      }
    }
    matchIds.add(match.id);
  }

  const obligationMap = new Map<string, Obligation>();
  for (const ob of obligations) {
    const isMatchOb = (ob?.sourceType ?? 'MATCH') === 'MATCH';
    const hasValidTarget = isMatchOb ? Boolean(ob?.matchId && matchIds.has(ob.matchId)) : ob?.matchId == null;
    if (
      !ob?.id ||
      !hasValidTarget ||
      !memberIds.has(ob.memberId) ||
      !Number.isSafeInteger(ob.amount) ||
      ob.amount < 0 ||
      !Number.isSafeInteger(ob.remainingAmount) ||
      ob.remainingAmount < 0 ||
      ob.remainingAmount > ob.amount
    ) {
      throw new Error('Dữ liệu khoản phải thu (Obligations) không nhất quán.');
    }
    obligationMap.set(ob.id, ob);
  }

  const paymentMap = new Map<string, Payment>();
  for (const p of payments) {
    if (
      !p?.id ||
      !memberIds.has(p.memberId) ||
      !Number.isSafeInteger(p.amount) ||
      p.amount <= 0
    ) {
      throw new Error('Dữ liệu giao dịch thu tiền không hợp lệ.');
    }
    paymentMap.set(p.id, p);
  }

  const allocatedByPayment = new Map<string, number>();
  const allocatedByObligation = new Map<string, number>();

  for (const alloc of paymentAllocations) {
    if (
      !alloc?.id ||
      !paymentMap.has(alloc.paymentId) ||
      !obligationMap.has(alloc.obligationId) ||
      !Number.isSafeInteger(alloc.allocatedAmount) ||
      alloc.allocatedAmount <= 0
    ) {
      throw new Error('Dữ liệu phân bổ thanh toán không nhất quán.');
    }
    allocatedByPayment.set(
      alloc.paymentId,
      (allocatedByPayment.get(alloc.paymentId) ?? 0) + alloc.allocatedAmount
    );
    allocatedByObligation.set(
      alloc.obligationId,
      (allocatedByObligation.get(alloc.obligationId) ?? 0) + alloc.allocatedAmount
    );
  }

  for (const p of payments) {
    const sumAlloc = allocatedByPayment.get(p.id) ?? 0;
    if (sumAlloc !== p.amount) {
      throw new Error(
        `Giao dịch thu ${p.id} có tổng phân bổ (${formatVND(sumAlloc)}) không khớp số tiền thu (${formatVND(p.amount)}).`
      );
    }
  }

  for (const ob of obligations) {
    const sumAlloc = allocatedByObligation.get(ob.id) ?? 0;
    if (sumAlloc > ob.amount || ob.amount - sumAlloc !== ob.remainingAmount) {
      throw new Error(`Khoản phải thu ${ob.id} có số dư còn lại không khớp phân bổ.`);
    }
  }

  const categoryIds = new Set(expenseCategories.map((c) => c.id));
  for (const exp of expenses) {
    if (
      !exp?.id ||
      !isValidDateStr(exp.expenseDate) ||
      !Number.isSafeInteger(exp.amount) ||
      exp.amount <= 0 ||
      !exp.description?.trim() ||
      !categoryIds.has(exp.categoryId)
    ) {
      throw new Error('Dữ liệu khoản chi quỹ trong file sao lưu không hợp lệ.');
    }
  }

  // Validate chronological fund balance invariant
  validateFundBalanceHistory(payments, expenses);

  const totalObligated = obligations.reduce((s, o) => s + o.amount, 0);
  const totalCollected = payments.reduce((s, p) => s + p.amount, 0);
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);

  if (totalCollected > totalObligated) {
    throw new Error('Dữ liệu không hợp lệ: Tổng đã thu vượt tổng phát sinh.');
  }

  const payload: BackupPayload = {
    app: 'PickleballFund',
    schemaVersion: obj.schemaVersion,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : nowISO(),
    data: {
      members,
      matches,
      obligations,
      payments,
      paymentAllocations,
      expenses,
      expenseCategories,
      settings,
      auditLogs,
    },
  };

  return {
    payload,
    summary: {
      schemaVersion: payload.schemaVersion,
      exportedAt: payload.exportedAt,
      counts: {
        members: members.length,
        matches: matches.length,
        obligations: obligations.length,
        payments: payments.length,
        paymentAllocations: paymentAllocations.length,
        expenses: expenses.length,
        expenseCategories: expenseCategories.length,
        settings: settings.length,
        auditLogs: auditLogs.length,
      },
      totalObligated,
      totalCollected,
      totalExpenses,
      fundBalance: totalCollected - totalExpenses,
      totalDebt: totalObligated - totalCollected,
    },
  };
}
