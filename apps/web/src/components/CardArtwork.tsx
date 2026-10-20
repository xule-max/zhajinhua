import { memo, useId } from 'react'
import type { CardRank, Suit } from '../store/gameStore'

/** Vector suits keep the same shape on phones and desktops, without emoji fonts. */
export function SuitGlyph({ suit }: { suit: Suit }) {
  return <svg className="card-suit-glyph" viewBox="0 0 32 32" aria-hidden="true" focusable="false" fill="currentColor">
    {suit === 'heart' && <path d="M16 29C13 25 3 18 3 10C3 2 12 1 16 8C20 1 29 2 29 10C29 18 19 25 16 29Z" />}
    {suit === 'diamond' && <path d="M16 1L29 16L16 31L3 16Z" />}
    {suit === 'spade' && <path d="M16 1C12 7 3 13 3 20C3 27 11 29 15 23C15 27 13 29 10 31H22C19 29 17 27 17 23C21 29 29 27 29 20C29 13 20 7 16 1Z" />}
    {suit === 'club' && <><circle cx="16" cy="9" r="7" /><circle cx="8" cy="20" r="7" /><circle cx="24" cy="20" r="7" /><path d="M13 15H19L17 23C17 27 19 29 22 31H10C13 29 15 27 15 23Z" /></>}
  </svg>
}

const paired = (rows: number[]) => rows.flatMap(y => [[25, y], [75, y]])
const pipPositions: Record<string, number[][]> = {
  '2': [[50, 0], [50, 100]],
  '3': [[50, 0], [50, 50], [50, 100]],
  '4': paired([0, 100]),
  '5': [...paired([0, 100]), [50, 50]],
  '6': paired([0, 50, 100]),
  '7': [...paired([0, 50, 100]), [50, 25]],
  '8': [...paired([0, 50, 100]), [50, 25], [50, 75]],
  '9': [...paired([0, 100 / 3, 200 / 3, 100]), [50, 50]],
  '10': [...paired([0, 100 / 3, 200 / 3, 100]), [50, 100 / 6], [50, 500 / 6]],
}

function CardCorner({ rank, suit, bottom = false }: { rank: CardRank; suit: Suit; bottom?: boolean }) {
  return <span className={`card-corner card-corner--${bottom ? 'bottom' : 'top'}`}>
    <span className="card-rank">{rank}</span>
    <span className="card-suit"><SuitGlyph suit={suit} /></span>
  </span>
}

export const CardFrontArtwork = memo(function CardFrontArtwork({ rank, suit }: { rank: CardRank; suit: Suit }) {
  const pips = pipPositions[rank]
  const court = rank === 'J' || rank === 'Q' || rank === 'K'
  const pipId = `card-pip-${useId().replace(/:/g, '')}`
  const pipSize = rank === '10' ? 21 : 24
  return <>
    <CardCorner rank={rank} suit={suit} />
    <span className={`card-artwork${court ? ' card-artwork--court' : rank === 'A' ? ' card-artwork--ace' : ''}`}>
      {pips && <svg className={`card-pips${rank === '10' ? ' card-pips--dense' : ''}`} viewBox="0 0 100 100" aria-hidden="true" style={{ overflow: 'visible' }}>
        <defs><symbol id={pipId} viewBox="0 0 32 32"><SuitGlyph suit={suit} /></symbol></defs>
        {pips.map(([x, y], index) => <use key={index} href={`#${pipId}`} x={x - pipSize / 2} y={y - pipSize / 2} width={pipSize} height={pipSize} transform={y > 50 ? `rotate(180 ${x} ${y})` : undefined} />)}
      </svg>}
      {court ? <span className="card-court">
        <svg className="card-court-crown" viewBox="0 0 40 20" fill="none" aria-hidden="true">
          {rank === 'K' ? <><path d="M5 4L12 9L20 2L28 9L35 4L31 16H9Z" fill="currentColor" fillOpacity=".16" stroke="currentColor" strokeWidth="1.6" /><path d="M9 19H31M20 8V13" stroke="currentColor" strokeWidth="1.3" /></>
            : rank === 'Q' ? <><path d="M20 1L25 8L20 15L15 8Z" fill="currentColor" fillOpacity=".2" stroke="currentColor" strokeWidth="1.5" /><path d="M7 8C8 15 13 18 20 18C27 18 32 15 33 8M11 8L15 13M29 8L25 13" stroke="currentColor" strokeWidth="1.5" /></>
            : <><path d="M20 1L24 9L20 14L16 9Z" fill="currentColor" fillOpacity=".2" stroke="currentColor" strokeWidth="1.5" /><path d="M10 14H30M20 14V19M16 19H24" stroke="currentColor" strokeWidth="1.5" /></>}
        </svg>
        <b>{rank}</b><SuitGlyph suit={suit} />
      </span> : <span className="card-emblem"><SuitGlyph suit={suit} /></span>}
    </span>
    <CardCorner rank={rank} suit={suit} bottom />
  </>
})

export const CardBackArtwork = memo(function CardBackArtwork() {
  return <><span className="card-back-pattern" /><span className="card-back-mark"><SuitGlyph suit="spade" /></span></>
})
