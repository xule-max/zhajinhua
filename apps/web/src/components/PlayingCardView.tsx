import { memo, useLayoutEffect, useState } from 'react'
import { useMotionPreference } from '../animationSettings'
import type { PlayingCard, Suit } from '../store/gameStore'
import { CardBackArtwork, CardFrontArtwork } from './CardArtwork'

const suitLabel: Record<Suit, string> = {
  spade: '黑桃',
  club: '梅花',
  heart: '红桃',
  diamond: '方块',
}

interface PlayingCardViewProps {
  card: PlayingCard
  index: number
  disabled?: boolean
  compact?: boolean
  prepareReveal?: boolean
  onPeek?: (index: number) => void
}

export const PlayingCardView = memo(function PlayingCardView({ card, index, disabled, compact, prepareReveal, onPeek }: PlayingCardViewProps) {
  const reducedMotion = useMotionPreference()
  const isRevealed = card.phase === 'revealed'
  const isRed = card.suit === 'heart' || card.suit === 'diamond'
  const [flipped, setFlipped] = useState(isRevealed)
  useLayoutEffect(() => {
    if (!prepareReveal) return
    if (reducedMotion || !isRevealed) {
      setFlipped(isRevealed)
      return
    }
    // The front is mounted only after authorization. Give it a paint before
    // starting the flip, rather than doing SVG layout in the animation's first frame.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setFlipped(true)) })
    return () => cancelAnimationFrame(frame)
  }, [card.id, isRevealed, prepareReveal, reducedMotion])
  const showFront = prepareReveal ? flipped : isRevealed

  return (
    <button
      type="button"
      aria-label={isRevealed ? `${suitLabel[card.suit]}${card.rank}` : `第 ${index + 1} 张闷牌`}
      className={`playing-card ${compact ? 'playing-card--compact' : ''} ${disabled ? 'playing-card--disabled' : ''}`}
      onClick={() => onPeek?.(index)}
      disabled={disabled}
      style={{ zIndex: index + 1 }}
    >
      <span
        className="playing-card-inner"
        style={{ transform: `rotateY(${showFront ? 180 : 0}deg)`, transitionDuration: reducedMotion ? '0s' : prepareReveal ? '.52s' : undefined }}
        aria-hidden="true"
      >
        <span className="card-face card-face--back">
          <CardBackArtwork />
        </span>
        <span className={`card-face card-face--front ${isRevealed && isRed ? 'card-face--red' : ''}`}>
          {isRevealed && <CardFrontArtwork rank={card.rank} suit={card.suit} />}
        </span>
      </span>
      {!isRevealed && <span className="card-tap-hint">点击看牌</span>}
    </button>
  )
}, (before, after) => before.card.id === after.card.id && before.card.rank === after.card.rank && before.card.suit === after.card.suit && before.card.phase === after.card.phase && before.index === after.index && before.disabled === after.disabled && before.compact === after.compact && before.prepareReveal === after.prepareReveal && before.onPeek === after.onPeek)
