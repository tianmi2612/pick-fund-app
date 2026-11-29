import React, { useMemo, useState } from 'react';
import { Calendar, Edit3, Plus, Trash2, Trophy } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useToast } from '../components/ToastContext';
import { rpcDeleteMatch } from '../services/supabaseRepository';
import { AppSettings, Match, Member } from '../types/domain';
import { formatVND } from '../utils/currency';
import { formatDateVN } from '../utils/date';

interface MatchesPageProps {
  groupId: string;
  isAdmin: boolean;
  matches: Match[];
  members: Member[];
  settings: AppSettings;
  onAddMatch: () => void;
  onEditMatch: (match: Match) => void;
  onSuccessSync?: () => Promise<void>;
}

export const MatchesPage: React.FC<MatchesPageProps> = ({
  groupId,
  isAdmin,
  matches,
  members,
  settings,
  onAddMatch,
  onEditMatch,
  onSuccessSync,
}) => {
  const { showToast } = useToast();
  const [dateFilter, setDateFilter] = useState('');
  const [memberFilter, setMemberFilter] = useState('');
  const [deletingTarget, setDeletingTarget] = useState<Match | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (dateFilter && m.matchDate !== dateFilter) return false;
      if (memberFilter && !m.teamA.includes(memberFilter) && !m.teamB.includes(memberFilter)) {
        return false;
      }
      return true;
    });
  }, [matches, dateFilter, memberFilter]);

  const matchCostPerGame = settings.winnerFeePerPerson * 2 + settings.loserFeePerPerson * 2;
  const totalGenerated = filteredMatches.length * matchCostPerGame;

  // Group by date for clean visual reading
  const groupedByDate = useMemo(() => {
    const map = new Map<string, Match[]>();
    for (const m of filteredMatches) {
      const list = map.get(m.matchDate) ?? [];
      list.push(m);
      map.set(m.matchDate, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => b.localeCompare(a));
  }, [filteredMatches]);

  const handleConfirmDelete = async () => {
    if (!isAdmin || !deletingTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      await rpcDeleteMatch(groupId, deletingTarget.id);
      await onSuccessSync?.();
      showToast('Đã xóa trận đấu và cập nhật lại công nợ.', 'success');
      setDeletingTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Không thể xóa trận đấu.', 'error');
      setDeletingTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Action & Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            Quản lý trận đấu
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Đánh đôi 4 người · Thắng {formatVND(settings.winnerFeePerPerson)}/người · Thua {formatVND(settings.loserFeePerPerson)}/người
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={onAddMatch}
            className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            <span>Thêm trận mới</span>
          </button>
        )}
      </div>

      {/* Filters & Totals */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-slate-400" />
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
              aria-label="Lọc theo ngày thi đấu"
            />
          </div>
          <select
            value={memberFilter}
            onChange={(e) => setMemberFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100"
            aria-label="Lọc theo thành viên"
          >
            <option value="">Tất cả thành viên</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {(dateFilter || memberFilter) && (
            <button
              type="button"
              onClick={() => {
                setDateFilter('');
                setMemberFilter('');
              }}
              className="min-h-[40px] rounded-xl px-3 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>

        <div className="flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
          <span>
            Số trận: <strong className="font-mono-num text-slate-900 dark:text-slate-100">{filteredMatches.length}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Tổng phát sinh: <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">{formatVND(totalGenerated)}</strong>
          </span>
        </div>
      </div>

      {/* Match List */}
      {groupedByDate.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <Trophy className="h-9 w-9 text-slate-300 dark:text-slate-600 mx-auto" />
          <p className="text-base font-semibold text-slate-700 dark:text-slate-200">
            Chưa có trận đấu nào phù hợp
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Nhấn &ldquo;Thêm trận mới&rdquo; để ghi nhận kết quả và tự động tính tiền thắng/thua.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {groupedByDate.map(([dateStr, dayMatches]) => {
            const sortedDay = [...dayMatches].sort((a, b) => a.matchNumber - b.matchNumber);
            return (
              <div key={dateStr} className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                    Ngày {formatDateVN(dateStr)}
                  </h2>
                  <span className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                    {dayMatches.length} trận · {formatVND(dayMatches.length * matchCostPerGame)}
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {sortedDay.map((m) => {
                    const teamANames = `${memberMap.get(m.teamA[0]) ?? '?'} & ${memberMap.get(m.teamA[1]) ?? '?'}`;
                    const teamBNames = `${memberMap.get(m.teamB[0]) ?? '?'} & ${memberMap.get(m.teamB[1]) ?? '?'}`;

                    return (
                      <div
                        key={m.id}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                            Trận #{m.matchNumber} · Phát sinh{' '}
                            <span className="font-mono-num text-slate-900 dark:text-slate-100">
                              {formatVND(matchCostPerGame)}
                            </span>
                          </span>
                          {isAdmin && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onEditMatch(m)}
                                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                <span>Sửa</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletingTarget(m)}
                                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>Xóa</span>
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div
                            className={`rounded-xl border p-3 ${
                              m.winnerTeam === 'A'
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40'
                            }`}
                          >
                            <div className="flex items-center justify-between text-xs mb-1">
                              <span className="font-bold text-slate-700 dark:text-slate-200">Đội A</span>
                              <span
                                className={`font-semibold ${
                                  m.winnerTeam === 'A'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {m.winnerTeam === 'A'
                                  ? `Thắng · ${formatVND(settings.winnerFeePerPerson)}`
                                  : `Thua · ${formatVND(settings.loserFeePerPerson)}`}
                              </span>
                            </div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {teamANames}
                            </p>
                          </div>

                          <div
                            className={`rounded-xl border p-3 ${
                              m.winnerTeam === 'B'
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40'
                            }`}
                          >
                            <div className="flex items-center justify-between text-xs mb-1">
                              <span className="font-bold text-slate-700 dark:text-slate-200">Đội B</span>
                              <span
                                className={`font-semibold ${
                                  m.winnerTeam === 'B'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {m.winnerTeam === 'B'
                                  ? `Thắng · ${formatVND(settings.winnerFeePerPerson)}`
                                  : `Thua · ${formatVND(settings.loserFeePerPerson)}`}
                              </span>
                            </div>
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {teamBNames}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingTarget)}
        title="Xác nhận xóa trận đấu"
        message={
          deletingTarget
            ? `Bạn có chắc muốn xóa Trận #${deletingTarget.matchNumber} ngày ${formatDateVN(
                deletingTarget.matchDate
              )}? Nếu thành viên đã nộp vượt quá nghĩa vụ còn lại sau khi xóa, hệ thống sẽ chặn để bảo toàn dữ liệu tài chính.`
            : ''
        }
        confirmLabel="Xóa trận đấu"
        danger
        isBusy={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingTarget(null)}
      />
    </div>
  );
};
