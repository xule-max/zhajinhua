import type { GameState } from '../store/gameStore'

/** Hold only the obscured table view. Live game state and the modal keep updating. */
export function createTablePresentationSelector() {
  let previous: GameState | undefined
  return (state: GameState): GameState => {
    if (state.isOnline && state.isComparing && previous?.isComparing && state.compare && previous.compare
      && state.inRoom === previous.inRoom && state.roomId === previous.roomId && state.round === previous.round
      && state.playerId === previous.playerId && state.playMode === previous.playMode
      && state.connectionStatus === previous.connectionStatus && state.resumeEpoch === previous.resumeEpoch
      && state.compare.initiatorId === previous.compare.initiatorId && state.compare.targetId === previous.compare.targetId
      && state.compare.open === previous.compare.open && state.compare.intro === previous.compare.intro) return previous
    previous = state
    return state
  }
}
