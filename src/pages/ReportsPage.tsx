import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useToast } from '../components/ToastContext';
import {
  computeBalanceTrendData,
  computeExpenseCategoryBreakdown,
  computeMemberWinLossChart,
  computeMonthlyChartData,
  computePeriodCashflowReport,
} from '../domain/reportEngine';
import {
  Expense,
  ExpenseCategory,
  Match,
  Member,
  MemberFinancialSummary,
  Obligation,
  Payment,
  PaymentAllocation,
} from '../types/domain';
import { formatVND } from '../utils/currency';
import { buildCsvContent, downloadTextFile } from '../utils/csv';
import { formatDateVN, formatTimestampForFilename, todayVN } from '../utils/date';

interface ReportsPageProps {
  members: Member[];
  memberSummaries: MemberFinancialSummary[];
  matches: Match[];
  obligations: Obligation[];
  payments: Payment[];
  paymentAllocations: PaymentAllocation[];
  expenses: Expense[];
  categories: ExpenseCategory[];
}

const CHART_COLORS = ['#15803d', '#0284c7', '#d97706', '#dc2626', '#7c3aed', '#0d9488'];

export const ReportsPage: React.FC<ReportsPageProps> = ({
  members,
  memberSummaries,
  matches,
  obligations,
  payments,
  paymentAllocations,
  expenses,
  categories,
}) => {
  const { showToast } = useToast();
  const today = todayVN();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(today);
  const [selectedMemberId, setSelectedMemberId] = useState('');

  const applyPreset = (preset: 'today' | 'month' | 'prevMonth' | 'year' | 'all') => {
    if (preset === 'today') {
      setStartDate(today);
      setEndDate(today);
      return;
    }
    if (preset === 'month') {
      setStartDate(`${today.slice(0, 7)}-01`);
      setEndDate(today);
      return;
    }
    if (preset === 'prevMonth') {
      const [y, m] = today.slice(0, 7).split('-').map(Number);
      const prevYear = m === 1 ? y - 1 : y;
      const prevMonth = m === 1 ? 12 : m - 1;
      const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
      const ym = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
      setStartDate(`${ym}-01`);
      setEndDate(`${ym}-${String(lastDay).padStart(2, '0')}`);
      return;
    }
    if (preset === 'year') {
      setStartDate(`${today.slice(0, 4)}-01-01`);
      setEndDate(today);
      return;
    }
    setStartDate('2020-01-01');
    setEndDate('2099-12-31');
  };

  const cashflowReport = useMemo(
    () =>
      computePeriodCashflowReport(
        startDate,
        endDate,
        payments,
        expenses,
        obligations,
        paymentAllocations,
        matches
      ),
    [startDate, endDate, payments, expenses, obligations, paymentAllocations, matches]
  );

  const monthlyData = useMemo(
    () => computeMonthlyChartData(payments, expenses),
    [payments, expenses]
  );

  const categoryBreakdown = useMemo(
    () => computeExpenseCategoryBreakdown(expenses, categories),
    [expenses, categories]
  );

  const balanceTrend = useMemo(
    () => computeBalanceTrendData(payments, expenses),
    [payments, expenses]
  );

  const winLossData = useMemo(
    () => computeMemberWinLossChart(members, matches),
    [members, matches]
  );

  const filteredMemberSummaries = useMemo(() => {
    if (!selectedMemberId) return memberSummaries;
    return memberSummaries.filter((s) => s.member.id === selectedMemberId);
  }, [memberSummaries, selectedMemberId]);

  const handleExportMemberCsv = () => {
    const headers = [
      'Thành viên',
      'Trạng thái',
      'Số trận',
      'Thắng',
      'Thua',
      'Tổng phải đóng (VNĐ)',
      'Tổng đã đóng (VNĐ)',
      'Tổng công nợ (VNĐ)',
      'Quá hạn (VNĐ)',
    ];
    const rows = filteredMemberSummaries.map((s) => [
      s.member.name,
      s.member.active ? 'Đang hoạt động' : 'Đã tắt',
      s.matchesPlayed,
      s.wins,
      s.losses,
      s.totalObligated,
      s.totalPaid,
      s.totalDebt,
      s.overdueAmount,
    ]);
    const csv = buildCsvContent(headers, rows);
    downloadTextFile(
      `BaoCaoThanhVien_${formatTimestampForFilename()}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
    showToast('Đã xuất báo cáo thành viên CSV.', 'success');
  };

  const handleExportCashflowCsv = () => {
    const headers = ['Chỉ tiêu', 'Giá trị (VNĐ)', 'Ghi chú'];
    const rows = [
      ['Từ ngày', formatDateVN(cashflowReport.startDate), 'Theo ngày thu/chi thực tế'],
      ['Đến ngày', formatDateVN(cashflowReport.endDate), 'Theo ngày thu/chi thực tế'],
      ['Số dư đầu kỳ', cashflowReport.openingBalance, 'Thu trước kỳ - Chi trước kỳ'],
      ['Tổng thu trong kỳ', cashflowReport.periodInflow, `${cashflowReport.inflowCount} giao dịch thu`],
      ['Tổng chi trong kỳ', cashflowReport.periodOutflow, `${cashflowReport.outflowCount} khoản chi`],
      ['Chênh lệch thu - chi', cashflowReport.netCashflow, 'Thu trong kỳ - Chi trong kỳ'],
      ['Số dư cuối kỳ', cashflowReport.closingBalance, 'Số dư đầu kỳ + Thu - Chi'],
      ['Công nợ cuối kỳ', cashflowReport.closingDebt, 'Nghĩa vụ chưa thu đến cuối kỳ'],
    ];
    const csv = buildCsvContent(headers, rows);
    downloadTextFile(
      `BaoCaoThuChi_${formatTimestampForFilename()}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
    showToast('Đã xuất báo cáo thu – chi CSV.', 'success');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
          Báo cáo & Thống kê
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Báo cáo dòng tiền căn cứ theo ngày thu/chi thực tế, tách biệt hoàn toàn với ngày thi đấu phát sinh
        </p>
      </div>

      {/* Period Cashflow Report */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Báo cáo thu – chi theo kỳ
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'today', label: 'Hôm nay' },
              { id: 'month', label: 'Tháng này' },
              { id: 'prevMonth', label: 'Tháng trước' },
              { id: 'year', label: 'Năm nay' },
              { id: 'all', label: 'Toàn thời gian' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id as Parameters<typeof applyPreset>[0])}
                className="min-h-[36px] rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Từ</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Đến</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportCashflowCsv}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Xuất CSV thu – chi</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Số dư đầu kỳ', value: formatVND(cashflowReport.openingBalance), tone: 'text-slate-900 dark:text-slate-100' },
            { label: 'Tổng thu trong kỳ', value: `+${formatVND(cashflowReport.periodInflow)}`, tone: 'text-emerald-700 dark:text-emerald-400' },
            { label: 'Tổng chi trong kỳ', value: `−${formatVND(cashflowReport.periodOutflow)}`, tone: 'text-red-600 dark:text-red-400' },
            {
              label: 'Chênh lệch thu – chi',
              value: `${cashflowReport.netCashflow >= 0 ? '+' : '−'}${formatVND(Math.abs(cashflowReport.netCashflow))}`,
              tone: cashflowReport.netCashflow >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400',
            },
            { label: 'Số dư cuối kỳ', value: formatVND(cashflowReport.closingBalance), tone: 'text-emerald-800 dark:text-emerald-300' },
            { label: 'Công nợ cuối kỳ', value: formatVND(cashflowReport.closingDebt), tone: 'text-amber-700 dark:text-amber-400' },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-3.5"
            >
              <p className="text-xs text-slate-500 dark:text-slate-400">{item.label}</p>
              <p className={`mt-1 text-base font-bold font-mono-num ${item.tone}`}>{item.value}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Member Financial Table */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Báo cáo chi tiết thành viên
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedMemberId}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              <option value="">Tất cả thành viên</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleExportMemberCsv}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Xuất CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-4 font-semibold">Thành viên</th>
                <th className="py-2.5 px-3 text-right font-semibold">Trận</th>
                <th className="py-2.5 px-3 text-right font-semibold">Thắng</th>
                <th className="py-2.5 px-3 text-right font-semibold">Thua</th>
                <th className="py-2.5 px-3 text-right font-semibold">Phải đóng</th>
                <th className="py-2.5 px-3 text-right font-semibold">Đã đóng</th>
                <th className="py-2.5 px-3 text-right font-semibold">Công nợ</th>
                <th className="py-2.5 pl-3 text-right font-semibold">Quá hạn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredMemberSummaries.map((s) => (
                <tr key={s.member.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-3 pr-4 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {s.member.name}
                    {!s.member.active && (
                      <span className="ml-1.5 text-xs font-normal text-slate-400">(Đã tắt)</span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num">{s.matchesPlayed}</td>
                  <td className="py-3 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                    {s.wins}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-slate-600 dark:text-slate-400">
                    {s.losses}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num">
                    {formatVND(s.totalObligated)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                    {formatVND(s.totalPaid)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num font-bold">
                    {formatVND(s.totalDebt)}
                  </td>
                  <td
                    className={`py-3 pl-3 text-right font-mono-num font-bold ${
                      s.overdueAmount > 0
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {formatVND(s.overdueAmount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 4 Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Chart 1: Monthly Inflow vs Outflow */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-4">
            Biểu đồ thu và chi theo tháng
          </h3>
          {monthlyData.length === 0 ? (
            <p className="py-16 text-center text-sm text-slate-400">Chưa có dữ liệu thu/chi.</p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                  <Tooltip
                    formatter={(val: unknown) => formatVND(Number(val ?? 0))}
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="inflow" name="Thu vào" fill="#15803d" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="outflow" name="Chi ra" fill="#dc2626" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Chart 2: Expense Structure */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-4">
            Biểu đồ cơ cấu chi phí
          </h3>
          {categoryBreakdown.length === 0 ? (
            <p className="py-16 text-center text-sm text-slate-400">Chưa có dữ liệu chi quỹ.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryBreakdown}
                      dataKey="amount"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={78}
                      paddingAngle={2}
                    >
                      {categoryBreakdown.map((entry, idx) => (
                        <Cell key={entry.categoryId} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(val: unknown) => formatVND(Number(val ?? 0))} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2 text-xs">
                {categoryBreakdown.map((item, idx) => (
                  <div key={item.categoryId} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-3 w-3 rounded-xs shrink-0"
                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                      />
                      <span className="truncate font-medium text-slate-700 dark:text-slate-200">
                        {item.name}
                      </span>
                    </div>
                    <span className="font-mono-num font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                      {formatVND(item.amount)} ({item.percentage}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Chart 3: Fund Balance Trend */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-4">
            Biểu đồ biến động số dư quỹ
          </h3>
          {balanceTrend.length === 0 ? (
            <p className="py-16 text-center text-sm text-slate-400">Chưa có biến động số dư.</p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={balanceTrend}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                  <Tooltip formatter={(val: unknown) => [formatVND(Number(val ?? 0)), 'Số dư']} />
                  <Area
                    type="monotone"
                    dataKey="balance"
                    stroke="#15803d"
                    strokeWidth={2.5}
                    fill="#15803d"
                    fillOpacity={0.18}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        {/* Chart 4: Member Win/Loss Stats */}
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mb-4">
            Thống kê thắng / thua theo thành viên
          </h3>
          {winLossData.every((d) => d.matchesPlayed === 0) ? (
            <p className="py-16 text-center text-sm text-slate-400">Chưa có dữ liệu trận đấu.</p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={winLossData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="wins" name="Trận thắng" fill="#15803d" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="losses" name="Trận thua" fill="#64748b" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
