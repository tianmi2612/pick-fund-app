import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  FolderCog,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useToast } from '../components/ToastContext';
import {
  rpcCreateExpense,
  rpcDeleteExpense,
  rpcManageExpenseCategory,
  rpcUpdateExpense,
} from '../services/supabaseRepository';
import { Expense, ExpenseCategory, Member } from '../types/domain';
import { formatVND, parseVNDInput } from '../utils/currency';
import { buildCsvContent, downloadTextFile } from '../utils/csv';
import { formatDateVN, formatTimestampForFilename, todayVN } from '../utils/date';
import { generateId } from '../utils/id';

interface ExpensesPageProps {
  groupId: string;
  isAdmin: boolean;
  fundBalance: number;
  expenses: Expense[];
  categories: ExpenseCategory[];
  members: Member[];
  openCreateSignal: number;
  onSuccessSync?: () => Promise<void>;
}

export const ExpensesPage: React.FC<ExpensesPageProps> = ({
  groupId,
  isAdmin,
  fundBalance,
  expenses,
  categories,
  members,
  openCreateSignal,
  onSuccessSync,
}) => {
  const { showToast } = useToast();

  // Form Modal State
  const [formOpen, setFormOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [expenseDate, setExpenseDate] = useState(todayVN());
  const [amountInput, setAmountInput] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [paidBy, setPaidBy] = useState('');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateId());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Category Modal State
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState('');
  const [catBusy, setCatBusy] = useState(false);

  // Filters
  const [periodMode, setPeriodMode] = useState<'all' | 'day' | 'month' | 'year'>('all');
  const [filterDate, setFilterDate] = useState(todayVN());
  const [filterMonth, setFilterMonth] = useState(todayVN().slice(0, 7));
  const [filterYear, setFilterYear] = useState(todayVN().slice(0, 4));
  const [filterCategoryId, setFilterCategoryId] = useState('');
  const [searchText, setSearchText] = useState('');

  // Delete Confirm
  const [deletingTarget, setDeletingTarget] = useState<Expense | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const activeCategories = useMemo(() => categories.filter((c) => c.active), [categories]);

  const openNewForm = () => {
    if (!isAdmin) return;
    setEditingExpense(null);
    setExpenseDate(todayVN());
    setAmountInput('');
    setCategoryId(activeCategories[0]?.id ?? categories[0]?.id ?? '');
    setDescription('');
    setPaidBy('');
    setNote('');
    setFormError(null);
    setIdempotencyKey(generateId());
    setFormOpen(true);
  };

  useEffect(() => {
    if (isAdmin && openCreateSignal > 0) {
      openNewForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openCreateSignal, isAdmin]);

  const openEditForm = (exp: Expense) => {
    if (!isAdmin) return;
    setEditingExpense(exp);
    setExpenseDate(exp.expenseDate);
    setAmountInput(String(exp.amount));
    setCategoryId(exp.categoryId);
    setDescription(exp.description);
    setPaidBy(exp.paidBy);
    setNote(exp.note);
    setFormError(null);
    setIdempotencyKey(generateId());
    setFormOpen(true);
  };

  const filteredExpenses = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return expenses
      .filter((e) => {
        if (periodMode === 'day' && filterDate && e.expenseDate !== filterDate) return false;
        if (periodMode === 'month' && filterMonth && !e.expenseDate.startsWith(filterMonth)) return false;
        if (periodMode === 'year' && filterYear && !e.expenseDate.startsWith(filterYear)) return false;
        if (filterCategoryId && e.categoryId !== filterCategoryId) return false;
        if (q) {
          const hitDesc = e.description.toLowerCase().includes(q);
          const hitNote = e.note.toLowerCase().includes(q);
          const hitPaidBy = e.paidBy.toLowerCase().includes(q);
          if (!hitDesc && !hitNote && !hitPaidBy) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.expenseDate !== b.expenseDate) return b.expenseDate.localeCompare(a.expenseDate);
        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [expenses, periodMode, filterDate, filterMonth, filterYear, filterCategoryId, searchText]);

  const filteredTotal = filteredExpenses.reduce((sum, e) => sum + e.amount, 0);
  const numericAmount = parseVNDInput(amountInput);

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isSubmitting) return;
    setFormError(null);

    if (numericAmount <= 0) {
      setFormError('Số tiền chi phải là số nguyên VNĐ lớn hơn 0.');
      return;
    }
    if (!description.trim()) {
      setFormError('Nội dung chi không được để trống.');
      return;
    }
    if (!categoryId) {
      setFormError('Vui lòng chọn danh mục chi.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingExpense) {
        await rpcUpdateExpense(
          groupId,
          editingExpense.id,
          {
            expenseDate,
            amount: numericAmount,
            categoryId,
            description,
            paidBy,
            note,
          },
          idempotencyKey
        );
        showToast('Đã cập nhật khoản chi và số dư quỹ.', 'success');
      } else {
        await rpcCreateExpense(
          groupId,
          {
            expenseDate,
            amount: numericAmount,
            categoryId,
            description,
            paidBy,
            note,
          },
          idempotencyKey
        );
        showToast(`Đã ghi nhận chi ${formatVND(numericAmount)}.`, 'success');
      }
      await onSuccessSync?.();
      setFormOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể lưu khoản chi.';
      setFormError(msg);
      showToast(msg, 'error');
      setIdempotencyKey(generateId());
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!isAdmin || !deletingTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      await rpcDeleteExpense(groupId, deletingTarget.id);
      await onSuccessSync?.();
      showToast('Đã xóa khoản chi và hoàn lại số dư quỹ.', 'success');
      setDeletingTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa khoản chi.', 'error');
      setDeletingTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportCsv = () => {
    const headers = ['Ngày chi', 'Danh mục', 'Nội dung', 'Số tiền (VNĐ)', 'Người chi', 'Ghi chú'];
    const rows = filteredExpenses.map((e) => [
      formatDateVN(e.expenseDate),
      catMap.get(e.categoryId)?.name ?? 'Chi khác',
      e.description,
      e.amount,
      e.paidBy,
      e.note,
    ]);
    const csv = buildCsvContent(headers, rows);
    downloadTextFile(
      `ChiQuy_Pickleball_${formatTimestampForFilename()}.csv`,
      csv,
      'text/csv;charset=utf-8'
    );
    showToast('Đã xuất file CSV chi quỹ.', 'success');
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || catBusy || !newCatName.trim()) return;
    setCatBusy(true);
    try {
      await rpcManageExpenseCategory(groupId, { name: newCatName });
      await onSuccessSync?.();
      setNewCatName('');
      showToast('Đã thêm danh mục chi mới.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi thêm danh mục.', 'error');
    } finally {
      setCatBusy(false);
    }
  };

  const handleSaveCategoryName = async (id: string) => {
    if (!isAdmin || catBusy || !editingCatName.trim()) return;
    setCatBusy(true);
    try {
      await rpcManageExpenseCategory(groupId, { categoryId: id, name: editingCatName });
      await onSuccessSync?.();
      setEditingCatId(null);
      showToast('Đã đổi tên danh mục.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi sửa danh mục.', 'error');
    } finally {
      setCatBusy(false);
    }
  };

  const handleToggleCategory = async (cat: ExpenseCategory) => {
    if (!isAdmin || catBusy) return;
    setCatBusy(true);
    try {
      await rpcManageExpenseCategory(groupId, { categoryId: cat.id, active: !cat.active });
      await onSuccessSync?.();
      showToast(
        cat.active ? `Đã vô hiệu hóa "${cat.name}".` : `Đã kích hoạt "${cat.name}".`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi cập nhật danh mục.', 'error');
    } finally {
      setCatBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Quản lý chi quỹ
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Số dư quỹ khả dụng:{' '}
            <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
              {formatVND(fundBalance)}
            </strong>{' '}
            · Không được chi vượt số dư thực tế
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCatModalOpen(true)}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <FolderCog className="h-4 w-4" />
              <span>Danh mục chi</span>
            </button>
            <button
              type="button"
              onClick={openNewForm}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Thêm khoản chi</span>
            </button>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: 'Tất cả' },
            { id: 'day', label: 'Theo ngày' },
            { id: 'month', label: 'Theo tháng' },
            { id: 'year', label: 'Theo năm' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPeriodMode(tab.id as typeof periodMode)}
              className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                periodMode === tab.id
                  ? 'bg-emerald-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}

          {periodMode === 'day' && (
            <input
              type="date"
              value={filterDate}
              onChange={(e) => setFilterDate(e.target.value)}
              className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
            />
          )}
          {periodMode === 'month' && (
            <input
              type="month"
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
            />
          )}
          {periodMode === 'year' && (
            <input
              type="number"
              min={2020}
              max={2100}
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              className="w-24 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-mono-num font-medium text-slate-900 dark:text-slate-100"
            />
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Tìm nội dung, người chi, ghi chú..."
                className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>

            <select
              value={filterCategoryId}
              onChange={(e) => setFilterCategoryId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              <option value="">Tất cả danh mục</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {!c.active ? ' (Đã tắt)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-3">
            <span className="text-xs text-slate-600 dark:text-slate-400">
              Tổng chi ({filteredExpenses.length}):{' '}
              <strong className="font-mono-num text-red-600 dark:text-red-400">
                {formatVND(filteredTotal)}
              </strong>
            </span>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredExpenses.length === 0}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Xuất CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Expense List */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        {filteredExpenses.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Chưa có khoản chi quỹ nào trong bộ lọc hiện tại.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredExpenses.map((exp) => {
              const cat = catMap.get(exp.categoryId);
              return (
                <div
                  key={exp.id}
                  className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono-num">{formatDateVN(exp.expenseDate)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        {cat?.name ?? 'Chi khác'}
                      </span>
                      {exp.paidBy && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Người chi: {exp.paidBy}</span>
                        </>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-bold text-slate-900 dark:text-slate-100">
                      {exp.description}
                    </p>
                    {exp.note && (
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {exp.note}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <span className="text-base font-bold font-mono-num text-red-600 dark:text-red-400">
                      −{formatVND(exp.amount)}
                    </span>
                    {isAdmin && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditForm(exp)}
                          className="min-h-[38px] inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>Sửa</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingTarget(exp)}
                          className="min-h-[38px] inline-flex items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Xóa</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add/Edit Expense Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                {editingExpense ? 'Sửa khoản chi quỹ' : 'Ghi nhận chi quỹ mới'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                disabled={isSubmitting}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveExpense} className="flex-1 overflow-y-auto p-5 space-y-4">
              {formError && (
                <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm font-medium text-red-800 dark:text-red-200">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                    Ngày chi
                  </label>
                  <input
                    type="date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-medium text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                    Danh mục chi
                  </label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-medium text-slate-900 dark:text-slate-100"
                  >
                    {categories
                      .filter((c) => c.active || c.id === categoryId)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {!c.active ? ' (Đã tắt)' : ''}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Số tiền chi (VNĐ)
                  </label>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                    Số dư hiện tại: {formatVND(fundBalance)}
                  </span>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  value={numericAmount > 0 ? numericAmount.toLocaleString('vi-VN') : ''}
                  onChange={(e) => setAmountInput(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder="Ví dụ: 50.000"
                  required
                  className="w-full min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-lg font-mono-num font-bold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Nội dung chi
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ví dụ: Thuê sân số 2 ca 18h-20h"
                  required
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Người thực hiện chi (tùy chọn)
                </label>
                <input
                  type="text"
                  list="member-names-list"
                  value={paidBy}
                  onChange={(e) => setPaidBy(e.target.value)}
                  placeholder="Tên thành viên hoặc thủ quỹ"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
                <datalist id="member-names-list">
                  {members.map((m) => (
                    <option key={m.id} value={m.name} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Ghi chú (tùy chọn)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Thông tin bổ sung..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  disabled={isSubmitting}
                  className="min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="min-h-[46px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-6 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <Check className="h-4 w-4" />
                  <span>{isSubmitting ? 'Đang lưu...' : 'Lưu khoản chi'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Categories Modal */}
      {catModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Quản lý danh mục chi quỹ
              </h2>
              <button
                type="button"
                onClick={() => setCatModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <form onSubmit={handleAddCategory} className="flex gap-2">
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Tên danh mục mới..."
                  className="flex-1 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={catBusy || !newCatName.trim()}
                  className="min-h-[42px] rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  Thêm
                </button>
              </form>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {categories.map((cat) => (
                  <div key={cat.id} className="py-2.5 flex items-center justify-between gap-2">
                    {editingCatId === cat.id ? (
                      <div className="flex-1 flex items-center gap-2">
                        <input
                          type="text"
                          value={editingCatName}
                          onChange={(e) => setEditingCatName(e.target.value)}
                          className="flex-1 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveCategoryName(cat.id)}
                          className="min-h-[36px] rounded-lg bg-emerald-700 px-3 text-xs font-bold text-white"
                        >
                          Lưu
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatId(null)}
                          className="min-h-[36px] rounded-lg px-2 text-xs text-slate-500"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <>
                        <span
                          className={`text-sm font-medium ${
                            cat.active
                              ? 'text-slate-900 dark:text-slate-100'
                              : 'text-slate-400 line-through'
                          }`}
                        >
                          {cat.name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCatId(cat.id);
                              setEditingCatName(cat.name);
                            }}
                            className="min-h-[36px] rounded-lg px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleCategory(cat)}
                            className="min-h-[36px] rounded-lg px-2.5 text-xs font-semibold text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                          >
                            {cat.active ? 'Tắt' : 'Bật'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingTarget)}
        title="Xác nhận xóa khoản chi"
        message={
          deletingTarget
            ? `Bạn có chắc muốn xóa khoản chi "${deletingTarget.description}" (${formatVND(
                deletingTarget.amount
              )}) ngày ${formatDateVN(deletingTarget.expenseDate)}?`
            : ''
        }
        confirmLabel="Xóa khoản chi"
        danger
        isBusy={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingTarget(null)}
      />
    </div>
  );
};
