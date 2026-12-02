import { MatchInput, validateMatchInput } from '../domain/matchPricing';
import { requireSupabase } from '../lib/supabase';
import {
  AppSettings,
  AuditAction,
  AuditEntityType,
  AuditLog,
  BackupPayload,
  Expense,
  ExpenseCategory,
  FundSummary,
  GroupMembershipContext,
  GroupRole,
  Match,
  Member,
  MemberAccountLink,
  Obligation,
  Payment,
  PaymentAllocation,
  PaymentType,
  PublicGroupOption,
} from '../types/domain';
import { assertNonNegativeIntVND, assertPositiveIntVND } from '../utils/currency';
import { isValidDateStr } from '../utils/date';
import { generateId } from '../utils/id';

function translateRpcError(err: { message?: string; code?: string } | null): Error {
  if (!err) return new Error('Đã xảy ra lỗi không xác định từ máy chủ.');
  const msg = err.message || 'Lỗi thao tác dữ liệu.';
  if (msg.includes('JWT') || msg.includes('not authenticated')) {
    return new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  return new Error(msg);
}

function ensureOnline(): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Không có kết nối mạng. Vui lòng kiểm tra Internet trước khi lưu dữ liệu lên máy chủ.');
  }
}

// ==================== AUTH & CONTEXT ====================

export async function signInWithEmail(email: string, password: string) {
  const sb = requireSupabase();
  const { data, error } = await sb.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    if (error.message.includes('Invalid login credentials')) {
      throw new Error('Email hoặc mật khẩu không đúng.');
    }
    throw new Error(error.message);
  }
  return data;
}

export async function signUpWithEmail(email: string, password: string, fullName: string) {
  const sb = requireSupabase();
  const { data, error } = await sb.auth.signUp({
    email: email.trim(),
    password,
    options: {
      data: {
        full_name: fullName.trim(),
      },
    },
  });
  if (error) {
    throw new Error(error.message);
  }
  return data;
}

export async function signOutAccount(): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.auth.signOut();
  if (error) throw new Error(error.message);
}

export async function fetchMyGroupMemberships(): Promise<GroupMembershipContext[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('rpc_get_my_group_memberships');
  if (error) throw translateRpcError(error);

  return (data ?? []).map((row: Record<string, unknown>) => ({
    groupId: String(row.group_id),
    groupName: String(row.group_name),
    memberId: String(row.member_id),
    role: (row.role === 'ADMIN' ? 'ADMIN' : 'MEMBER') as GroupRole,
    memberName: String(row.member_name),
    active: Boolean(row.active),
  }));
}

export async function fetchPublicGroups(): Promise<PublicGroupOption[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('rpc_list_public_groups');
  if (error) throw translateRpcError(error);

  return (data ?? []).map((row: Record<string, unknown>) => ({
    groupId: String(row.group_id),
    groupName: String(row.group_name),
  }));
}

// ==================== DATA FETCHING (AUTHORITATIVE POSTGRESQL) ====================

export interface GroupRawSnapshot {
  members: Member[];
  matches: Match[];
  obligations: Obligation[];
  payments: Payment[];
  paymentAllocations: PaymentAllocation[];
  expenses: Expense[];
  expenseCategories: ExpenseCategory[];
  settings: AppSettings;
  auditLogs: AuditLog[];
  serverOverview: FundSummary & { todayStr: string };
  memberLinks: MemberAccountLink[];
  publicReadEnabled: boolean;
}

export async function fetchGroupSnapshot(
  groupId: string,
  isAdmin: boolean,
  localTheme: 'light' | 'dark'
): Promise<GroupRawSnapshot> {
  const sb = requireSupabase();

  const [
    groupRes,
    membersRes,
    matchesRes,
    obligationsRes,
    paymentsRes,
    allocationsRes,
    expensesRes,
    categoriesRes,
    settingsRes,
    overviewRes,
    auditRes,
    linksRes,
  ] = await Promise.all([
    sb.from('groups').select('public_read_enabled').eq('id', groupId).maybeSingle(),
    sb
      .from('group_members')
      .select('id, name, avatar, active, role, user_id, created_at, updated_at')
      .eq('group_id', groupId)
      .order('created_at', { ascending: true }),
    sb
      .from('matches')
      .select('id, match_date, match_number, team_a_player1, team_a_player2, team_b_player1, team_b_player2, winner_team, created_at, updated_at')
      .eq('group_id', groupId)
      .order('match_date', { ascending: false })
      .order('match_number', { ascending: false }),
    sb
      .from('obligations')
      .select('id, match_id, member_id, source_type, occurred_date, note, amount, remaining_amount, created_at')
      .eq('group_id', groupId),
    sb
      .from('payments')
      .select('id, member_id, amount, paid_at, note, payment_type, linked_obligation_id, created_at, updated_at')
      .eq('group_id', groupId)
      .order('paid_at', { ascending: false }),
    sb
      .from('payment_allocations')
      .select('id, payment_id, obligation_id, allocated_amount')
      .eq('group_id', groupId),
    sb
      .from('expenses')
      .select('id, expense_date, amount, category_id, description, paid_by, note, created_at, updated_at')
      .eq('group_id', groupId)
      .order('expense_date', { ascending: false }),
    sb
      .from('expense_categories')
      .select('id, name, active')
      .eq('group_id', groupId)
      .order('created_at', { ascending: true }),
    sb
      .from('group_settings')
      .select('group_id, winner_fee_per_person, loser_fee_per_person, late_fee_amount, absent_fee_amount, overdue_calendar_days, timezone, schema_version')
      .eq('group_id', groupId)
      .maybeSingle(),
    sb.rpc('rpc_get_fund_overview', { p_group_id: groupId }),
    isAdmin
      ? sb
          .from('audit_logs')
          .select('id, action, entity_type, entity_id, old_value, new_value, created_at')
          .eq('group_id', groupId)
          .order('created_at', { ascending: false })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
    isAdmin
      ? sb.rpc('rpc_admin_list_member_links', { p_group_id: groupId })
      : Promise.resolve({ data: [], error: null }),
  ]);

  const firstError =
    membersRes.error ||
    matchesRes.error ||
    obligationsRes.error ||
    paymentsRes.error ||
    allocationsRes.error ||
    expensesRes.error ||
    categoriesRes.error ||
    settingsRes.error ||
    overviewRes.error ||
    auditRes.error ||
    linksRes.error;

  if (firstError) {
    throw translateRpcError(firstError);
  }

  const members: Member[] = (membersRes.data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    avatar: r.avatar ?? '',
    active: Boolean(r.active),
    role: (r.role === 'ADMIN' ? 'ADMIN' : 'MEMBER') as GroupRole,
    userId: r.user_id ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  const matches: Match[] = (matchesRes.data ?? []).map((r) => ({
    id: r.id,
    matchDate: r.match_date,
    matchNumber: Number(r.match_number),
    teamA: [r.team_a_player1, r.team_a_player2] as [string, string],
    teamB: [r.team_b_player1, r.team_b_player2] as [string, string],
    winnerTeam: r.winner_team as 'A' | 'B',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  const obligations: Obligation[] = (obligationsRes.data ?? []).map((r) => ({
    id: r.id,
    matchId: r.match_id ?? null,
    memberId: r.member_id,
    sourceType: (r.source_type ?? 'MATCH') as PaymentType,
    occurredDate: r.occurred_date ?? undefined,
    note: r.note ?? '',
    amount: Number(r.amount),
    remainingAmount: Number(r.remaining_amount),
    createdAt: r.created_at,
  }));

  const payments: Payment[] = (paymentsRes.data ?? []).map((r) => ({
    id: r.id,
    memberId: r.member_id,
    amount: Number(r.amount),
    paidAt: r.paid_at,
    note: r.note ?? '',
    paymentType: (r.payment_type ?? 'MATCH') as PaymentType,
    linkedObligationId: r.linked_obligation_id ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  const paymentAllocations: PaymentAllocation[] = (allocationsRes.data ?? []).map((r) => ({
    id: r.id,
    paymentId: r.payment_id,
    obligationId: r.obligation_id,
    allocatedAmount: Number(r.allocated_amount),
  }));

  const expenses: Expense[] = (expensesRes.data ?? []).map((r) => ({
    id: r.id,
    expenseDate: r.expense_date,
    amount: Number(r.amount),
    categoryId: r.category_id,
    description: r.description,
    paidBy: r.paid_by ?? '',
    note: r.note ?? '',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));

  const expenseCategories: ExpenseCategory[] = (categoriesRes.data ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    active: Boolean(r.active),
  }));

  const sRow = settingsRes.data;
  const settings: AppSettings = {
    id: groupId,
    winnerFeePerPerson: Number(sRow?.winner_fee_per_person ?? 5000),
    loserFeePerPerson: Number(sRow?.loser_fee_per_person ?? 10000),
    lateFeeAmount: Number(sRow?.late_fee_amount ?? 20000),
    absentFeeAmount: Number(sRow?.absent_fee_amount ?? 50000),
    overdueCalendarDays: Number(sRow?.overdue_calendar_days ?? 2),
    timezone: sRow?.timezone ?? 'Asia/Ho_Chi_Minh',
    schemaVersion: Number(sRow?.schema_version ?? 1),
    theme: localTheme,
  };

  const ov = (overviewRes.data ?? {}) as Record<string, unknown>;
  const serverOverview: FundSummary & { todayStr: string } = {
    totalObligated: Number(ov.totalObligated ?? 0),
    totalCollected: Number(ov.totalCollected ?? 0),
    totalDebt: Number(ov.totalDebt ?? 0),
    totalExpenses: Number(ov.totalExpenses ?? 0),
    fundBalance: Number(ov.fundBalance ?? 0),
    todayObligated: Number(ov.todayObligated ?? 0),
    todayCollected: Number(ov.todayCollected ?? 0),
    overdueMemberCount: Number(ov.overdueMemberCount ?? 0),
    todayStr: String(ov.todayStr ?? ''),
  };

  const auditLogs: AuditLog[] = (auditRes.data ?? []).map((r: Record<string, unknown>) => ({
    id: String(r.id),
    action: String(r.action) as AuditAction,
    entityType: String(r.entity_type) as AuditEntityType,
    entityId: String(r.entity_id),
    oldValue: r.old_value,
    newValue: r.new_value,
    timestamp: String(r.created_at),
  }));

  const memberLinks: MemberAccountLink[] = (linksRes.data ?? []).map((r: Record<string, unknown>) => ({
    memberId: String(r.member_id),
    userId: r.user_id ? String(r.user_id) : null,
    email: r.email ? String(r.email) : null,
    role: (r.role === 'ADMIN' ? 'ADMIN' : 'MEMBER') as GroupRole,
  }));

  return {
    members,
    matches,
    obligations,
    payments,
    paymentAllocations,
    expenses,
    expenseCategories,
    settings,
    auditLogs,
    serverOverview,
    memberLinks,
    publicReadEnabled: groupRes.error ? true : Boolean(groupRes.data?.public_read_enabled ?? true),
  };
}

export async function fetchPublicGroupSnapshot(
  groupId: string,
  localTheme: 'light' | 'dark'
): Promise<GroupRawSnapshot> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('rpc_get_public_group_snapshot', {
    p_group_id: groupId,
  });
  if (error) throw translateRpcError(error);

  const payload = (data ?? {}) as Record<string, unknown>;
  const rawMembers = (Array.isArray(payload.members) ? payload.members : []) as Array<Record<string, unknown>>;
  const rawMatches = (Array.isArray(payload.matches) ? payload.matches : []) as Array<Record<string, unknown>>;
  const rawObligations = (Array.isArray(payload.obligations) ? payload.obligations : []) as Array<Record<string, unknown>>;
  const rawPayments = (Array.isArray(payload.payments) ? payload.payments : []) as Array<Record<string, unknown>>;
  const rawAllocs = (Array.isArray(payload.paymentAllocations) ? payload.paymentAllocations : []) as Array<Record<string, unknown>>;
  const rawExpenses = (Array.isArray(payload.expenses) ? payload.expenses : []) as Array<Record<string, unknown>>;
  const rawCats = (Array.isArray(payload.expenseCategories) ? payload.expenseCategories : []) as Array<Record<string, unknown>>;
  const sRow = (payload.settings ?? {}) as Record<string, unknown>;
  const ov = (payload.overview ?? {}) as Record<string, unknown>;

  return {
    members: rawMembers.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      avatar: String(r.avatar ?? ''),
      active: Boolean(r.active),
      createdAt: String(r.createdAt ?? ''),
      updatedAt: String(r.updatedAt ?? ''),
    })),
    matches: rawMatches.map((r) => ({
      id: String(r.id),
      matchDate: String(r.matchDate),
      matchNumber: Number(r.matchNumber),
      teamA: (r.teamA as [string, string]) ?? ['', ''],
      teamB: (r.teamB as [string, string]) ?? ['', ''],
      winnerTeam: r.winnerTeam === 'B' ? 'B' : 'A',
      createdAt: String(r.createdAt ?? ''),
      updatedAt: String(r.updatedAt ?? ''),
    })),
    obligations: rawObligations.map((r) => ({
      id: String(r.id),
      matchId: r.matchId ? String(r.matchId) : null,
      memberId: String(r.memberId),
      sourceType: (r.sourceType ?? 'MATCH') as PaymentType,
      occurredDate: r.occurredDate ? String(r.occurredDate) : undefined,
      note: String(r.note ?? ''),
      amount: Number(r.amount),
      remainingAmount: Number(r.remainingAmount),
      createdAt: String(r.createdAt ?? ''),
    })),
    payments: rawPayments.map((r) => ({
      id: String(r.id),
      memberId: String(r.memberId),
      amount: Number(r.amount),
      paidAt: String(r.paidAt),
      note: String(r.note ?? ''),
      paymentType: (r.paymentType ?? 'MATCH') as PaymentType,
      linkedObligationId: r.linkedObligationId ? String(r.linkedObligationId) : null,
      createdAt: String(r.createdAt ?? ''),
      updatedAt: String(r.updatedAt ?? ''),
    })),
    paymentAllocations: rawAllocs.map((r) => ({
      id: String(r.id),
      paymentId: String(r.paymentId),
      obligationId: String(r.obligationId),
      allocatedAmount: Number(r.allocatedAmount),
    })),
    expenses: rawExpenses.map((r) => ({
      id: String(r.id),
      expenseDate: String(r.expenseDate),
      amount: Number(r.amount),
      categoryId: String(r.categoryId),
      description: String(r.description),
      paidBy: String(r.paidBy ?? ''),
      note: String(r.note ?? ''),
      createdAt: String(r.createdAt ?? ''),
      updatedAt: String(r.updatedAt ?? ''),
    })),
    expenseCategories: rawCats.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      active: Boolean(r.active),
    })),
    settings: {
      id: groupId,
      winnerFeePerPerson: Number(sRow.winnerFeePerPerson ?? 5000),
      loserFeePerPerson: Number(sRow.loserFeePerPerson ?? 10000),
      lateFeeAmount: Number(sRow.lateFeeAmount ?? 20000),
      absentFeeAmount: Number(sRow.absentFeeAmount ?? 50000),
      overdueCalendarDays: Number(sRow.overdueCalendarDays ?? 2),
      timezone: String(sRow.timezone ?? 'Asia/Ho_Chi_Minh'),
      schemaVersion: Number(sRow.schemaVersion ?? 1),
      theme: localTheme,
    },
    auditLogs: [],
    serverOverview: {
      totalObligated: Number(ov.totalObligated ?? 0),
      totalCollected: Number(ov.totalCollected ?? 0),
      totalDebt: Number(ov.totalDebt ?? 0),
      totalExpenses: Number(ov.totalExpenses ?? 0),
      fundBalance: Number(ov.fundBalance ?? 0),
      todayObligated: Number(ov.todayObligated ?? 0),
      todayCollected: Number(ov.todayCollected ?? 0),
      overdueMemberCount: Number(ov.overdueMemberCount ?? 0),
      todayStr: String(ov.todayStr ?? ''),
    },
    memberLinks: [],
    publicReadEnabled: true,
  };
}

// ==================== ADMIN WRITE OPERATIONS VIA ATOMIC RPC ====================

export async function rpcCreateMember(
  groupId: string,
  input: { name: string; avatar?: string },
  idempotencyKey = generateId()
) {
  ensureOnline();
  const sb = requireSupabase();
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error('Tên thành viên không được để trống.');
  const { error } = await sb.rpc('rpc_create_member', {
    p_group_id: groupId,
    p_name: cleanName,
    p_avatar: input.avatar?.trim() ?? '',
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcUpdateMember(
  groupId: string,
  memberId: string,
  updates: { name?: string; avatar?: string; active?: boolean }
) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_update_member', {
    p_group_id: groupId,
    p_member_id: memberId,
    p_name: updates.name !== undefined ? updates.name.trim() : null,
    p_avatar: updates.avatar !== undefined ? updates.avatar.trim() : null,
    p_active: updates.active !== undefined ? updates.active : null,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcDeleteMemberSafely(groupId: string, memberId: string) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_delete_member_safely', {
    p_group_id: groupId,
    p_member_id: memberId,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcLinkMemberAccount(
  groupId: string,
  memberId: string,
  email: string,
  role: GroupRole
) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_link_member_account', {
    p_group_id: groupId,
    p_member_id: memberId,
    p_email: email.trim(),
    p_role: role,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcCreateMatch(
  groupId: string,
  input: MatchInput,
  idempotencyKey = generateId()
) {
  validateMatchInput(input);
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_create_match', {
    p_group_id: groupId,
    p_match_date: input.matchDate,
    p_match_number: input.matchNumber,
    p_team_a1: input.teamA[0],
    p_team_a2: input.teamA[1],
    p_team_b1: input.teamB[0],
    p_team_b2: input.teamB[1],
    p_winner_team: input.winnerTeam,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcUpdateMatch(
  groupId: string,
  matchId: string,
  input: MatchInput,
  idempotencyKey = generateId()
) {
  validateMatchInput(input);
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_update_match', {
    p_group_id: groupId,
    p_match_id: matchId,
    p_match_date: input.matchDate,
    p_match_number: input.matchNumber,
    p_team_a1: input.teamA[0],
    p_team_a2: input.teamA[1],
    p_team_b1: input.teamB[0],
    p_team_b2: input.teamB[1],
    p_winner_team: input.winnerTeam,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcDeleteMatch(
  groupId: string,
  matchId: string,
  idempotencyKey = generateId()
) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_delete_match', {
    p_group_id: groupId,
    p_match_id: matchId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcCreatePayment(
  groupId: string,
  input: { memberId: string; amount: number; paidAt: string; note?: string; paymentType?: PaymentType },
  idempotencyKey = generateId()
) {
  assertPositiveIntVND(input.amount, 'Số tiền thanh toán');
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_create_payment', {
    p_group_id: groupId,
    p_member_id: input.memberId,
    p_amount: input.amount,
    p_paid_at: input.paidAt,
    p_note: input.note?.trim() ?? '',
    p_idempotency_key: idempotencyKey,
    p_payment_type: input.paymentType ?? 'MATCH',
  });
  if (error) throw translateRpcError(error);
}

export async function rpcUpdatePayment(
  groupId: string,
  paymentId: string,
  input: { amount: number; paidAt: string; note?: string },
  idempotencyKey = generateId()
) {
  assertPositiveIntVND(input.amount, 'Số tiền thanh toán');
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_update_payment', {
    p_group_id: groupId,
    p_payment_id: paymentId,
    p_amount: input.amount,
    p_paid_at: input.paidAt,
    p_note: input.note?.trim() ?? '',
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcDeletePayment(
  groupId: string,
  paymentId: string,
  idempotencyKey = generateId()
) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_delete_payment', {
    p_group_id: groupId,
    p_payment_id: paymentId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcCreateExpense(
  groupId: string,
  input: {
    expenseDate: string;
    amount: number;
    categoryId: string;
    description: string;
    paidBy?: string;
    note?: string;
  },
  idempotencyKey = generateId()
) {
  assertPositiveIntVND(input.amount, 'Số tiền chi');
  if (!isValidDateStr(input.expenseDate)) throw new Error('Ngày chi không hợp lệ.');
  if (!input.description.trim()) throw new Error('Nội dung chi không được để trống.');

  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_create_expense', {
    p_group_id: groupId,
    p_expense_date: input.expenseDate,
    p_amount: input.amount,
    p_category_id: input.categoryId,
    p_description: input.description.trim(),
    p_paid_by: input.paidBy?.trim() ?? '',
    p_note: input.note?.trim() ?? '',
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcUpdateExpense(
  groupId: string,
  expenseId: string,
  input: {
    expenseDate: string;
    amount: number;
    categoryId: string;
    description: string;
    paidBy?: string;
    note?: string;
  },
  idempotencyKey = generateId()
) {
  assertPositiveIntVND(input.amount, 'Số tiền chi');
  if (!isValidDateStr(input.expenseDate)) throw new Error('Ngày chi không hợp lệ.');
  if (!input.description.trim()) throw new Error('Nội dung chi không được để trống.');

  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_update_expense', {
    p_group_id: groupId,
    p_expense_id: expenseId,
    p_expense_date: input.expenseDate,
    p_amount: input.amount,
    p_category_id: input.categoryId,
    p_description: input.description.trim(),
    p_paid_by: input.paidBy?.trim() ?? '',
    p_note: input.note?.trim() ?? '',
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcDeleteExpense(
  groupId: string,
  expenseId: string,
  idempotencyKey = generateId()
) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_delete_expense', {
    p_group_id: groupId,
    p_expense_id: expenseId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcManageExpenseCategory(
  groupId: string,
  params: { categoryId?: string; name?: string; active?: boolean }
) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_manage_expense_category', {
    p_group_id: groupId,
    p_category_id: params.categoryId ?? null,
    p_name: params.name ?? null,
    p_active: params.active ?? true,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcImportLegacyBackup(
  groupId: string,
  payload: BackupPayload,
  idempotencyKey = generateId()
) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_import_legacy_backup', {
    p_group_id: groupId,
    p_payload: payload,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcSetPublicRead(groupId: string, enabled: boolean) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_set_public_read', {
    p_group_id: groupId,
    p_enabled: enabled,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcUpdateGroupSettings(
  groupId: string,
  input: {
    winnerFeePerPerson: number;
    loserFeePerPerson: number;
    lateFeeAmount?: number;
    absentFeeAmount?: number;
    overdueCalendarDays?: number;
  }
) {
  assertNonNegativeIntVND(input.winnerFeePerPerson, 'Tiền đội thắng');
  assertNonNegativeIntVND(input.loserFeePerPerson, 'Tiền đội thua');
  if (input.lateFeeAmount !== undefined) {
    assertNonNegativeIntVND(input.lateFeeAmount, 'Mức phạt đi trễ');
  }
  if (input.absentFeeAmount !== undefined) {
    assertNonNegativeIntVND(input.absentFeeAmount, 'Mức phạt bỏ buổi');
  }
  if (
    input.overdueCalendarDays !== undefined &&
    (!Number.isSafeInteger(input.overdueCalendarDays) ||
      input.overdueCalendarDays < 0 ||
      input.overdueCalendarDays > 365)
  ) {
    throw new Error('Số ngày cho phép nộp phải từ 0 đến 365 ngày.');
  }

  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_update_group_settings', {
    p_group_id: groupId,
    p_winner_fee_per_person: input.winnerFeePerPerson,
    p_loser_fee_per_person: input.loserFeePerPerson,
    p_late_fee_amount: input.lateFeeAmount ?? null,
    p_absent_fee_amount: input.absentFeeAmount ?? null,
    p_overdue_calendar_days: input.overdueCalendarDays ?? null,
  });
  if (error) throw translateRpcError(error);
}

export async function rpcResetFundData(
  groupId: string,
  idempotencyKey = generateId()
) {
  ensureOnline();
  const sb = requireSupabase();
  const { error } = await sb.rpc('rpc_reset_fund_data', {
    p_group_id: groupId,
    p_idempotency_key: idempotencyKey,
  });
  if (error) throw translateRpcError(error);
}
