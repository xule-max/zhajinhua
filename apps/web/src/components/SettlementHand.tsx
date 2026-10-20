import type { PlayingCard } from '../store/gameStore'
import { SuitGlyph } from './CardArtwork'

const suits = {
  spade: '黑桃',
  club: '梅花',
  heart: '红桃',
  diamond: '方块',
}

export function SettlementHand({ cards }: { cards: PlayingCard[] }) {
  return <div className="settlement-hand" aria-label="本局手牌">
    {cards.map((card) => <span key={card.id} className={`settlement-card${card.suit === 'heart' || card.suit === 'diamond' ? ' settlement-card--red' : ''}`} aria-label={`${suits[card.suit]}${card.rank}`}>
      <b>{card.rank}</b><span className="settlement-suit" aria-hidden="true"><SuitGlyph suit={card.suit} /></span>
    </span>)}
  </div>
}
