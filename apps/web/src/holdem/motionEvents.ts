import type { HoldemRoomState } from '@zhajinhua/shared'

export interface HoldemTransition {
  newHand: boolean
  bets: Array<{ id: string; amount: number; allIn?: boolean }>
  folds: string[]
  boardAdded: number
  finished: boolean
}

/** The engine orders tied winners clockwise for its odd-chip rule. */
export function holdemPayoutTransfers(pots: NonNullable<HoldemRoomState['round']>['pots']): Array<Array<{ id: string; amount: number }>> {
  return pots.filter(pot => Number.isSafeInteger(pot.amount) && pot.amount > 0 && pot.winnerIds.length > 0).map(pot => {
    const share = Math.floor(pot.amount / pot.winnerIds.length)
    const remainder = pot.amount % pot.winnerIds.length
    return pot.winnerIds.map((id, index) => ({ id, amount: share + (index < remainder ? 1 : 0) }))
  })
}

/** One visual award per recipient, after each pot's odd chips are assigned. */
export function holdemPayoutRecipients(pots: NonNullable<HoldemRoomState['round']>['pots']): Array<{ id: string; amount: number }> {
  const recipients = new Map<string, number>()
  for (const transfers of holdemPayoutTransfers(pots)) for (const transfer of transfers) {
    recipients.set(transfer.id, (recipients.get(transfer.id) ?? 0) + transfer.amount)
  }
  return [...recipients].map(([id, amount]) => ({ id, amount }))
}

/** Public-state changes only; presentation never needs another player's hole cards. */
export function describeHoldemTransition(previous?: HoldemRoomState, next?: HoldemRoomState): HoldemTransition {
  const transition: HoldemTransition = { newHand: false, bets: [], folds: [], boardAdded: 0, finished: false }
  if (!previous || !next?.round || previous.roomId !== next.roomId || next.revision <= previous.revision) return transition

  // Very short blinds can run out the board inside startRound itself. A live
  // waiting -> finished transition still deals; an initial resume does not.
  const newHand = (next.status === 'active' || next.status === 'finished') && (previous.status === 'waiting' || next.roundNumber > previous.roundNumber)
  if (newHand) {
    transition.newHand = true
    transition.boardAdded = next.round.board.length
    transition.finished = next.status === 'finished'
    transition.bets = next.round.players
      .filter(player => player.contribution > 0)
      .map(player => ({ id: player.id, amount: player.contribution, ...(player.allIn ? { allIn: true } : {}) }))
    return transition
  }

  if (!previous.round || previous.status !== 'active' || next.roundNumber !== previous.roundNumber) return transition
  const oldPlayers = new Map(previous.round.players.map(player => [player.id, player]))
  for (const player of next.round.players) {
    const before = oldPlayers.get(player.id)
    if (!before) continue
    // Street wagers reset when the street advances; total contribution does not.
    const amount = player.contribution - before.contribution
    if (amount > 0) transition.bets.push({ id: player.id, amount, ...(player.allIn ? { allIn: true } : {}) })
    if (player.folded && !before.folded) transition.folds.push(player.id)
  }
  transition.boardAdded = Math.max(0, next.round.board.length - previous.round.board.length)
  transition.finished = next.status === 'finished'
  return transition
}
