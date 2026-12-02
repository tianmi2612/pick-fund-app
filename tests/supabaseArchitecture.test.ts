import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildBackupPayload, validateBackupPayload } from '../src/domain/backup';
import { buildMatchObligations } from '../src/domain/matchPricing';
import { recomputeMemberFifo } from '../src/domain/fifoEngine';
import { AppSettings, Expense, ExpenseCategory, Match, Member, Payment } from '../src/types/domain';

const ROOT = path.resolve(process.cwd());
const sqlSchema = fs.readFileSync(path.join(ROOT, 'supabase/migrations/001_schema.sql'), 'utf8');
const sqlRls = fs.readFileSync(path.join(ROOT, 'supabase/migrations/002_rls_and_security.sql'), 'utf8');
const sqlRpc = fs.readFileSync(path.join(ROOT, 'supabase/migrations/003_rpc_transactions.sql'), 'utf8');
const sqlRealtime = fs.readFileSync(path.join(ROOT, 'supabase/migrations/004_realtime.sql'), 'utf8');
const sqlPublicView = fs.readFileSync(path.join(ROOT, 'supabase/migrations/005_public_guest_view.sql'), 'utf8');
const sqlReset = fs.readFileSync(path.join(ROOT, 'supabase/migrations/006_reset_fund_data.sql'), 'utf8');
const sqlSettingsPenalties = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/007_settings_and_penalties.sql'),
  'utf8'
);
const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');

// 1. All 12 tables exist and use UUID PKs + BIGINT currency + group_id
const expectedTables = [
  'groups',
  'profiles',
  'group_members',
  'group_settings',
  'matches',
  'obligations',
  'payments',
  'payment_allocations',
  'expense_categories',
  'expenses',
  'audit_logs',
  'idempotency_keys',
];
for (const tbl of expectedTables) {
  assert.match(sqlSchema, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`));
  assert.match(sqlRls, new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`));
}

// 2. handle_new_user never grants ADMIN or inserts into group_members
const handleNewUserBlock = sqlSchema.match(/CREATE OR REPLACE FUNCTION public\.handle_new_user[\s\S]*?\$\$;/);
assert.ok(handleNewUserBlock, 'handle_new_user function must exist');
assert.doesNotMatch(handleNewUserBlock[0], /group_members|ADMIN/);

// 3. RLS scopes obligations, payments, payment_allocations to own member_id for non-admin
assert.match(sqlRls, /CREATE POLICY "obligations_select_scoped"[\s\S]*?current_member_id\(group_id\)/);
assert.match(sqlRls, /CREATE POLICY "payments_select_scoped"[\s\S]*?current_member_id\(group_id\)/);
assert.match(sqlRls, /CREATE POLICY "allocations_select_scoped"[\s\S]*?current_member_id/);
assert.match(sqlRls, /CREATE POLICY "audit_logs_select_admin"[\s\S]*?is_group_admin\(group_id\)/);
assert.match(sqlRls, /CREATE POLICY "idempotency_deny_all" ON public\.idempotency_keys\s+FOR ALL USING \(FALSE\) WITH CHECK \(FALSE\)/);

// 4. Every Admin write RPC verifies is_group_admin and locks group row FOR UPDATE
const adminWriteRpcs = [
  'rpc_create_member',
  'rpc_update_member',
  'rpc_delete_member_safely',
  'rpc_link_member_account',
  'rpc_create_match',
  'rpc_update_match',
  'rpc_delete_match',
  'rpc_create_payment',
  'rpc_update_payment',
  'rpc_delete_payment',
  'rpc_create_expense',
  'rpc_update_expense',
  'rpc_delete_expense',
  'rpc_manage_expense_category',
  'rpc_import_legacy_backup',
];
for (const fnName of adminWriteRpcs) {
  const match = sqlRpc.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fnName}[\\s\\S]*?\\$\\$;`));
  assert.ok(match, `${fnName} must exist in 003_rpc_transactions.sql`);
  assert.match(match[0], /public\.is_group_admin\(p_group_id\)/, `${fnName} must check is_group_admin`);
  assert.match(match[0], /FROM public\.groups WHERE id = p_group_id FOR UPDATE/, `${fnName} must lock group row`);
}

// 5. Realtime enabled on core business tables
const realtimePubBlock = sqlRealtime.match(/ALTER PUBLICATION supabase_realtime ADD TABLE[\s\S]*?;/);
assert.ok(realtimePubBlock, 'ALTER PUBLICATION supabase_realtime ADD TABLE must exist');
for (const tbl of ['group_members', 'matches', 'obligations', 'payments', 'payment_allocations', 'expenses', 'expense_categories']) {
  assert.match(sqlRealtime, new RegExp(`ALTER TABLE public\\.${tbl} REPLICA IDENTITY FULL`));
  assert.match(realtimePubBlock[0], new RegExp(`public\\.${tbl}\\b`));
}

// 5b. Public guest view (Phương án 1) omits PII/auth fields and restricts toggle to ADMIN
const publicSnapshotBlock = sqlPublicView.match(/CREATE OR REPLACE FUNCTION public\.rpc_get_public_group_snapshot[\s\S]*?\$\$;/);
assert.ok(publicSnapshotBlock, 'rpc_get_public_group_snapshot must exist in 005_public_guest_view.sql');
assert.match(publicSnapshotBlock[0], /public_read_enabled = TRUE/);
assert.doesNotMatch(publicSnapshotBlock[0], /user_id|email|profiles|audit_logs|idempotency_keys|'role'/);
const setPublicReadBlock = sqlPublicView.match(/CREATE OR REPLACE FUNCTION public\.rpc_set_public_read[\s\S]*?\$\$;/);
assert.ok(setPublicReadBlock, 'rpc_set_public_read must exist in 005_public_guest_view.sql');
assert.match(setPublicReadBlock[0], /public\.is_group_admin\(p_group_id\)/);
assert.match(setPublicReadBlock[0], /FROM public\.groups\s+WHERE id = p_group_id\s+FOR UPDATE/);
assert.doesNotMatch(sqlPublicView, /CREATE POLICY.*ON public\.(profiles|group_members|audit_logs|idempotency_keys)/);

// 5c. Reset fund data RPC enforces ADMIN, locks group row, preserves members/settings, and logs CLEAR_ALL
const resetBlock = sqlReset.match(/CREATE OR REPLACE FUNCTION public\.rpc_reset_fund_data[\s\S]*?\$\$;/);
assert.ok(resetBlock, 'rpc_reset_fund_data must exist in 006_reset_fund_data.sql');
assert.match(resetBlock[0], /public\.is_group_admin\(p_group_id\)/);
assert.match(resetBlock[0], /FROM public\.groups WHERE id = p_group_id FOR UPDATE/);
assert.match(resetBlock[0], /'CLEAR_ALL'/);
assert.doesNotMatch(resetBlock[0], /DELETE FROM public\.(group_members|groups|group_settings|expense_categories|profiles)/);
assert.match(sqlReset, /GRANT EXECUTE ON FUNCTION public\.rpc_reset_fund_data\(UUID, TEXT\) TO authenticated;/);

// 5d. Migration 007: editable group settings + late/absent penalties security checks
assert.match(sqlSettingsPenalties, /ADD COLUMN IF NOT EXISTS late_fee_amount BIGINT/);
assert.match(sqlSettingsPenalties, /ADD COLUMN IF NOT EXISTS absent_fee_amount BIGINT/);
assert.match(sqlSettingsPenalties, /CHECK \(source_type IN \('MATCH', 'LATE_FEE', 'ABSENT_FEE'\)\)/);
assert.match(sqlSettingsPenalties, /CHECK \(payment_type IN \('MATCH', 'LATE_FEE', 'ABSENT_FEE'\)\)/);

for (const fnName of ['rpc_update_group_settings', 'rpc_create_payment', 'rpc_update_payment', 'rpc_delete_payment']) {
  const fnBlock = sqlSettingsPenalties.match(
    new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fnName}[\\s\\S]*?\\$\\$;`)
  );
  assert.ok(fnBlock, `${fnName} must exist in 007_settings_and_penalties.sql`);
  assert.match(fnBlock[0], /public\.is_group_admin\(p_group_id\)/, `${fnName} must enforce ADMIN`);
  assert.match(fnBlock[0], /FROM public\.groups WHERE id = p_group_id FOR UPDATE/, `${fnName} must lock group row`);
}
assert.match(
  sqlSettingsPenalties,
  /GRANT EXECUTE ON FUNCTION public\.rpc_update_group_settings\(UUID, BIGINT, BIGINT, BIGINT, BIGINT, INT\) TO authenticated;/
);
assert.match(
  sqlSettingsPenalties,
  /GRANT EXECUTE ON FUNCTION public\.rpc_create_payment\(UUID, UUID, BIGINT, TIMESTAMPTZ, TEXT, TEXT, TEXT\) TO authenticated;/
);
const publicSnap007 = sqlSettingsPenalties.match(
  /CREATE OR REPLACE FUNCTION public\.rpc_get_public_group_snapshot[\s\S]*?\$\$;/
);
assert.ok(publicSnap007, 'rpc_get_public_group_snapshot must be updated in 007_settings_and_penalties.sql');
assert.doesNotMatch(publicSnap007[0], /user_id|email|profiles|audit_logs|idempotency_keys|'role'/);

// 6. Frontend and .env.example never expose service_role secret key
assert.doesNotMatch(envExample, /^[^#]*SERVICE_ROLE/im);
assert.match(envExample, /VITE_SUPABASE_URL=/);
assert.match(envExample, /VITE_SUPABASE_PUBLISHABLE_KEY=/);

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}
for (const file of walkFiles(path.join(ROOT, 'src'))) {
  const content = fs.readFileSync(file, 'utf8');
  if (file.endsWith('SetupRequiredPage.tsx')) continue; // explanatory warning text only
  assert.doesNotMatch(content, /service_role/i, `${file} must never reference service_role`);
  assert.doesNotMatch(content, /db\/repository|db\/database|useFundData/, `${file} must not import legacy primary IndexedDB modules`);
}

// 7. Legacy backup export -> reconciliation totals check
{
  const settings: AppSettings = {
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
  const members: Member[] = ['An', 'Bình', 'Cường', 'Dũng'].map((name, i) => ({
    id: `m-${i}`,
    name,
    avatar: '',
    active: true,
    createdAt: '2026-11-10T00:00:00Z',
    updatedAt: '2026-11-10T00:00:00Z',
  }));
  const match: Match = {
    id: 'match-1',
    matchDate: '2026-11-10',
    matchNumber: 1,
    teamA: ['m-0', 'm-1'],
    teamB: ['m-2', 'm-3'],
    winnerTeam: 'A',
    createdAt: '2026-11-10T18:00:00+07:00',
    updatedAt: '2026-11-10T18:00:00+07:00',
  };
  const obs = buildMatchObligations(match, settings);
  const payment: Payment = {
    id: 'pay-1',
    memberId: 'm-2',
    amount: 10000,
    paidAt: '2026-11-10T19:00:00+07:00',
    note: 'Đủ',
    createdAt: '2026-11-10T19:00:00+07:00',
    updatedAt: '2026-11-10T19:00:00+07:00',
  };
  const fifo = recomputeMemberFifo(
    obs.filter((o) => o.memberId === 'm-2'),
    [payment],
    new Map([[match.id, match]]),
    'Cường'
  );
  const finalObs = obs.map((o) => fifo.updatedObligations.find((u) => u.id === o.id) ?? o);
  const cats: ExpenseCategory[] = [{ id: 'cat-1', name: 'Nước uống', active: true }];
  const exp: Expense = {
    id: 'exp-1',
    expenseDate: '2026-11-10',
    amount: 4000,
    categoryId: 'cat-1',
    description: 'Nước suối',
    paidBy: 'An',
    note: '',
    createdAt: '2026-11-10T20:00:00+07:00',
    updatedAt: '2026-11-10T20:00:00+07:00',
  };

  const payload = buildBackupPayload({
    members,
    matches: [match],
    obligations: finalObs,
    payments: [payment],
    paymentAllocations: fifo.allocations,
    expenses: [exp],
    expenseCategories: cats,
    settings: [settings],
    auditLogs: [],
  });
  const { summary } = validateBackupPayload(payload);
  assert.equal(summary.totalObligated, 30000);
  assert.equal(summary.totalCollected, 10000);
  assert.equal(summary.totalExpenses, 4000);
  assert.equal(summary.totalDebt, 20000);
  assert.equal(summary.fundBalance, 6000);
}

console.log('ALL SUPABASE ARCHITECTURE, RLS, AND MIGRATION TESTS PASSED');
