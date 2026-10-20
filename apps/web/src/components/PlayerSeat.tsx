import { motion } from 'motion/react'
import type { CSSProperties } from 'react'
import type { Player } from '../store/gameStore'
import { AnimatedNumber } from './AnimatedNumber'
import { useMotionPreference } from '../animationSettings'

interface PlayerSeatProps {
  player: Player
  isCurrent: boolean
  onCompare?: (playerId: string) => void
  dealing?: boolean
  reconnecting?: boolean
  actionNotice?: { id: number; text: string }
}

export function PlayerSeat({ player, isCurrent, onCompare, dealing = false, reconnecting = false, actionNotice }: PlayerSeatProps) {
  const reducedMotion = useMotionPreference()
  const isFolded = player.state === '已弃牌'
  const waitingNext = player.participating === false
  const offline = reconnecting || player.connected === false
  const stateClass = isFolded ? 'folded' : player.state === '已看牌' ? 'seen' : 'blind'
  return (
    <motion.div
      key={reducedMotion ? 'simple' : 'standard'}
      className={`player-seat club-table-seat player-seat--${player.seat} ${player.isSelf ? 'player-seat--self' : ''} ${isFolded ? 'player-seat--folded' : ''} ${isCurrent ? 'player-seat--current' : ''} ${actionNotice ? 'player-seat--action' : ''}`}
      data-seat-id={player.id}
      animate={{ y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.2 }}
      style={{ '--seat-accent': player.accent } as CSSProperties}
    >
      {isCurrent && !offline && <span className="club-seat-focus" aria-hidden="true" />}
      <div className="seat-identity">
        <div className="seat-avatar-wrap">
          {isCurrent && <span className="seat-turn-ring" />}
          <div className="seat-avatar club-table-avatar" data-duel-player={player.id}>
            <span>{player.initials}</span>
          </div>
        </div>
        <div className="seat-meta">
          <span className="seat-name club-table-player-name" title={player.name}>{player.name}{player.isSelf ? '（你）' : ''}</span>
          <span className={`seat-score club-table-player-score ${player.score < 0 ? 'seat-score--negative' : ''}`}><AnimatedNumber value={player.score} signed /></span>
        </div>
      </div>
      {!player.isSelf && !waitingNext && <div className="seat-hand" data-card-owner={player.id} aria-hidden="true" style={{ opacity: isFolded || dealing ? 0 : 1 }}>
        {[0, 1, 2].map((index) => <span key={index} style={{ transform: `rotate(${(index - 1) * 12}deg)` }}>♠</span>)}
      </div>}
      <div className="seat-controls">
        <span className={`seat-state club-table-player-status seat-state--${stateClass}`} role="status" aria-label={`${player.name}：${waitingNext ? '等待下局' : player.state}`}>{waitingNext ? '等待下局' : player.state}</span>
        {offline ? <span className="seat-turn-label seat-offline" role="status">{reconnecting ? '重连中' : '已离线'}</span> : actionNotice ? <motion.span key={actionNotice.id} className="seat-action-notice" role="status" title={actionNotice.text} aria-label={actionNotice.text} initial={{ opacity: 0 }} animate={{ opacity: 1 }}><span className="seat-notice-full">{actionNotice.text}</span><span className="seat-notice-short" aria-hidden="true">{actionNotice.text.split(' ')[0]}</span></motion.span> : isCurrent && <span className="seat-turn-label" title={player.isSelf ? '轮到你操作' : '正在思考'}><span className="seat-turn-full">{player.isSelf ? '轮到你了' : '思考中'}</span><span className="seat-turn-short">{player.isSelf ? '行动' : '思考'}</span></span>}
      </div>
      {!player.isSelf && !isFolded && !waitingNext && onCompare && <button type="button" className="seat-compare-hit" aria-label={`与${player.name}比牌`} onClick={() => onCompare(player.id)} />}
    </motion.div>
  )
}
