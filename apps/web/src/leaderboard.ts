export interface RankingPlayer {
  id: string
  name: string
  score: number
  connected?: boolean
  isSelf?: boolean
}

/** Equal scores share a rank; their original seat order is retained. */
export function rankPlayers<T extends RankingPlayer>(players: readonly T[]): Array<T & { rank: number }> {
  const sorted = players
    .map((player, index) => ({ player, index }))
    .sort((a, b) => b.player.score - a.player.score || a.index - b.index)
  let rank = 0
  return sorted.map(({ player }, index) => {
    if (index === 0 || player.score !== sorted[index - 1].player.score) rank = index + 1
    return { ...player, rank }
  })
}
