import React, { useEffect, useState } from 'react';
import { Camera, Check, Link2, ShieldCheck, Trash2, UserCheck, UserX, Wallet, X } from 'lucide-react';
import {
  rpcDeleteMemberSafely,
  rpcLinkMemberAccount,
  rpcUpdateMember,
} from '../services/supabaseRepository';
import {
  GroupRole,
  Match,
  Member,
  MemberAccountLink,
  MemberFinancialSummary,
  Obligation,
  Payment,
  PaymentAllocation,
  PaymentType,
} from '../types/domain';
import { formatVND } from '../utils/currency';
import { formatDateTimeVN, formatDateVN } from '../utils/date';
import { ConfirmDialog } from './ConfirmDialog';
import { MemberAvatar } from './MemberAvatar';
import { useToast } from './ToastContext';

interface MemberDetailModalProps {
  open: boolean;
  groupId: string;
  isAdmin: boolean;
  summary: MemberFinancialSummary | null;
  memberLink?: MemberAccountLink;
  members: Member[];
  matches: Match[];
  obligations: Obligation[];
  payments: Payment[];
  paymentAllocations: PaymentAllocation[];
  onQuickCollect: (memberId: string, paymentType?: PaymentType) => void;
  onSuccessSync?: () => Promise<void>;
  onClose: () => void;
}

function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => reject(new Error('Không thể đọc file ảnh.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Không thể tải file ảnh.'));
    reader.readAsDataURL(file);
  });
}

export const MemberDetailModal: React.FC<MemberDetailModalProps> = ({
  open,
  groupId,
  isAdmin,
  summary,
  memberLink,
  members,
  matches,
  obligations,
  payments,
  paymentAllocations,
  onQuickCollect,
  onSuccessSync,
  onClose,
}) => {
  const { showToast } = useToast();
  const [nameInput, setNameInput] = useState('');
  const [avatarInput, setAvatarInput] = useState('');
  const [linkEmail, setLinkEmail] = useState('');
  const [linkRole, setLinkRole] = useState<GroupRole>('MEMBER');
  const [activeTab, setActiveTab] = useState<'overview' | 'matches' | 'payments'>('overview');
  const [isSaving, setIsSaving] = useState(false);
  const [isLinking, setIsLinking] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    if (open && summary) {
      setNameInput(summary.member.name);
      setAvatarInput(summary.member.avatar);
      setLinkEmail(memberLink?.email ?? '');
      setLinkRole(memberLink?.role ?? summary.member.role ?? 'MEMBER');
      setActiveTab('overview');
    }
  }, [open, summary, memberLink]);

  if (!open || !summary) return null;

  const { member } = summary;
  const memberMap = new Map(members.map((m) => [m.id, m.name]));
  const matchMap = new Map(matches.map((m) => [m.id, m]));
  const obligationMap = new Map(obligations.map((o) => [o.id, o]));

  const memberMatches = matches.filter(
    (m) => m.teamA.includes(member.id) || m.teamB.includes(member.id)
  );
  const memberPayments = payments
    .filter((p) => p.memberId === member.id)
    .sort((a, b) => b.paidAt.localeCompare(a.paidAt));

  const memberObsByMatch = new Map<string, Obligation>();
  for (const ob of obligations) {
    if (ob.memberId === member.id && ob.matchId) {
      memberObsByMatch.set(ob.matchId, ob);
    }
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isSaving) return;
    setIsSaving(true);
    try {
      await rpcUpdateMember(groupId, member.id, { name: nameInput, avatar: avatarInput });
      await onSuccessSync?.();
      showToast('Đã cập nhật thông tin thành viên.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi cập nhật thành viên.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async () => {
    if (!isAdmin || isSaving) return;
    setIsSaving(true);
    try {
      await rpcUpdateMember(groupId, member.id, { active: !member.active });
      await onSuccessSync?.();
      showToast(
        member.active
          ? `Đã vô hiệu hóa "${member.name}" (vẫn giữ nguyên lịch sử & công nợ).`
          : `Đã kích hoạt lại "${member.name}".`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể đổi trạng thái.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isAdmin) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setAvatarInput(dataUrl);
      await rpcUpdateMember(groupId, member.id, { avatar: dataUrl });
      await onSuccessSync?.();
      showToast('Đã cập nhật ảnh đại diện.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi xử lý ảnh.', 'error');
    }
  };

  const handleSaveAccountLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isLinking) return;
    setIsLinking(true);
    try {
      await rpcLinkMemberAccount(groupId, member.id, linkEmail, linkRole);
      await onSuccessSync?.();
      showToast(
        linkEmail.trim()
          ? `Đã liên kết "${member.name}" với ${linkEmail.trim()} (${linkRole}).`
          : `Đã gỡ liên kết tài khoản của "${member.name}".`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể liên kết tài khoản.', 'error');
    } finally {
      setIsLinking(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!isAdmin) return;
    setIsSaving(true);
    try {
      await rpcDeleteMemberSafely(groupId, member.id);
      await onSuccessSync?.();
      showToast(`Đã xóa thành viên "${member.name}".`, 'success');
      setConfirmDeleteOpen(false);
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa thành viên.', 'error');
      setConfirmDeleteOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-detail-title"
      >
        <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
            <div className="flex items-center gap-3 min-w-0">
              <MemberAvatar name={member.name} avatar={avatarInput || member.avatar} size="md" active={member.active} />
              <div className="min-w-0">
                <h2 id="member-detail-title" className="text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                  {member.name}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {member.active ? 'Đang hoạt động' : 'Đã vô hiệu hóa'} ·{' '}
                  <span className="font-mono-num">{summary.matchesPlayed}</span> trận (
                  <span className="font-mono-num text-emerald-700 dark:text-emerald-400">{summary.wins}T</span>/
                  <span className="font-mono-num text-slate-600 dark:text-slate-400">{summary.losses}B</span>)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Đóng"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Sub-tabs */}
          <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 px-5 py-2 bg-slate-50/70 dark:bg-slate-800/40">
            {[
              { id: 'overview', label: 'Hồ sơ & Công nợ' },
              { id: 'matches', label: `Trận đấu (${memberMatches.length})` },
              { id: 'payments', label: `Thanh toán (${memberPayments.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {activeTab === 'overview' && (
              <>
                {isAdmin && (
                  <>
                    {/* Edit Profile Form */}
                    <form onSubmit={handleSaveProfile} className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Chỉnh sửa hồ sơ thành viên
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                            Họ tên
                          </label>
                          <input
                            type="text"
                            value={nameInput}
                            onChange={(e) => setNameInput(e.target.value)}
                            required
                            className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-medium text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                            Ảnh đại diện (tải ảnh lên hoặc để trống)
                          </label>
                          <div className="flex items-center gap-2">
                            <label className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                              <Camera className="h-4 w-4" />
                              <span>Chọn ảnh từ thiết bị</span>
                              <input
                                type="file"
                                accept="image/*"
                                onChange={handleAvatarFile}
                                className="hidden"
                              />
                            </label>
                            {avatarInput && (
                              <button
                                type="button"
                                onClick={() => setAvatarInput('')}
                                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                Xóa ảnh
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleToggleActive}
                            disabled={isSaving}
                            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            {member.active ? (
                              <>
                                <UserX className="h-4 w-4 text-amber-600" />
                                <span>Vô hiệu hóa</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-4 w-4 text-emerald-600" />
                                <span>Kích hoạt lại</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteOpen(true)}
                            disabled={isSaving}
                            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="h-4 w-4" />
                            <span>Xóa vĩnh viễn</span>
                          </button>
                        </div>

                        <button
                          type="submit"
                          disabled={isSaving}
                          className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                        >
                          <Check className="h-4 w-4" />
                          <span>Lưu thay đổi</span>
                        </button>
                      </div>
                    </form>

                    {/* Account Link & Role Assignment */}
                    <form onSubmit={handleSaveAccountLink} className="space-y-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Link2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
                          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            Liên kết tài khoản đăng nhập & Vai trò
                          </h3>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                          <span>{linkRole === 'ADMIN' ? 'Quản trị viên (ADMIN)' : 'Thành viên (MEMBER)'}</span>
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Nhập email tài khoản thành viên đã đăng ký để liên kết với hồ sơ này. Để trống email và bấm lưu để gỡ liên kết.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <input
                          type="email"
                          value={linkEmail}
                          onChange={(e) => setLinkEmail(e.target.value)}
                          placeholder="email-thanh-vien@gmail.com"
                          className="sm:col-span-2 min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                        />
                        <select
                          value={linkRole}
                          onChange={(e) => setLinkRole(e.target.value as GroupRole)}
                          className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                        >
                          <option value="MEMBER">Thành viên (MEMBER)</option>
                          <option value="ADMIN">Quản trị viên (ADMIN)</option>
                        </select>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={isLinking}
                          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-emerald-700 bg-white dark:bg-slate-900 px-4 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          <span>{isLinking ? 'Đang cập nhật...' : 'Lưu liên kết & quyền'}</span>
                        </button>
                      </div>
                    </form>
                  </>
                )}

                {/* Financial Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Tổng phải đóng</p>
                    <p className="mt-1 text-base font-bold font-mono-num text-slate-900 dark:text-slate-100">
                      {formatVND(summary.totalObligated)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Đã đóng</p>
                    <p className="mt-1 text-base font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                      {formatVND(summary.totalPaid)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Tổng công nợ</p>
                    <p className="mt-1 text-base font-bold font-mono-num text-slate-900 dark:text-slate-100">
                      {formatVND(summary.totalDebt)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Tiền quá hạn</p>
                    <p
                      className={`mt-1 text-base font-bold font-mono-num ${
                        summary.overdueAmount > 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {formatVND(summary.overdueAmount)}
                    </p>
                  </div>
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap items-center gap-2.5">
                    {summary.totalDebt > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onQuickCollect(member.id, 'MATCH');
                        }}
                        className="flex-1 min-h-[46px] flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 whitespace-nowrap"
                      >
                        <Wallet className="h-4 w-4" />
                        <span>Thu tiền ngay ({formatVND(summary.totalDebt)})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onQuickCollect(member.id, 'LATE_FEE');
                      }}
                      className="min-h-[46px] flex-1 sm:flex-none flex items-center justify-center gap-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-sm font-bold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 whitespace-nowrap"
                    >
                      <span>Thu phạt đi trễ / bỏ buổi</span>
                    </button>
                  </div>
                )}
              </>
            )}

            {activeTab === 'matches' && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {memberMatches.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    Thành viên này chưa tham gia trận đấu nào.
                  </p>
                ) : (
                  memberMatches.map((m) => {
                    const inA = m.teamA.includes(member.id);
                    const won = (inA && m.winnerTeam === 'A') || (!inA && m.winnerTeam === 'B');
                    const ob = memberObsByMatch.get(m.id);
                    const teamANames = m.teamA.map((id) => memberMap.get(id) ?? '?').join(' & ');
                    const teamBNames = m.teamB.map((id) => memberMap.get(id) ?? '?').join(' & ');
                    return (
                      <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-mono-num">{formatDateVN(m.matchDate)}</span>
                            <span aria-hidden="true">·</span>
                            <span>Trận #{m.matchNumber}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-semibold ${
                                won
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {won ? 'Thắng' : 'Thua'}
                            </span>
                          </div>
                          <p className="mt-0.5 text-sm text-slate-900 dark:text-slate-100 truncate">
                            {teamANames} vs {teamBNames}
                          </p>
                        </div>
                        {ob && (
                          <div className="text-right shrink-0">
                            <p className="text-sm font-bold font-mono-num text-slate-900 dark:text-slate-100">
                              {formatVND(ob.amount)}
                            </p>
                            <p
                              className={`text-xs font-mono-num ${
                                ob.remainingAmount === 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {ob.remainingAmount === 0 ? 'Đã nộp' : `Còn ${formatVND(ob.remainingAmount)}`}
                            </p>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'payments' && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {memberPayments.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    Chưa có giao dịch thanh toán nào.
                  </p>
                ) : (
                  memberPayments.map((p) => {
                    const allocs = paymentAllocations.filter((a) => a.paymentId === p.id);
                    return (
                      <div key={p.id} className="py-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              <span>
                                {p.paymentType === 'LATE_FEE'
                                  ? 'Phạt đi trễ'
                                  : p.paymentType === 'ABSENT_FEE'
                                  ? 'Phạt bỏ buổi'
                                  : 'Thu tiền trận đấu'}
                              </span>
                              <span className="font-normal text-slate-500 dark:text-slate-400">
                                {' '}
                                · {formatDateTimeVN(p.paidAt)}
                              </span>
                            </p>
                            {p.note && (
                              <p className="text-xs text-slate-500 dark:text-slate-400">{p.note}</p>
                            )}
                          </div>
                          <span className="text-sm font-bold font-mono-num text-emerald-700 dark:text-emerald-400">
                            +{formatVND(p.amount)}
                          </span>
                        </div>
                        {allocs.length > 0 && (
                          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3 py-2 space-y-1 text-xs text-slate-500 dark:text-slate-400">
                            {allocs.map((a) => {
                              const ob = obligationMap.get(a.obligationId);
                              const m = ob?.matchId ? matchMap.get(ob.matchId) : undefined;
                              return (
                                <div key={a.id} className="flex justify-between">
                                  <span>
                                    {ob?.sourceType === 'LATE_FEE'
                                      ? `Khoản phạt đi trễ · Ngày ${formatDateVN(
                                          ob.occurredDate ?? ob.createdAt.slice(0, 10)
                                        )}`
                                      : ob?.sourceType === 'ABSENT_FEE'
                                      ? `Khoản phạt bỏ buổi · Ngày ${formatDateVN(
                                          ob.occurredDate ?? ob.createdAt.slice(0, 10)
                                        )}`
                                      : `Phân bổ: ${
                                          m
                                            ? `${formatDateVN(m.matchDate)} (Trận #${m.matchNumber})`
                                            : 'Khoản nợ'
                                        }`}
                                  </span>
                                  <span className="font-mono-num">{formatVND(a.allocatedAmount)}</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Xác nhận xóa thành viên"
        message={`Bạn có chắc muốn xóa vĩnh viễn "${member.name}"? Lưu ý: Hệ thống chỉ cho phép xóa nếu thành viên chưa có dữ liệu trận đấu, công nợ hoặc thanh toán.`}
        confirmLabel="Xóa thành viên"
        danger
        isBusy={isSaving}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </>
  );
};
