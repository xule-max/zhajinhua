import { memo } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useGameStore } from '../store/gameStore'
import { CompareDuel } from './CompareDuel'
import { ComparePanel } from './ComparePanel'

/** A separate subscription keeps reveal ticks out of the table's render tree. */
export const ComparePresentation = memo(function ComparePresentation() {
  const online = useGameStore(state => state.isOnline)
  const compare = useGameStore(state => state.compare)
  const comparing = useGameStore(state => state.isComparing)
  const duel = useGameStore(state => state.compareDuel)
  const players = useGameStore(state => state.players)
  const viewer = useGameStore(state => state.playerId)
  const close = useGameStore(state => state.finishCompare)
  if (!online) return null
  return <>
    {duel && <CompareDuel key={duel.id} initiatorId={duel.initiatorId} targetId={duel.targetId} />}
    <AnimatePresence>
      {comparing && compare && !compare.intro && <motion.div className="compare-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
        <ComparePanel compare={compare} viewerId={viewer} players={players} onClose={close} />
      </motion.div>}
    </AnimatePresence>
  </>
})
