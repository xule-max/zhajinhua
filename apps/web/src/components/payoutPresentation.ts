export interface RoundPresentationSnapshot {
  roomId?: string
  round: number
  status: 'waiting' | 'active' | 'finished'
  inRoom: boolean
  connected: boolean
  resumeEpoch: number
  pot: number
  winnerId?: string
  players: Array<{ id: string; score: number; roundDelta?: number }>
}

export interface PayoutPresentation {
  id: string
  roomId: string
  round: number
  resumeEpoch: number
  winnerId: string
  pot: number
  netScore: number
  scoreBefore: number
  arrived?: boolean
}

/** Only animate a finish observed live in this room, never a restored snapshot. */
export function createPayoutPresentation(previous: RoundPresentationSnapshot, next: RoundPresentationSnapshot): PayoutPresentation | undefined {
  if (!previous.inRoom || !next.inRoom || !previous.connected || !next.connected || !next.roomId ||
    previous.roomId !== next.roomId || previous.round !== next.round || previous.resumeEpoch !== next.resumeEpoch ||
    previous.status !== 'active' || next.status !== 'finished' || !next.winnerId || previous.pot <= 0) return
  const winner = next.players.find((player) => player.id === next.winnerId)
  if (!winner) return
  return {
    id: `${next.roomId}-${next.round}`,
    roomId: next.roomId,
    round: next.round,
    resumeEpoch: next.resumeEpoch,
    winnerId: winner.id,
    pot: previous.pot,
    netScore: winner.roundDelta ?? winner.score - (previous.players.find((player) => player.id === winner.id)?.score ?? winner.score),
    scoreBefore: winner.score - previous.pot,
  }
}

export function canKeepPayout(payout: PayoutPresentation, snapshot: RoundPresentationSnapshot): boolean {
  return snapshot.inRoom && snapshot.connected && snapshot.status === 'finished' &&
    payout.roomId === snapshot.roomId && payout.round === snapshot.round && payout.resumeEpoch === snapshot.resumeEpoch &&
    snapshot.players.some((player) => player.id === payout.winnerId)
}
