import { AppSettings, Match, Obligation, WinnerTeam } from '../types/domain';
import { isValidDateStr, nowISO } from '../utils/date';
import { generateId } from '../utils/id';

export interface MatchInput {
  matchDate: string;
  matchNumber: number;
  teamA: [string, string];
  teamB: [string, string];
  winnerTeam: WinnerTeam;
}

export function validateMatchInput(input: MatchInput): void {
  if (!isValidDateStr(input.matchDate)) {
    throw new Error('Ngày thi đấu không hợp lệ.');
  }
  if (!Number.isSafeInteger(input.matchNumber) || input.matchNumber < 1) {
    throw new Error('Số thứ tự trận trong ngày phải là số nguyên lớn hơn hoặc bằng 1.');
  }
  const players = [...input.teamA, ...input.teamB];
  if (players.some((id) => !id || typeof id !== 'string')) {
    throw new Error('Vui lòng chọn đủ 4 thành viên cho cả hai đội.');
  }
  if (new Set(players).size !== 4) {
    throw new Error('Bốn người chơi trong một trận đấu phải khác nhau, không thể chọn trùng.');
  }
  if (input.winnerTeam !== 'A' && input.winnerTeam !== 'B') {
    throw new Error('Vui lòng chọn đội thắng (Đội A hoặc Đội B).');
  }
}

export function buildMatchObligations(
  match: Match,
  settings: Pick<AppSettings, 'winnerFeePerPerson' | 'loserFeePerPerson'>,
  existingObligationsForMatch: Obligation[] = []
): Obligation[] {
  const existingByMember = new Map<string, Obligation>();
  for (const ob of existingObligationsForMatch) {
    existingByMember.set(ob.memberId, ob);
  }

  const timestamp = nowISO();
  const teamAFee = match.winnerTeam === 'A' ? settings.winnerFeePerPerson : settings.loserFeePerPerson;
  const teamBFee = match.winnerTeam === 'B' ? settings.winnerFeePerPerson : settings.loserFeePerPerson;

  const entries: Array<{ memberId: string; amount: number }> = [
    { memberId: match.teamA[0], amount: teamAFee },
    { memberId: match.teamA[1], amount: teamAFee },
    { memberId: match.teamB[0], amount: teamBFee },
    { memberId: match.teamB[1], amount: teamBFee },
  ];

  return entries.map(({ memberId, amount }) => {
    const existing = existingByMember.get(memberId);
    if (existing) {
      return {
        ...existing,
        amount,
        remainingAmount: amount,
      };
    }
    return {
      id: generateId(),
      matchId: match.id,
      memberId,
      amount,
      remainingAmount: amount,
      createdAt: timestamp,
    };
  });
}
