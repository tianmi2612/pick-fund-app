import Dexie, { type Table } from 'dexie';
import { buildBackupPayload } from '../domain/backup';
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

class LegacyIndexedDbReader extends Dexie {
  members!: Table<Member, string>;
  matches!: Table<Match, string>;
  obligations!: Table<Obligation, string>;
  payments!: Table<Payment, string>;
  paymentAllocations!: Table<PaymentAllocation, string>;
  expenses!: Table<Expense, string>;
  expenseCategories!: Table<ExpenseCategory, string>;
  settings!: Table<AppSettings, string>;
  auditLogs!: Table<AuditLog, string>;

  constructor() {
    super('PickleballFundDB');
    this.version(1).stores({
      members: 'id, name, active, createdAt',
      matches: 'id, matchDate, matchNumber, [matchDate+matchNumber], createdAt',
      obligations: 'id, matchId, memberId, remainingAmount, createdAt',
      payments: 'id, memberId, paidAt, createdAt',
      paymentAllocations: 'id, paymentId, obligationId',
      expenses: 'id, expenseDate, categoryId, createdAt',
      expenseCategories: 'id, name, active',
      settings: 'id',
      auditLogs: 'id, entityType, entityId, timestamp',
    });
  }
}

export interface LegacyIndexedDbStatus {
  hasDatabase: boolean;
  hasFinancialData: boolean;
  memberCount: number;
  matchCount: number;
  paymentCount: number;
  expenseCount: number;
}

/**
 * Chỉ đọc dữ liệu từ IndexedDB cũ (nếu người dùng từng dùng bản cũ trên trình duyệt này)
 * để xuất JSON hoặc hỗ trợ chuyển đổi lên Supabase PostgreSQL. Không tự động xóa dữ liệu cũ.
 */
export async function inspectLegacyIndexedDb(): Promise<LegacyIndexedDbStatus> {
  if (typeof indexedDB === 'undefined') {
    return {
      hasDatabase: false,
      hasFinancialData: false,
      memberCount: 0,
      matchCount: 0,
      paymentCount: 0,
      expenseCount: 0,
    };
  }

  try {
    const exists = await Dexie.exists('PickleballFundDB');
    if (!exists) {
      return {
        hasDatabase: false,
        hasFinancialData: false,
        memberCount: 0,
        matchCount: 0,
        paymentCount: 0,
        expenseCount: 0,
      };
    }

    const legacyDb = new LegacyIndexedDbReader();
    await legacyDb.open();
    const [memberCount, matchCount, paymentCount, expenseCount] = await Promise.all([
      legacyDb.members.count(),
      legacyDb.matches.count(),
      legacyDb.payments.count(),
      legacyDb.expenses.count(),
    ]);
    legacyDb.close();

    return {
      hasDatabase: true,
      hasFinancialData: matchCount > 0 || paymentCount > 0 || expenseCount > 0,
      memberCount,
      matchCount,
      paymentCount,
      expenseCount,
    };
  } catch {
    return {
      hasDatabase: false,
      hasFinancialData: false,
      memberCount: 0,
      matchCount: 0,
      paymentCount: 0,
      expenseCount: 0,
    };
  }
}

export async function exportLegacyIndexedDbBackup(): Promise<BackupPayload> {
  const exists = await Dexie.exists('PickleballFundDB');
  if (!exists) {
    throw new Error('Không tìm thấy dữ liệu IndexedDB phiên bản cũ trên trình duyệt này.');
  }

  const legacyDb = new LegacyIndexedDbReader();
  await legacyDb.open();
  try {
    const [
      members,
      matches,
      obligations,
      payments,
      paymentAllocations,
      expenses,
      expenseCategories,
      settings,
      auditLogs,
    ] = await Promise.all([
      legacyDb.members.toArray(),
      legacyDb.matches.toArray(),
      legacyDb.obligations.toArray(),
      legacyDb.payments.toArray(),
      legacyDb.paymentAllocations.toArray(),
      legacyDb.expenses.toArray(),
      legacyDb.expenseCategories.toArray(),
      legacyDb.settings.toArray(),
      legacyDb.auditLogs.toArray(),
    ]);

    return buildBackupPayload({
      members,
      matches,
      obligations,
      payments,
      paymentAllocations,
      expenses,
      expenseCategories,
      settings,
      auditLogs,
    });
  } finally {
    legacyDb.close();
  }
}
