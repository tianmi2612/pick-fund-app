import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Check, Trophy, X } from 'lucide-react';
import { rpcCreateMatch, rpcUpdateMatch } from '../services/supabaseRepository';
import { AppSettings, Match, Member, WinnerTeam } from '../types/domain';
import { formatVND } from '../utils/currency';
import { todayVN } from '../utils/date';
import { generateId } from '../utils/id';
import { MemberAvatar } from './MemberAvatar';
import { useToast } from './ToastContext';

interface QuickMatchModalProps {
  open: boolean;
  groupId: string;
  editingMatch?: Match | null;
  members: Member[];
  existingMatches: Match[];
  settings: AppSettings;
  onSuccessSync?: () => Promise<void>;
  onClose: () => void;
}

type SlotKey = 'A1' | 'A2' | 'B1' | 'B2';

export const QuickMatchModal: React.FC<QuickMatchModalProps> = ({
  open,
  groupId,
  editingMatch,
  members,
  existingMatches,
  settings,
  onSuccessSync,
  onClose,
}) => {
  const { showToast } = useToast();

  const [matchDate, setMatchDate] = useState(todayVN());
  const [matchNumber, setMatchNumber] = useState(1);
  const [slots, setSlots] = useState<Record<SlotKey, string>>({
    A1: '',
    A2: '',
    B1: '',
    B2: '',
  });
  const [activeSlot, setActiveSlot] = useState<SlotKey>('A1');
  const [winnerTeam, setWinnerTeam] = useState<WinnerTeam>('A');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateId());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectableMembers = useMemo(() => {
    const usedIds = new Set(Object.values(slots).filter(Boolean));
    return members.filter((m) => m.active || usedIds.has(m.id));
  }, [members, slots]);

  const computeNextMatchNumber = (dateStr: string) => {
    const sameDay = existingMatches.filter((m) => m.matchDate === dateStr);
    if (sameDay.length === 0) return 1;
    return Math.max(...sameDay.map((m) => m.matchNumber)) + 1;
  };

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setIsSubmitting(false);
    setIdempotencyKey(generateId());

    if (editingMatch) {
      setMatchDate(editingMatch.matchDate);
      setMatchNumber(editingMatch.matchNumber);
      setSlots({
        A1: editingMatch.teamA[0],
        A2: editingMatch.teamA[1],
        B1: editingMatch.teamB[0],
        B2: editingMatch.teamB[1],
      });
      setWinnerTeam(editingMatch.winnerTeam);
      setActiveSlot('A1');
    } else {
      const today = todayVN();
      setMatchDate(today);
      setMatchNumber(computeNextMatchNumber(today));
      const activeList = members.filter((m) => m.active);
      // Pre-fill cleanly only if exactly 4 active members exist? Let user tap or pre-fill first 4 if <= 4?
      // Better: leave empty or auto-fill if exact 4? Leaving slots fast to tap, or if user has 4 active members, pre-select?
      // Wait: if someone wants to change partners quickly, pre-filling 4 active members makes 1-tap swap or direct win selection super fast!
      if (activeList.length === 4) {
        setSlots({
          A1: activeList[0].id,
          A2: activeList[1].id,
          B1: activeList[2].id,
          B2: activeList[3].id,
        });
      } else {
        setSlots({ A1: '', A2: '', B1: '', B2: '' });
      }
      setWinnerTeam('A');
      setActiveSlot('A1');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingMatch]);

  if (!open) return null;

  const memberMap = new Map(members.map((m) => [m.id, m]));
  const assignedIds = new Set(Object.values(slots).filter(Boolean));

  const handleDateChange = (nextDate: string) => {
    setMatchDate(nextDate);
    if (!editingMatch) {
      setMatchNumber(computeNextMatchNumber(nextDate));
    }
  };

  const handlePickMember = (memberId: string) => {
    setErrorMsg(null);
    const existingSlot = (Object.keys(slots) as SlotKey[]).find((k) => slots[k] === memberId);

    if (existingSlot === activeSlot) {
      // Unassign current slot
      setSlots((prev) => ({ ...prev, [activeSlot]: '' }));
      return;
    }

    setSlots((prev) => {
      const next = { ...prev };
      if (existingSlot) {
        // Swap cleanly with activeSlot
        next[existingSlot] = prev[activeSlot];
      }
      next[activeSlot] = memberId;
      return next;
    });

    // Auto-advance to next empty slot
    const order: SlotKey[] = ['A1', 'A2', 'B1', 'B2'];
    const currentIndex = order.indexOf(activeSlot);
    for (let offset = 1; offset <= 4; offset++) {
      const candidate = order[(currentIndex + offset) % 4];
      if (candidate !== activeSlot && (!slots[candidate] || candidate === existingSlot)) {
        setActiveSlot(candidate);
        break;
      }
    }
  };

  const handleSwapPartners = () => {
    setSlots((prev) => ({
      A1: prev.A1,
      A2: prev.B1,
      B1: prev.A2,
      B2: prev.B2,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg(null);

    if (!slots.A1 || !slots.A2 || !slots.B1 || !slots.B2) {
      setErrorMsg('Vui lòng chọn đủ 4 thành viên cho Đội A và Đội B.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        matchDate,
        matchNumber,
        teamA: [slots.A1, slots.A2] as [string, string],
        teamB: [slots.B1, slots.B2] as [string, string],
        winnerTeam,
      };
      if (editingMatch) {
        await rpcUpdateMatch(groupId, editingMatch.id, payload, idempotencyKey);
        showToast('Đã cập nhật kết quả trận đấu và tính lại công nợ.', 'success');
      } else {
        await rpcCreateMatch(groupId, payload, idempotencyKey);
        const totalMatchFee = settings.winnerFeePerPerson * 2 + settings.loserFeePerPerson * 2;
        showToast(`Đã lưu kết quả trận đấu (+${formatVND(totalMatchFee)} phát sinh).`, 'success');
      }
      await onSuccessSync?.();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể lưu trận đấu.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      setIdempotencyKey(generateId());
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderSlotButton = (slotKey: SlotKey, label: string) => {
    const memberId = slots[slotKey];
    const member = memberId ? memberMap.get(memberId) : undefined;
    const isSelected = activeSlot === slotKey;

    return (
      <button
        type="button"
        onClick={() => setActiveSlot(slotKey)}
        className={`min-h-[52px] w-full flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
          isSelected
            ? 'border-emerald-600 bg-emerald-50/80 dark:border-emerald-500 dark:bg-emerald-950/50 ring-2 ring-emerald-500/20'
            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-slate-300 dark:hover:border-slate-600'
        }`}
      >
        {member ? (
          <>
            <MemberAvatar name={member.name} avatar={member.avatar} size="sm" active={member.active} />
            <span className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
              {member.name}
            </span>
          </>
        ) : (
          <span className="text-xs font-medium text-slate-400 dark:text-slate-500">
            {label} · Chạm để chọn
          </span>
        )}
      </button>
    );
  };

  const winnerFee = settings.winnerFeePerPerson;
  const loserFee = settings.loserFeePerPerson;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="match-modal-title"
    >
      <div className="w-full max-w-xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4">
          <h2 id="match-modal-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
            {editingMatch ? 'Sửa kết quả trận đấu' : 'Ghi nhận trận đấu mới'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5">
          {errorMsg && (
            <div className="rounded-xl border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-sm font-medium text-red-800 dark:text-red-200">
              {errorMsg}
            </div>
          )}

          {/* Date & Match Number */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Ngày thi đấu
              </label>
              <input
                type="date"
                value={matchDate}
                onChange={(e) => handleDateChange(e.target.value)}
                required
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-medium text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Trận số (trong ngày)
              </label>
              <input
                type="number"
                min={1}
                step={1}
                value={matchNumber}
                onChange={(e) => setMatchNumber(Math.max(1, Number.parseInt(e.target.value || '1', 10)))}
                required
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-sm font-mono-num font-semibold text-slate-900 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Teams Slots */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Chọn 4 người chơi (Đội A vs Đội B)
              </span>
              <button
                type="button"
                onClick={handleSwapPartners}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                <span>Đổi cặp</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                  <span>Đội A</span>
                  <span className="font-mono-num text-slate-500 dark:text-slate-400">
                    {winnerTeam === 'A' ? `${formatVND(winnerFee)}/người` : `${formatVND(loserFee)}/người`}
                  </span>
                </div>
                {renderSlotButton('A1', 'Người 1 Đội A')}
                {renderSlotButton('A2', 'Người 2 Đội A')}
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                  <span>Đội B</span>
                  <span className="font-mono-num text-slate-500 dark:text-slate-400">
                    {winnerTeam === 'B' ? `${formatVND(winnerFee)}/người` : `${formatVND(loserFee)}/người`}
                  </span>
                </div>
                {renderSlotButton('B1', 'Người 1 Đội B')}
                {renderSlotButton('B2', 'Người 2 Đội B')}
              </div>
            </div>
          </div>

          {/* Fast Member Picker Grid */}
          <div>
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">
              Chạm thành viên để gán vào ô đang chọn ({activeSlot === 'A1' ? 'Đội A - Người 1' : activeSlot === 'A2' ? 'Đội A - Người 2' : activeSlot === 'B1' ? 'Đội B - Người 1' : 'Đội B - Người 2'})
            </p>
            {selectableMembers.length < 4 ? (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Cần tối thiểu 4 thành viên đang hoạt động để lập trận đánh đôi.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {selectableMembers.map((m) => {
                  const slotFound = (Object.keys(slots) as SlotKey[]).find((k) => slots[k] === m.id);
                  const isAssigned = assignedIds.has(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handlePickMember(m.id)}
                      className={`min-h-[44px] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                        isAssigned
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/60 dark:text-emerald-100'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span className="truncate">{m.name}</span>
                      {slotFound && (
                        <span className="shrink-0 font-mono-num text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                          {slotFound.startsWith('A') ? 'A' : 'B'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Winner Selection */}
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">
              Đội thắng trận
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setWinnerTeam('A')}
                className={`min-h-[54px] flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition-colors ${
                  winnerTeam === 'A'
                    ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <Trophy className="h-4 w-4 shrink-0" />
                <span>Đội A thắng</span>
              </button>
              <button
                type="button"
                onClick={() => setWinnerTeam('B')}
                className={`min-h-[54px] flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition-colors ${
                  winnerTeam === 'B'
                    ? 'border-emerald-700 bg-emerald-700 text-white shadow-sm'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <Trophy className="h-4 w-4 shrink-0" />
                <span>Đội B thắng</span>
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
              Đội thắng nộp {formatVND(winnerFee)}/người · Đội thua nộp {formatVND(loserFee)}/người · Tổng trận: {formatVND(winnerFee * 2 + loserFee * 2)}
            </p>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-[46px] inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-6 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Check className="h-4 w-4" />
              <span>{isSubmitting ? 'Đang lưu...' : 'Lưu kết quả'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
