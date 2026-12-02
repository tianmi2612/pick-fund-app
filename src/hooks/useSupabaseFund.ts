import type { Session, User } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { computeMemberFinancialSummaries } from '../domain/overdueEngine';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  fetchGroupSnapshot,
  fetchMyGroupMemberships,
  fetchPublicGroups,
  fetchPublicGroupSnapshot,
  GroupRawSnapshot,
} from '../services/supabaseRepository';
import {
  AppSettings,
  AuditLog,
  Expense,
  ExpenseCategory,
  FundSummary,
  GroupMembershipContext,
  Match,
  Member,
  MemberAccountLink,
  MemberFinancialSummary,
  Obligation,
  OverdueAlert,
  Payment,
  PaymentAllocation,
  PublicGroupOption,
  RealtimeSyncStatus,
  RecentTransactionItem,
} from '../types/domain';
import { todayVN, toVNDateString } from '../utils/date';

const EMPTY_OVERVIEW: FundSummary & { todayStr: string } = {
  totalObligated: 0,
  totalCollected: 0,
  totalDebt: 0,
  totalExpenses: 0,
  fundBalance: 0,
  todayObligated: 0,
  todayCollected: 0,
  overdueMemberCount: 0,
  todayStr: todayVN(),
};

const EMPTY_SETTINGS: AppSettings = {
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

export interface SupabaseFundState {
  isConfigured: boolean;
  authLoading: boolean;
  dataLoading: boolean;
  isSyncing: boolean;
  isGuest: boolean;
  session: Session | null;
  user: User | null;
  memberships: GroupMembershipContext[];
  publicGroups: PublicGroupOption[];
  activeGroup: GroupMembershipContext | null;
  setActiveGroupId: (groupId: string) => void;
  isAdmin: boolean;
  publicReadEnabled: boolean;
  syncStatus: RealtimeSyncStatus;
  lastSyncedAt: string | null;
  lastSyncNotice: string | null;
  dataError: string | null;
  todayStr: string;
  theme: 'light' | 'dark';
  setTheme: (next: 'light' | 'dark') => void;
  refreshAll: () => Promise<void>;
  members: Member[];
  matches: Match[];
  obligations: Obligation[];
  payments: Payment[];
  paymentAllocations: PaymentAllocation[];
  expenses: Expense[];
  expenseCategories: ExpenseCategory[];
  settings: AppSettings;
  auditLogs: AuditLog[];
  memberLinks: MemberAccountLink[];
  memberSummaries: MemberFinancialSummary[];
  personalSummary: MemberFinancialSummary | null;
  overdueAlerts: OverdueAlert[];
  fundSummary: FundSummary;
  recentTransactions: RecentTransactionItem[];
}

export function useSupabaseFund(): SupabaseFundState {
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [memberships, setMemberships] = useState<GroupMembershipContext[]>([]);
  const [publicGroups, setPublicGroups] = useState<PublicGroupOption[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string>('');
  const [syncStatus, setSyncStatus] = useState<RealtimeSyncStatus>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'connecting'
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastSyncNotice, setLastSyncNotice] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [todayStr, setTodayStr] = useState<string>(() => todayVN());
  const [theme, setThemeState] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('pickleball_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [raw, setRaw] = useState<GroupRawSnapshot>({
    members: [],
    matches: [],
    obligations: [],
    payments: [],
    paymentAllocations: [],
    expenses: [],
    expenseCategories: [],
    settings: EMPTY_SETTINGS,
    auditLogs: [],
    serverOverview: EMPTY_OVERVIEW,
    memberLinks: [],
    publicReadEnabled: true,
  });

  const setTheme = useCallback((next: 'light' | 'dark') => {
    setThemeState(next);
    try {
      localStorage.setItem('pickleball_theme', next);
    } catch {
      // Ignore storage error
    }
  }, []);

  // Keep VN date updated automatically
  useEffect(() => {
    const syncDate = () => {
      const next = todayVN();
      setTodayStr((prev) => (prev !== next ? next : prev));
    };
    const interval = window.setInterval(syncDate, 60000);
    window.addEventListener('focus', syncDate);
    document.addEventListener('visibilitychange', syncDate);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', syncDate);
      document.removeEventListener('visibilitychange', syncDate);
    };
  }, []);

  // Auth Session Subscription
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthLoading(false);
      return;
    }

    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      setAuthLoading(false);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (!nextSession) {
        setMemberships([]);
        setActiveGroupId('');
      }
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  // Load authenticated group memberships OR public read-only groups for Guest mode
  const loadGroupContexts = useCallback(async () => {
    if (!isSupabaseConfigured || authLoading) return;

    if (session?.user) {
      try {
        const list = await fetchMyGroupMemberships();
        setMemberships(list);
        setPublicGroups([]);
        setActiveGroupId((prev) => {
          if (prev && list.some((g) => g.groupId === prev)) return prev;
          return list[0]?.groupId ?? '';
        });
      } catch (err) {
        console.error('Failed to load memberships:', err);
        setDataError(err instanceof Error ? err.message : 'Không thể tải thông tin nhóm.');
      }
      return;
    }

    // Guest read-only mode
    try {
      setDataLoading((prev) => prev || !lastSyncedAt);
      const list = await fetchPublicGroups();
      setPublicGroups(list);
      setMemberships([]);
      setActiveGroupId((prev) => {
        if (prev && list.some((g) => g.groupId === prev)) return prev;
        return list[0]?.groupId ?? '';
      });
      if (list.length === 0) {
        setDataLoading(false);
      }
    } catch (err) {
      console.error('Failed to load public groups:', err);
      setDataError(err instanceof Error ? err.message : 'Không thể tải danh sách nhóm công khai.');
      setDataLoading(false);
    }
  }, [session?.user, authLoading, lastSyncedAt]);

  useEffect(() => {
    loadGroupContexts();
  }, [loadGroupContexts]);

  const isGuest = !session;

  const activeGroup: GroupMembershipContext | null = useMemo(() => {
    if (session) {
      return memberships.find((g) => g.groupId === activeGroupId) ?? memberships[0] ?? null;
    }
    const pub = publicGroups.find((g) => g.groupId === activeGroupId) ?? publicGroups[0] ?? null;
    if (!pub) return null;
    return {
      groupId: pub.groupId,
      groupName: pub.groupName,
      memberId: '',
      role: 'MEMBER',
      memberName: 'Khách (Chỉ xem)',
      active: true,
      publicReadEnabled: true,
    };
  }, [session, memberships, publicGroups, activeGroupId]);

  const isAdmin = Boolean(session && activeGroup?.role === 'ADMIN' && activeGroup?.active);

  // Authoritative PostgreSQL Snapshot Fetch
  const loadGroupData = useCallback(
    async (silent = false) => {
      if (!activeGroup || !isSupabaseConfigured) return;
      if (!silent) setDataLoading(true);
      else setIsSyncing(true);
      setDataError(null);

      try {
        const snapshot = session
          ? await fetchGroupSnapshot(
              activeGroup.groupId,
              activeGroup.role === 'ADMIN' && activeGroup.active,
              theme
            )
          : await fetchPublicGroupSnapshot(activeGroup.groupId, theme);
        setRaw(snapshot);
        setLastSyncedAt(new Date().toISOString());
        if (snapshot.serverOverview.todayStr) {
          setTodayStr(snapshot.serverOverview.todayStr);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi tải dữ liệu từ Supabase.';
        setDataError(msg);
      } finally {
        setDataLoading(false);
        setIsSyncing(false);
      }
    },
    [activeGroup, session, theme]
  );

  const refreshAll = useCallback(async () => {
    await loadGroupContexts();
    await loadGroupData(true);
  }, [loadGroupContexts, loadGroupData]);

  useEffect(() => {
    if (activeGroup) {
      loadGroupData(false);
    }
  }, [activeGroup, loadGroupData]);

  // Debounced Realtime Subscription + Online/Offline Auto-Recovery
  const debounceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const client = supabase;
    if (!activeGroup || !client || !isSupabaseConfigured) return;

    const triggerDebouncedSync = (noticeLabel: string) => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        setLastSyncNotice(noticeLabel);
        loadGroupData(true);
      }, 150);
    };

    setSyncStatus(navigator.onLine ? 'connecting' : 'offline');

    const channel = client
      .channel(`pickleball-group-${activeGroup.groupId}-${isGuest ? 'guest' : 'auth'}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'groups', filter: `id=eq.${activeGroup.groupId}` },
        () => triggerDebouncedSync('Dữ liệu quỹ nhóm vừa được cập nhật')
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'matches', filter: `group_id=eq.${activeGroup.groupId}` },
        () => triggerDebouncedSync('Kết quả trận đấu vừa được đồng bộ')
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'expenses', filter: `group_id=eq.${activeGroup.groupId}` },
        () => triggerDebouncedSync('Khoản chi quỹ vừa được đồng bộ')
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'expense_categories', filter: `group_id=eq.${activeGroup.groupId}` },
        () => triggerDebouncedSync('Danh mục chi vừa được cập nhật')
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'group_settings', filter: `group_id=eq.${activeGroup.groupId}` },
        () => triggerDebouncedSync('Quy tắc tài chính vừa được cập nhật')
      );

    if (!isGuest) {
      channel
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'group_members', filter: `group_id=eq.${activeGroup.groupId}` },
          () => {
            loadGroupContexts();
            triggerDebouncedSync('Danh sách thành viên vừa được cập nhật');
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'obligations', filter: `group_id=eq.${activeGroup.groupId}` },
          () => triggerDebouncedSync('Nghĩa vụ đóng quỹ vừa được cập nhật')
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'payments', filter: `group_id=eq.${activeGroup.groupId}` },
          () => triggerDebouncedSync('Dữ liệu thu tiền vừa được đồng bộ')
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'payment_allocations', filter: `group_id=eq.${activeGroup.groupId}` },
          () => triggerDebouncedSync('Phân bổ công nợ vừa được cập nhật')
        );
    }

    channel.subscribe((status) => {
      if (!navigator.onLine) {
        setSyncStatus('offline');
      } else if (status === 'SUBSCRIBED') {
        setSyncStatus('connected');
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        setSyncStatus('error');
      } else {
        setSyncStatus('connecting');
      }
    });

    const handleOnline = () => {
      setSyncStatus('connecting');
      setLastSyncNotice('Đã kết nối lại mạng · Đang tải dữ liệu mới nhất');
      refreshAll();
    };
    const handleOffline = () => {
      setSyncStatus('offline');
    };
    const handleFocus = () => {
      if (navigator.onLine && document.visibilityState === 'visible') {
        loadGroupData(true);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', handleFocus);

    // Lightweight background sync every 25s in Guest mode
    const guestPollId = isGuest
      ? window.setInterval(() => {
          if (navigator.onLine && document.visibilityState === 'visible') {
            loadGroupData(true);
          }
        }, 25000)
      : null;

    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      if (guestPollId) window.clearInterval(guestPollId);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', handleFocus);
      client.removeChannel(channel);
    };
  }, [activeGroup, isGuest, loadGroupData, loadGroupContexts, refreshAll]);

  // Derived Financial Summaries (Scoped strictly by role; Guest sees sanitized public group snapshot)
  return useMemo(() => {
    const scopedMembers =
      isAdmin || isGuest
        ? raw.members
        : raw.members.filter((m) => m.id === activeGroup?.memberId);

    const { summaries, overdueAlerts } = computeMemberFinancialSummaries(
      scopedMembers,
      raw.matches,
      raw.obligations,
      raw.payments,
      raw.settings,
      todayStr
    );

    const personalSummary =
      !isGuest && activeGroup?.memberId
        ? summaries.find((s) => s.member.id === activeGroup.memberId) ?? null
        : null;

    const memberMap = new Map(raw.members.map((m) => [m.id, m]));
    const catMap = new Map(raw.expenseCategories.map((c) => [c.id, c]));

    const inflowItems: RecentTransactionItem[] = raw.payments.map((p) => {
      const typeLabel =
        p.paymentType === 'LATE_FEE'
          ? 'Phạt đi trễ'
          : p.paymentType === 'ABSENT_FEE'
          ? 'Phạt bỏ buổi'
          : 'Thu tiền';
      const defaultSubtitle =
        p.paymentType === 'LATE_FEE'
          ? 'Nộp phạt đi trễ'
          : p.paymentType === 'ABSENT_FEE'
          ? 'Nộp phạt bỏ buổi'
          : 'Thanh toán quỹ sân';
      return {
        id: `in-${p.id}`,
        type: 'INFLOW',
        amount: p.amount,
        timestamp: p.paidAt,
        dateStr: toVNDateString(p.paidAt),
        title: `${typeLabel} · ${memberMap.get(p.memberId)?.name ?? 'Thành viên'}`,
        subtitle: p.note || defaultSubtitle,
      };
    });

    const outflowItems: RecentTransactionItem[] = raw.expenses.map((e) => ({
      id: `out-${e.id}`,
      type: 'OUTFLOW',
      amount: e.amount,
      timestamp: `${e.expenseDate}T23:59:59+07:00`,
      dateStr: e.expenseDate,
      title: e.description,
      subtitle: `${catMap.get(e.categoryId)?.name ?? 'Chi quỹ'}${e.paidBy ? ` · ${e.paidBy}` : ''}`,
    }));

    const recentTransactions = [...inflowItems, ...outflowItems]
      .sort((a, b) => {
        if (a.dateStr !== b.dateStr) return b.dateStr.localeCompare(a.dateStr);
        return b.timestamp.localeCompare(a.timestamp);
      })
      .slice(0, 10);

    return {
      isConfigured: isSupabaseConfigured,
      authLoading,
      dataLoading,
      isSyncing,
      isGuest,
      session,
      user: session?.user ?? null,
      memberships,
      publicGroups,
      activeGroup,
      setActiveGroupId,
      isAdmin,
      publicReadEnabled: raw.publicReadEnabled,
      syncStatus,
      lastSyncedAt,
      lastSyncNotice,
      dataError,
      todayStr,
      theme,
      setTheme,
      refreshAll,
      members: raw.members,
      matches: raw.matches,
      obligations: raw.obligations,
      payments: raw.payments,
      paymentAllocations: raw.paymentAllocations,
      expenses: raw.expenses,
      expenseCategories: raw.expenseCategories,
      settings: { ...raw.settings, theme },
      auditLogs: raw.auditLogs,
      memberLinks: raw.memberLinks,
      memberSummaries: summaries,
      personalSummary,
      overdueAlerts,
      fundSummary: {
        totalObligated: raw.serverOverview.totalObligated,
        totalCollected: raw.serverOverview.totalCollected,
        totalDebt: raw.serverOverview.totalDebt,
        totalExpenses: raw.serverOverview.totalExpenses,
        fundBalance: raw.serverOverview.fundBalance,
        todayObligated: raw.serverOverview.todayObligated,
        todayCollected: raw.serverOverview.todayCollected,
        overdueMemberCount: raw.serverOverview.overdueMemberCount,
      },
      recentTransactions,
    };
  }, [
    authLoading,
    dataLoading,
    isSyncing,
    isGuest,
    session,
    memberships,
    publicGroups,
    activeGroup,
    isAdmin,
    syncStatus,
    lastSyncedAt,
    lastSyncNotice,
    dataError,
    todayStr,
    theme,
    setTheme,
    refreshAll,
    raw,
  ]);
}
