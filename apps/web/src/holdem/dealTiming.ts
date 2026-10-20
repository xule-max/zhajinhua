/** Shared by the compositor flights and presentation queue; contains no card values. */
export const HOLE_CARD_FLIGHT_MS = 400
export const HOLE_CARD_INTERVAL_MS = 85
export const BOARD_CARD_FLIGHT_MS = 440
export const BOARD_CARD_INTERVAL_MS = 190
export const BOARD_CARD_FLIP_MS = 620
export const DEAL_SETTLE_MS = 40
export const SIMPLE_CARD_ARRIVAL_MS = 180

export interface HoldemCardArrival {
  index: number
  launchMs: number
  arrivalMs: number
  playerId?: string
}

export function holdemHoleCardSchedule(playerIds: readonly string[], reduced = false): HoldemCardArrival[] {
  const players = [...new Set(playerIds)].slice(0, 6)
  return [0, 1].flatMap(index => players.map((playerId, seat) => {
    const launchMs = reduced ? 0 : (index * players.length + seat) * HOLE_CARD_INTERVAL_MS
    return { playerId, index, launchMs, arrivalMs: reduced ? SIMPLE_CARD_ARRIVAL_MS : launchMs + HOLE_CARD_FLIGHT_MS }
  }))
}

export function holdemBoardCardSchedule(indices: readonly number[], reduced = false): HoldemCardArrival[] {
  return [...new Set(indices)].filter(index => Number.isInteger(index) && index >= 0 && index < 5).sort((a, b) => a - b).map((index, order) => {
    const launchMs = reduced ? 0 : order * BOARD_CARD_INTERVAL_MS
    return { index, launchMs, arrivalMs: reduced ? SIMPLE_CARD_ARRIVAL_MS : launchMs + BOARD_CARD_FLIGHT_MS }
  })
}

export function holdemDealDuration(playerCount: number, reduced = false): number {
  const count = Math.max(0, Math.min(6, Math.floor(playerCount)))
  return count ? (reduced ? SIMPLE_CARD_ARRIVAL_MS : (count * 2 - 1) * HOLE_CARD_INTERVAL_MS + HOLE_CARD_FLIGHT_MS) + DEAL_SETTLE_MS : 0
}

/** Flight completion only. Public-card flips can continue for BOARD_CARD_FLIP_MS. */
export function holdemBoardDuration(indices: readonly number[], reduced = false): number {
  const cards = holdemBoardCardSchedule(indices, reduced)
  return cards.length ? cards[cards.length - 1].arrivalMs + DEAL_SETTLE_MS : 0
}
