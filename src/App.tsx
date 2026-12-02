import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  Download,
  Eye,
  LayoutDashboard,
  LogIn,
  LogOut,
  Moon,
  Plus,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Trophy,
  User,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { MemberDetailModal } from './components/MemberDetailModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { QuickMatchModal } from './components/QuickMatchModal';
import { QuickPaymentModal } from './components/QuickPaymentModal';
import { ToastProvider, useToast } from './components/ToastContext';
import { useSupabaseFund } from './hooks/useSupabaseFund';
import { DashboardPage } from './pages/DashboardPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { LoginPage } from './pages/LoginPage';
import { MatchesPage } from './pages/MatchesPage';
import { PaymentsPage } from './pages/PaymentsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SetupRequiredPage } from './pages/SetupRequiredPage';
import {
  exportLegacyIndexedDbBackup,
  inspectLegacyIndexedDb,
  LegacyIndexedDbStatus,
} from './services/legacyIndexedDb';
import { signOutAccount } from './services/supabaseRepository';
import { Match, Payment, PaymentType, RealtimeSyncStatus } from './types/domain';
import { downloadTextFile } from './utils/csv';
import { formatTimestampForFilename } from './utils/date';

type NavTab = 'dashboard' | 'matches' | 'payments' | 'expenses' | 'reports' | 'settings';

const ADMIN_NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Tổng quan', Icon: LayoutDashboard },
  { id: 'matches', label: 'Trận đấu', Icon: Trophy },
  { id: 'payments', label: 'Thu tiền', Icon: Wallet },
  { id: 'expenses', label: 'Chi quỹ', Icon: Receipt },
  { id: 'reports', label: 'Báo cáo', Icon: BarChart3 },
  { id: 'settings', label: 'Cài đặt', Icon: Settings },
];

const MEMBER_NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Tổng quan', Icon: LayoutDashboard },
  { id: 'matches', label: 'Trận đấu', Icon: Trophy },
  { id: 'payments', label: 'Thu tiền', Icon: Wallet },
  { id: 'expenses', label: 'Chi quỹ', Icon: Receipt },
  { id: 'settings', label: 'Tài khoản', Icon: User },
];

const GUEST_NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  Icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Tổng quan', Icon: LayoutDashboard },
  { id: 'matches', label: 'Trận đấu', Icon: Trophy },
  { id: 'payments', label: 'Thu tiền', Icon: Wallet },
  { id: 'expenses', label: 'Chi quỹ', Icon: Receipt },
  { id: 'reports', label: 'Báo cáo', Icon: BarChart3 },
  { id: 'settings', label: 'Cài đặt', Icon: Settings },
];

function SyncBadge({
  status,
  isSyncing,
}: {
  status: RealtimeSyncStatus;
  isSyncing: boolean;
}) {
  if (status === 'offline') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <WifiOff className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">Ngoại tuyến</span>
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 dark:text-red-400 whitespace-nowrap">
        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">Lỗi đồng bộ</span>
      </span>
    );
  }
  if (isSyncing || status === 'connecting') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
        <span className="hidden sm:inline">Đang đồng bộ</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
      <Wifi className="h-3.5 w-3.5 shrink-0" />
      <span className="hidden sm:inline">Đã đồng bộ</span>
    </span>
  );
}

function PendingGroupLinkScreen({
  email,
  onRefresh,
  onSignOut,
}: {
  email: string;
  onRefresh: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const { showToast } = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [legacyStatus, setLegacyStatus] = useState<LegacyIndexedDbStatus | null>(null);

  useEffect(() => {
    inspectLegacyIndexedDb().then(setLegacyStatus);
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportLegacy = async () => {
    try {
      const backup = await exportLegacyIndexedDbBackup();
      const filename = `PickleballFund_LegacyBackup_${formatTimestampForFilename()}.json`;
      downloadTextFile(filename, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
      showToast(`Đã xuất dữ liệu IndexedDB cũ ra ${filename}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xuất dữ liệu cũ.', 'error');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm space-y-5">
        <div className="space-y-1.5">
          <p className="text-xs font-bold text-amber-700 dark:text-amber-400">
            CHỜ LIÊN KẾT NHÓM PICKLEBALL
          </p>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
            Tài khoản chưa được thêm vào nhóm nào
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Bạn đang đăng nhập bằng email <strong>{email}</strong>. Để bảo mật tài chính, tài khoản mới không thể tự xem dữ liệu hoặc tự cấp quyền quản trị. Hãy gửi email này cho Quản trị viên (ADMIN) để liên kết vào hồ sơ thành viên, hoặc chạy <code className="font-mono text-xs">bootstrap_first_admin.sql</code> nếu bạn là người khởi tạo nhóm.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Đang kiểm tra...' : 'Kiểm tra lại liên kết'}</span>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <LogOut className="h-4 w-4" />
            <span>Đăng xuất (Về chế độ xem)</span>
          </button>
        </div>

        {legacyStatus?.hasDatabase && (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-2.5">
            <p className="text-xs font-bold text-amber-950 dark:text-amber-100">
              Tìm thấy dữ liệu phiên bản cũ trên trình duyệt này ({legacyStatus.matchCount} trận)
            </p>
            <button
              type="button"
              onClick={handleExportLegacy}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-amber-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-800"
            >
              <Download className="h-4 w-4" />
              <span>Xuất sao lưu JSON cũ</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function NoPublicGroupScreen({
  dataError,
  onOpenLogin,
  onRefresh,
}: {
  dataError: string | null;
  onOpenLogin: () => void;
  onRefresh: () => Promise<void>;
}) {
  const { showToast } = useToast();
  const [refreshing, setRefreshing] = useState(false);
  const [legacyStatus, setLegacyStatus] = useState<LegacyIndexedDbStatus | null>(null);

  useEffect(() => {
    inspectLegacyIndexedDb().then(setLegacyStatus);
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportLegacy = async () => {
    try {
      const backup = await exportLegacyIndexedDbBackup();
      const filename = `PickleballFund_LegacyBackup_${formatTimestampForFilename()}.json`;
      downloadTextFile(filename, JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
      showToast(`Đã xuất dữ liệu IndexedDB cũ ra ${filename}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xuất dữ liệu cũ.', 'error');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm space-y-5">
        <div className="space-y-1.5">
          <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
            PICKLEBALL FUND · SUPABASE POSTGRESQL
          </p>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-slate-100">
            Chưa tìm thấy nhóm quỹ công khai
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Nếu bạn mới cài đặt cơ sở dữ liệu, hãy chạy đủ 7 file migration (001 đến 007), tạo tài khoản Quản trị viên và chạy <code className="font-mono text-xs">bootstrap_first_admin.sql</code>. Nếu nhóm đã tắt chế độ xem công khai, hãy đăng nhập tài khoản thành viên/ADMIN.
          </p>
        </div>

        {dataError && (
          <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs font-medium text-red-800 dark:text-red-200">
            {dataError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onOpenLogin}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
          >
            <LogIn className="h-4 w-4" />
            <span>Đăng nhập Quản trị (ADMIN)</span>
          </button>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Đang tải...' : 'Kiểm tra lại'}</span>
          </button>
        </div>

        {legacyStatus?.hasDatabase && (
          <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-2.5">
            <p className="text-xs font-bold text-amber-950 dark:text-amber-100">
              Tìm thấy dữ liệu phiên bản cũ trên trình duyệt này ({legacyStatus.matchCount} trận)
            </p>
            <button
              type="button"
              onClick={handleExportLegacy}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-amber-700 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-amber-800"
            >
              <Download className="h-4 w-4" />
              <span>Xuất sao lưu JSON cũ</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function PickleballAppShell() {
  const snapshot = useSupabaseFund();
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');

  // Modals state
  const [matchModalOpen, setMatchModalOpen] = useState(false);
  const [editingMatch, setEditingMatch] = useState<Match | null>(null);

  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentMemberId, setPaymentMemberId] = useState<string | undefined>(undefined);
  const [paymentTypeInit, setPaymentTypeInit] = useState<PaymentType>('MATCH');
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);

  const [detailMemberId, setDetailMemberId] = useState<string | null>(null);
  const [expenseCreateSignal, setExpenseCreateSignal] = useState(0);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', snapshot.theme === 'dark');
  }, [snapshot.theme]);

  // Show subtle toast when realtime notice fires from another client
  const lastNoticeRef = useRef<string | null>(null);
  useEffect(() => {
    if (snapshot.lastSyncNotice && snapshot.lastSyncNotice !== lastNoticeRef.current) {
      lastNoticeRef.current = snapshot.lastSyncNotice;
      showToast(snapshot.lastSyncNotice, 'info');
    }
  }, [snapshot.lastSyncNotice, showToast]);

  // Guard: authenticated non-admin MEMBER cannot stay on 'reports' tab
  useEffect(() => {
    if (!snapshot.isAdmin && !snapshot.isGuest && activeTab === 'reports') {
      setActiveTab('dashboard');
    }
  }, [snapshot.isAdmin, snapshot.isGuest, activeTab]);

  const navItems = useMemo(
    () =>
      snapshot.isAdmin
        ? ADMIN_NAV_ITEMS
        : snapshot.isGuest
        ? GUEST_NAV_ITEMS
        : MEMBER_NAV_ITEMS,
    [snapshot.isAdmin, snapshot.isGuest]
  );

  const handleToggleTheme = () => {
    const nextTheme = snapshot.theme === 'dark' ? 'light' : 'dark';
    snapshot.setTheme(nextTheme);
  };

  const handleSignOut = async () => {
    await signOutAccount();
    setDetailMemberId(null);
    setMatchModalOpen(false);
    setPaymentModalOpen(false);
    setActiveTab('dashboard');
  };

  const openAddMatch = () => {
    if (!snapshot.isAdmin) return;
    setEditingMatch(null);
    setMatchModalOpen(true);
  };

  const openEditMatch = (m: Match) => {
    if (!snapshot.isAdmin) return;
    setEditingMatch(m);
    setMatchModalOpen(true);
  };

  const openCollectPayment = (memberId?: string, initialPaymentType: PaymentType = 'MATCH') => {
    if (!snapshot.isAdmin) return;
    setEditingPayment(null);
    setPaymentMemberId(memberId);
    setPaymentTypeInit(initialPaymentType);
    setPaymentModalOpen(true);
  };

  const openEditPayment = (p: Payment) => {
    if (!snapshot.isAdmin) return;
    setEditingPayment(p);
    setPaymentMemberId(p.memberId);
    setPaymentTypeInit(p.paymentType ?? 'MATCH');
    setPaymentModalOpen(true);
  };

  const openAddExpense = () => {
    if (!snapshot.isAdmin) return;
    setActiveTab('expenses');
    setExpenseCreateSignal((c) => c + 1);
  };

  if (!snapshot.isConfigured) {
    return <SetupRequiredPage />;
  }

  if (snapshot.authLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <p className="text-base font-bold text-emerald-700 dark:text-emerald-400">
            Pickleball Fund
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Đang kết nối dữ liệu quỹ nhóm...
          </p>
        </div>
      </div>
    );
  }

  if (snapshot.session && !snapshot.activeGroup) {
    return (
      <PendingGroupLinkScreen
        email={snapshot.user?.email ?? ''}
        onRefresh={snapshot.refreshAll}
        onSignOut={handleSignOut}
      />
    );
  }

  if (!snapshot.session && !snapshot.activeGroup) {
    if (snapshot.dataLoading) {
      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
          <div className="text-center space-y-2">
            <p className="text-base font-bold text-emerald-700 dark:text-emerald-400">
              Pickleball Fund
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Đang tải dữ liệu quỹ từ Supabase PostgreSQL...
            </p>
          </div>
        </div>
      );
    }
    return (
      <>
        <NoPublicGroupScreen
          dataError={snapshot.dataError}
          onOpenLogin={() => setLoginModalOpen(true)}
          onRefresh={snapshot.refreshAll}
        />
        {loginModalOpen && (
          <LoginPage
            asModal
            onClose={() => setLoginModalOpen(false)}
            onAuthSuccess={() => snapshot.refreshAll()}
          />
        )}
      </>
    );
  }

  if (!snapshot.activeGroup || (snapshot.dataLoading && !snapshot.lastSyncedAt)) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <p className="text-base font-bold text-emerald-700 dark:text-emerald-400">
            {snapshot.activeGroup?.groupName ?? 'Pickleball Fund'}
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Đang tải dữ liệu từ Supabase PostgreSQL...
          </p>
        </div>
      </div>
    );
  }

  const groupId = snapshot.activeGroup.groupId;
  const detailMemberSummary =
    snapshot.memberSummaries.find((s) => s.member.id === detailMemberId) ?? null;
  const detailMemberLink = detailMemberId
    ? snapshot.memberLinks.find((l) => l.memberId === detailMemberId)
    : undefined;
  const mobileBottomNavItems = navItems.slice(0, 5);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 sticky top-0 h-screen">
        <div className="h-16 px-6 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('dashboard');
            }}
            className="text-lg font-extrabold tracking-tight text-emerald-800 dark:text-emerald-400 truncate"
          >
            {snapshot.activeGroup.groupName}
          </a>
        </div>

        {(snapshot.isGuest ? snapshot.publicGroups.length > 1 : snapshot.memberships.length > 1) && (
          <div className="px-3 pt-3">
            <select
              value={groupId}
              onChange={(e) => snapshot.setActiveGroupId(e.target.value)}
              className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100"
              aria-label="Chọn nhóm Pickleball"
            >
              {snapshot.isGuest
                ? snapshot.publicGroups.map((g) => (
                    <option key={g.groupId} value={g.groupId}>
                      {g.groupName}
                    </option>
                  ))
                : snapshot.memberships.map((g) => (
                    <option key={g.groupId} value={g.groupId}>
                      {g.groupName} ({g.role})
                    </option>
                  ))}
            </select>
          </div>
        )}

        <nav className="flex-1 p-3 space-y-1" aria-label="Điều hướng chính">
          {navItems.map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            const showOverdueCount =
              id === 'payments' && snapshot.overdueAlerts.length > 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="whitespace-nowrap">{label}</span>
                </span>
                {showOverdueCount && (
                  <span className="font-mono-num text-xs font-bold text-red-600 dark:text-red-400">
                    {snapshot.overdueAlerts.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="text-xs space-y-0.5">
            <div className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200 truncate">
              {snapshot.isGuest ? (
                <Eye className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              )}
              <span className="truncate">{snapshot.activeGroup.memberName}</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {snapshot.isAdmin
                ? 'Quản trị viên (ADMIN)'
                : snapshot.isGuest
                ? 'Chế độ xem công khai'
                : 'Thành viên (MEMBER)'}
            </p>
          </div>

          {snapshot.isAdmin ? (
            <button
              type="button"
              onClick={openAddMatch}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 transition-colors"
            >
              <Plus className="h-4 w-4" />
              <span>Thêm trận nhanh</span>
            </button>
          ) : snapshot.isGuest ? (
            <button
              type="button"
              onClick={() => setLoginModalOpen(true)}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-700/30 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950 transition-colors whitespace-nowrap"
            >
              <LogIn className="h-4 w-4 shrink-0" />
              <span>Đăng nhập Quản trị</span>
            </button>
          ) : null}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Top Bar (Mobile: 48px, Desktop: 64px) */}
        <header className="sticky top-0 z-30 h-12 lg:h-16 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden text-base font-extrabold tracking-tight text-emerald-800 dark:text-emerald-400 truncate">
              {snapshot.activeGroup.groupName}
            </span>
            <span className="hidden lg:inline text-sm font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
              {navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <SyncBadge status={snapshot.syncStatus} isSyncing={snapshot.isSyncing} />
            <button
              type="button"
              onClick={() => snapshot.refreshAll()}
              disabled={snapshot.isSyncing}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              aria-label="Làm mới dữ liệu"
              title="Đồng bộ lại dữ liệu từ Supabase"
            >
              <RefreshCw className={`h-4 w-4 ${snapshot.isSyncing ? 'animate-spin' : ''}`} />
            </button>
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={handleToggleTheme}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label={snapshot.theme === 'dark' ? 'Chuyển giao diện sáng' : 'Chuyển giao diện tối'}
              title={snapshot.theme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}
            >
              {snapshot.theme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            {snapshot.isGuest && (
              <button
                type="button"
                onClick={() => setLoginModalOpen(true)}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
              >
                <LogIn className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Đăng nhập Quản trị</span>
                <span className="sm:hidden">Quản trị</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`lg:hidden min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl transition-colors ${
                activeTab === 'settings'
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              aria-label={snapshot.isAdmin ? 'Cài đặt' : 'Tài khoản'}
            >
              {snapshot.isAdmin ? <Settings className="h-4 w-4" /> : <User className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {snapshot.dataError && (
          <div className="mx-4 sm:mx-6 lg:mx-8 mt-4 rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 px-4 py-3 flex items-center justify-between gap-3 text-xs font-medium text-red-800 dark:text-red-200">
            <span>{snapshot.dataError}</span>
            <button
              type="button"
              onClick={() => snapshot.refreshAll()}
              className="shrink-0 font-bold underline"
            >
              Thử lại
            </button>
          </div>
        )}

        {/* Scrollable Workspace */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 pb-24 lg:pb-10">
          {activeTab === 'dashboard' && (
            <DashboardPage
              groupId={groupId}
              isAdmin={snapshot.isAdmin}
              isGuest={snapshot.isGuest}
              todayStr={snapshot.todayStr}
              fundSummary={snapshot.fundSummary}
              memberSummaries={snapshot.memberSummaries}
              personalSummary={snapshot.personalSummary}
              overdueAlerts={snapshot.overdueAlerts}
              recentTransactions={snapshot.recentTransactions}
              onOpenAddMatch={openAddMatch}
              onOpenCollectPayment={openCollectPayment}
              onOpenAddExpense={openAddExpense}
              onOpenMemberDetail={(id) => setDetailMemberId(id)}
              onSuccessSync={snapshot.refreshAll}
            />
          )}

          {activeTab === 'matches' && (
            <MatchesPage
              groupId={groupId}
              isAdmin={snapshot.isAdmin}
              matches={snapshot.matches}
              members={snapshot.members}
              settings={snapshot.settings}
              onAddMatch={openAddMatch}
              onEditMatch={openEditMatch}
              onSuccessSync={snapshot.refreshAll}
            />
          )}

          {activeTab === 'payments' && (
            <PaymentsPage
              groupId={groupId}
              isAdmin={snapshot.isAdmin}
              isGuest={snapshot.isGuest}
              members={snapshot.members}
              memberSummaries={snapshot.memberSummaries}
              personalSummary={snapshot.personalSummary}
              payments={snapshot.payments}
              paymentAllocations={snapshot.paymentAllocations}
              obligations={snapshot.obligations}
              matches={snapshot.matches}
              onAddPayment={openCollectPayment}
              onEditPayment={openEditPayment}
              onSuccessSync={snapshot.refreshAll}
            />
          )}

          {activeTab === 'expenses' && (
            <ExpensesPage
              groupId={groupId}
              isAdmin={snapshot.isAdmin}
              fundBalance={snapshot.fundSummary.fundBalance}
              expenses={snapshot.expenses}
              categories={snapshot.expenseCategories}
              members={snapshot.members}
              openCreateSignal={expenseCreateSignal}
              onSuccessSync={snapshot.refreshAll}
            />
          )}

          {(snapshot.isAdmin || snapshot.isGuest) && activeTab === 'reports' && (
            <ReportsPage
              members={snapshot.members}
              memberSummaries={snapshot.memberSummaries}
              matches={snapshot.matches}
              obligations={snapshot.obligations}
              payments={snapshot.payments}
              paymentAllocations={snapshot.paymentAllocations}
              expenses={snapshot.expenses}
              categories={snapshot.expenseCategories}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsPage
              groupId={groupId}
              isAdmin={snapshot.isAdmin}
              isGuest={snapshot.isGuest}
              publicReadEnabled={snapshot.publicReadEnabled}
              user={snapshot.user}
              activeGroup={snapshot.activeGroup}
              settings={snapshot.settings}
              auditLogs={snapshot.auditLogs}
              memberSummaries={snapshot.memberSummaries}
              memberLinks={snapshot.memberLinks}
              members={snapshot.members}
              matches={snapshot.matches}
              obligations={snapshot.obligations}
              payments={snapshot.payments}
              paymentAllocations={snapshot.paymentAllocations}
              expenses={snapshot.expenses}
              expenseCategories={snapshot.expenseCategories}
              theme={snapshot.theme}
              onChangeTheme={snapshot.setTheme}
              onOpenAdminLogin={() => setLoginModalOpen(true)}
              onSignOut={handleSignOut}
              onRefreshAll={snapshot.refreshAll}
              onOpenMemberDetail={(id) => setDetailMemberId(id)}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (60px + safe area) */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md pb-safe"
        aria-label="Thanh điều hướng di động"
      >
        <div className="grid grid-cols-5 h-[60px] items-center">
          {mobileBottomNavItems.map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative h-full flex flex-col items-center justify-center gap-0.5 px-1 transition-colors ${
                  isActive
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap truncate max-w-full">
                  {label}
                </span>
                {id === 'payments' && snapshot.overdueAlerts.length > 0 && (
                  <span className="absolute top-1.5 right-3 font-mono-num text-[10px] font-bold text-red-600 dark:text-red-400">
                    {snapshot.overdueAlerts.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Modals */}
      {snapshot.isAdmin && (
        <>
          <QuickMatchModal
            open={matchModalOpen}
            groupId={groupId}
            editingMatch={editingMatch}
            members={snapshot.members}
            existingMatches={snapshot.matches}
            settings={snapshot.settings}
            onSuccessSync={snapshot.refreshAll}
            onClose={() => {
              setMatchModalOpen(false);
              setEditingMatch(null);
            }}
          />

          <QuickPaymentModal
            open={paymentModalOpen}
            groupId={groupId}
            initialMemberId={paymentMemberId}
            initialPaymentType={paymentTypeInit}
            editingPayment={editingPayment}
            settings={snapshot.settings}
            summaries={snapshot.memberSummaries}
            obligations={snapshot.obligations}
            matches={snapshot.matches}
            onSuccessSync={snapshot.refreshAll}
            onClose={() => {
              setPaymentModalOpen(false);
              setEditingPayment(null);
              setPaymentMemberId(undefined);
              setPaymentTypeInit('MATCH');
            }}
          />
        </>
      )}

      <MemberDetailModal
        open={Boolean(detailMemberId && detailMemberSummary)}
        groupId={groupId}
        isAdmin={snapshot.isAdmin}
        summary={detailMemberSummary}
        memberLink={detailMemberLink}
        members={snapshot.members}
        matches={snapshot.matches}
        obligations={snapshot.obligations}
        payments={snapshot.payments}
        paymentAllocations={snapshot.paymentAllocations}
        onQuickCollect={(mId, pType) => openCollectPayment(mId, pType)}
        onSuccessSync={snapshot.refreshAll}
        onClose={() => setDetailMemberId(null)}
      />

      {loginModalOpen && (
        <LoginPage
          asModal
          onClose={() => setLoginModalOpen(false)}
          onAuthSuccess={() => snapshot.refreshAll()}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <PickleballAppShell />
    </ToastProvider>
  );
}
