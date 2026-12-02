export type WinnerTeam = 'A' | 'B';

export type GroupRole = 'ADMIN' | 'MEMBER';

export type RealtimeSyncStatus = 'connecting' | 'connected' | 'offline' | 'error';

export type DailyPaymentStatus = 'PAID' | 'UNPAID' | 'PARTIAL' | 'NONE';

export type OverdueSeverity = 'normal' | 'warning' | 'critical';

export interface GroupMembershipContext {
  groupId: string;
  groupName: string;
  memberId: string;
  role: GroupRole;
  memberName: string;
  active: boolean;
  publicReadEnabled?: boolean;
}

export interface PublicGroupOption {
  groupId: string;
  groupName: string;
}

export interface MemberAccountLink {
  memberId: string;
  userId: string | null;
  email: string | null;
  role: GroupRole;
}

export interface Member {
  id: string;
  name: string;
  avatar: string;
  active: boolean;
  role?: GroupRole;
  userId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Match {
  id: string;
  matchDate: string; // YYYY-MM-DD in Asia/Ho_Chi_Minh
  matchNumber: number; // >= 1 within matchDate
  teamA: [string, string];
  teamB: [string, string];
  winnerTeam: WinnerTeam;
  createdAt: string;
  updatedAt: string;
}

export type PaymentType = 'MATCH' | 'LATE_FEE' | 'ABSENT_FEE';

export interface Obligation {
  id: string;
  matchId: string | null;
  memberId: string;
  sourceType?: PaymentType;
  occurredDate?: string; // YYYY-MM-DD for non-match penalties
  note?: string;
  amount: number; // Integer VND
  remainingAmount: number; // Integer VND
  createdAt: string;
}

export interface Payment {
  id: string;
  memberId: string;
  amount: number; // Integer VND
  paidAt: string; // ISO datetime string
  note: string;
  paymentType?: PaymentType;
  linkedObligationId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentAllocation {
  id: string;
  paymentId: string;
  obligationId: string;
  allocatedAmount: number; // Integer VND
}

export interface Expense {
  id: string;
  expenseDate: string; // YYYY-MM-DD in Asia/Ho_Chi_Minh
  amount: number; // Integer VND
  categoryId: string;
  description: string;
  paidBy: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseCategory {
  id: string;
  name: string;
  active: boolean;
}

export interface AppSettings {
  id: string; // 'default'
  winnerFeePerPerson: number;
  loserFeePerPerson: number;
  lateFeeAmount: number;
  absentFeeAmount: number;
  overdueCalendarDays: number;
  timezone: string;
  schemaVersion: number;
  theme: 'light' | 'dark';
}

export type AuditAction =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'DEACTIVATE'
  | 'ACTIVATE'
  | 'RESTORE'
  | 'SEED_SAMPLE'
  | 'CLEAR_ALL';

export type AuditEntityType =
  | 'MEMBER'
  | 'MATCH'
  | 'PAYMENT'
  | 'EXPENSE'
  | 'EXPENSE_CATEGORY'
  | 'SETTINGS'
  | 'SYSTEM';

export interface AuditLog {
  id: string;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  oldValue: unknown;
  newValue: unknown;
  timestamp: string;
}

export interface FundSummary {
  totalObligated: number;
  totalCollected: number;
  totalDebt: number;
  totalExpenses: number;
  fundBalance: number;
  todayObligated: number;
  todayCollected: number;
  overdueMemberCount: number;
}

export interface OverdueAlert {
  memberId: string;
  memberName: string;
  memberAvatar: string;
  memberActive: boolean;
  overdueAmount: number;
  oldestObligationId: string;
  oldestMatchDate: string;
  oldestMatchNumber: number;
  overdueDays: number;
  severity: Exclude<OverdueSeverity, 'normal'>;
}

export interface MemberFinancialSummary {
  member: Member;
  matchesPlayed: number;
  wins: number;
  losses: number;
  totalObligated: number;
  totalPaid: number;
  totalDebt: number;
  overdueAmount: number;
  overdueDays: number;
  overdueSeverity: OverdueSeverity;
  todayObligated: number;
  todayRemaining: number;
  todayStatus: DailyPaymentStatus;
}

export interface RecentTransactionItem {
  id: string;
  type: 'INFLOW' | 'OUTFLOW';
  amount: number;
  timestamp: string;
  dateStr: string;
  title: string;
  subtitle: string;
}

export interface BackupPayload {
  app: 'PickleballFund';
  schemaVersion: number;
  exportedAt: string;
  data: {
    members: Member[];
    matches: Match[];
    obligations: Obligation[];
    payments: Payment[];
    paymentAllocations: PaymentAllocation[];
    expenses: Expense[];
    expenseCategories: ExpenseCategory[];
    settings: AppSettings[];
    auditLogs: AuditLog[];
  };
}
