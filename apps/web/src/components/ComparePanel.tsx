import { memo, useMemo, type CSSProperties } from 'react'
import { useMotionPreference } from '../animationSettings'
import type { CompareState, Player, PlayingCard } from '../store/gameStore'
import { PlayingCardView } from './PlayingCardView'
import { comparePerspective } from './comparePerspective'
import { VictoryLaurel } from './ClubMotionArtwork'
import './CompareVisuals.css'
import './CompareShowtime.css'

const ShowdownStage = memo(function ShowdownStage() {
  return <div className="showtime-stage" aria-hidden="true">
    <div className="showtime-stage-halo" />
    <div className="showtime-stage-ring showtime-stage-ring--outer" />
    <div className="showtime-stage-ring showtime-stage-ring--inner" />
    <div className="showtime-stage-wake showtime-stage-wake--gold" />
    <div className="showtime-stage-wake showtime-stage-wake--ice" />
    <svg className="showtime-stage-lines" viewBox="0 0 800 420" preserveAspectRatio="none"><path d="M0 70H190L268 148M0 350H190L268 272M800 70H610L532 148M800 350H610L532 272" /><path d="M360 10H440M360 410H440" /><path d="M400 158L442 210L400 262L358 210Z" /></svg>
  </div>
})

const VictoryBurst = memo(function VictoryBurst() {
  return <div className="showtime-victory-burst" aria-hidden="true">
    <i className="showtime-victory-column showtime-victory-column--left" /><i className="showtime-victory-column showtime-victory-column--right" />
    <i className="showtime-victory-wave" />
    {Array.from({ length: 18 }, (_, index) => <i key={index} className="showtime-victory-spark" style={{ '--spark-angle': `${index * 20 - 170}deg`, '--spark-distance': `${60 + index % 4 * 22}px`, '--spark-delay': `${index % 5 * .045}s` } as CSSProperties} />)}
  </div>
})

const EMPTY_HAND: PlayingCard[] = []
const HIDDEN_CARDS: PlayingCard[] = [0, 1, 2].map(index => ({ id: `hidden-${index}`, rank: '2', suit: 'spade', phase: 'hidden' }))

function sameCard(before?: PlayingCard, after?: PlayingCard) {
  return before === after || Boolean(before && after && before.id === after.id && before.rank === after.rank && before.suit === after.suit && before.phase === after.phase)
}

const CompareCardSlot = memo(function CompareCardSlot({ card, index, reducedMotion }: { card?: PlayingCard; index: number; reducedMotion: boolean }) {
  const displayCard = useMemo(() => card ? { ...card, phase: 'revealed' as const } : HIDDEN_CARDS[index], [card, index])
  return <div className={`showtime-card-host${card ? ' showtime-card-host--lit' : ''}`}>
    {card && !reducedMotion && <div className="showtime-card-energy" key={card.id} aria-hidden="true"><i className="showtime-card-shock" /><i className="showtime-card-footlight" /><i className="showtime-card-streak showtime-card-streak--left" /><i className="showtime-card-streak showtime-card-streak--right" /><i className="showtime-card-star" /></div>}
    <PlayingCardView card={displayCard} index={index} compact disabled prepareReveal />
  </div>
}, (before, after) => before.index === after.index && before.reducedMotion === after.reducedMotion && sameCard(before.card, after.card))

interface ComparisonSideProps {
  id: string
  name: string
  initials: string
  self: boolean
  primary: boolean
  seen: boolean
  category: string
  cards: PlayingCard[]
  winner: boolean
  loser: boolean
  ember: boolean
  finished: boolean
  reducedMotion: boolean
}

const ComparisonSide = memo(function ComparisonSide({ id, name, initials, self, primary, seen, category, cards, winner, loser, ember, finished, reducedMotion }: ComparisonSideProps) {
  const complete = cards.length === 3
  return <section className={`comparison-hand comparison-hand--${ember ? 'ember' : 'ice'} ${primary ? 'comparison-hand--primary' : ''} ${winner ? 'comparison-hand--winner' : ''} ${loser ? 'comparison-hand--loser' : ''}`} data-compare-player={id}>
    {!reducedMotion && <div className="showtime-side-energy" aria-hidden="true"><i /><i /><i /></div>}
    {winner && <>
      <span className="comparison-victory-light" aria-hidden="true" />
      {!reducedMotion && <svg className="comparison-victory-frame" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M4 24V4H24 M76 4H96V24 M96 76V96H76 M24 96H4V76" fill="none" /></svg>}
      <div className="comparison-victory-crest" aria-hidden="true"><VictoryLaurel /></div>
      {!reducedMotion && <VictoryBurst />}
      <div className="comparison-win" role="status" aria-label={`${name}获胜`}><span className="comparison-win-star" aria-hidden="true">✦</span><strong>WIN</strong><span className="comparison-win-star" aria-hidden="true">✦</span>{!reducedMotion && <i aria-hidden="true" />}</div>
    </>}
    <div className="comparison-identity"><div className={`compare-avatar ${ember ? 'compare-avatar--gold' : 'compare-avatar--blue'}`}>{initials}</div><div><strong>{self ? '你' : name}</strong><span>{seen ? '已看牌' : '闷牌'}{primary ? ' · 你的手牌' : ''}</span></div></div>
    <div className="comparison-card-row">{[0, 1, 2].map(index => <CompareCardSlot key={index} card={cards.find(candidate => candidate.id.endsWith(`-${index}`))} index={index} reducedMotion={reducedMotion} />)}</div>
    <div className="comparison-result"><span>{complete ? category : finished ? '未亮牌' : '等待亮牌'}</span>{finished && <b>{winner ? '胜出' : '落败'}</b>}</div>
  </section>
}, (before, after) => before.id === after.id && before.name === after.name && before.initials === after.initials && before.self === after.self && before.primary === after.primary && before.seen === after.seen && before.category === after.category && before.winner === after.winner && before.loser === after.loser && before.ember === after.ember && before.finished === after.finished && before.reducedMotion === after.reducedMotion && (before.cards === after.cards || before.cards.length === after.cards.length && before.cards.every((card, index) => sameCard(card, after.cards[index]))))

interface ComparePanelProps { compare: CompareState; viewerId?: string; players: Player[]; onClose: () => void }

export const ComparePanel = memo(function ComparePanel({ compare, viewerId, players, onClose }: ComparePanelProps) {
  const { spectator, sides } = comparePerspective(compare, viewerId)
  const reducedMotion = useMotionPreference()
  const progress = compare.total ? compare.revealed / compare.total : 1
  const finished = Boolean(compare.finished)
  return <div role="dialog" aria-modal="true" aria-label={compare.open ? '开牌结果' : '比牌结果'} className={`compare-modal comparison-panel comparison-panel--refined comparison-panel--showtime ${spectator ? 'comparison-panel--spectator' : 'comparison-panel--participant'}${compare.finished ? ' comparison-panel--resolved' : ''}${reducedMotion ? ' comparison-panel--simple' : ''}`}>
    {!reducedMotion && <ShowdownStage key={`${compare.initiatorId}:${compare.targetId}:${compare.open ? 'open' : 'compare'}`} />}
    <div className="compare-modal-top"><span>{compare.open ? '终局 · 开牌' : '比牌对决'}</span><span className="compare-round">{spectator ? '观战视角' : '你的对决'}</span></div>
    <div className="comparison-hands">
      {sides.map((side, sideIndex) => {
        const player = players.find((candidate) => candidate.id === side.id)
        return <ComparisonSide key={side.id} id={side.id} name={player?.name ?? '玩家'} initials={player?.initials ?? '玩'} self={side.id === viewerId} primary={!spectator && sideIndex === 0} seen={side.seen} category={side.category} cards={side.cards.length ? side.cards : EMPTY_HAND} winner={finished && compare.winnerId === side.id} loser={finished && compare.loserId === side.id} ember={side.id === compare.initiatorId} finished={finished} reducedMotion={reducedMotion} />
      })}
      <span className="comparison-vs" aria-hidden="true"><i /><strong>VS</strong><i /></span>
    </div>
    <div className="compare-progress"><span style={{ transform: `scaleX(${Math.min(1, progress)})` }}><i key={compare.revealed} /></span></div>
    <p className="compare-note">{compare.finished ? '比牌结束 · 胜负已揭晓' : '牌面依次揭晓中'}</p>
    <button type="button" className="compare-close-button" disabled={!compare.finished} onClick={onClose}>{compare.finished ? '关闭比牌结果' : '正在亮牌…'}</button>
  </div>
}, (before, after) => {
  if (before.compare !== after.compare || before.viewerId !== after.viewerId || before.onClose !== after.onClose) return false
  return [before.compare.initiatorId, before.compare.targetId].every(id => {
    const previous = before.players.find(player => player.id === id)
    const next = after.players.find(player => player.id === id)
    return previous?.name === next?.name && previous?.initials === next?.initials
  })
})
