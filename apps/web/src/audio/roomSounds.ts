import type { RoomStateEvent } from '@zhajinhua/shared'
import type { SoundEvent } from './sound'

export function roomSounds(previous: RoomStateEvent | undefined, next: RoomStateEvent, viewerId?: string): SoundEvent[] {
  if (!previous || previous.roomId !== next.roomId || !next.round) return []
  const sounds: SoundEvent[] = []
  const before = previous.round
  const after = next.round
  if (next.status === 'active' && previous.status !== 'active') return ['round-start']
  if (!before || previous.status !== 'active') return []
  if (after.players.some((player) => player.id !== viewerId && player.hasViewedAll && !before.players.find((old) => old.id === player.id)?.hasViewedAll)) sounds.push('card-peek')
  if (after.comparePending && !before.comparePending) sounds.push('compare-start', 'compare-duel')
  if (!after.comparePending && !before.comparePending) {
    if (after.players.some((player) => player.folded && !before.players.find((old) => old.id === player.id)?.folded)) sounds.push('fold')
    if (after.players.some((player) => player.contribution > (before.players.find((old) => old.id === player.id)?.contribution ?? player.contribution))) {
      sounds.push(after.baseBet > before.baseBet ? 'raise' : 'follow')
    }
  }
  if (next.status === 'finished') {
    const showdown = before.comparePending && after.lastCompare?.open ? after.lastCompare : undefined
    if (showdown) {
      sounds.push(viewerId === showdown.winnerId ? 'compare-win' : viewerId === showdown.loserId ? 'compare-lose' : 'round-win')
    } else if (after.winnerId === viewerId) sounds.push('round-win')
  }
  return sounds
}
