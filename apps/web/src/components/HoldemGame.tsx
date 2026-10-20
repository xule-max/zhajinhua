import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { motion } from 'motion/react'
import type { Card, HoldemAction, HoldemRoomState, HoldemRoundPlayer, HoldemSeatPlayer } from '@zhajinhua/shared'
import { useHoldemStore } from '../store/holdemStore'
import type { PlayingCard } from '../store/gameStore'
import { useMotionPreference } from '../animationSettings'
import { getEffectsMuted, getMusicMuted, subscribeSound, toggleEffectsMuted, toggleMusicMuted } from '../audio/sound'
import { PlayingCardView } from './PlayingCardView'
import { AnimatedNumber } from './AnimatedNumber'
import { AudioVolumeControls } from './AudioVolumeControls'
import { MotionSettingsControls } from './MotionSettingsControls'
import { TableSheet } from './TableSheet'
import { RankingSheet } from './RankingSheet'
import { RoomStartControls } from './RoomStartControls'
import { RoomInvite } from './RoomInvite'
import { RenameControl } from './RenamePlayer'
import { HoldemTableMotion } from './HoldemTableMotion'
import { useHoldemPresentation } from './useHoldemPresentation'
import { ClubMark, TableSignature } from './ClubVisuals'
import { GameLobby } from './GameLobby'
import { ClubRoomHeading, ClubRoomLayout, ClubTableHeader } from './ClubRoomLayout'
import './HoldemGame.css'

interface HoldemGameProps { onBack: () => void; playerName: string; onPlayerNameChange: (name: string) => void; initialJoinCode?: string }
type SeatPosition = 'bottom' | 'top' | 'left' | 'right' | 'upper-left' | 'upper-right'
const positions: Record<number, SeatPosition[]> = {
  1: ['bottom'], 2: ['bottom', 'top'], 3: ['bottom', 'upper-left', 'upper-right'],
  4: ['bottom', 'left', 'top', 'right'], 5: ['bottom', 'left', 'upper-left', 'upper-right', 'right'],
  6: ['bottom', 'left', 'upper-left', 'top', 'upper-right', 'right'],
}
const streets = { preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌', showdown: '摊牌' }
const rankLabels: Record<number, PlayingCard['rank']> = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: '10', 9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2' }
const suitMap = { spades: 'spade', clubs: 'club', hearts: 'heart', diamonds: 'diamond' } as const

function displayCard(card: Card | undefined, id: string, visible: boolean): PlayingCard {
  return { id, suit: card ? suitMap[card.suit] : 'spade', rank: card ? rankLabels[card.rank] : 'A', phase: card && visible ? 'revealed' : 'hidden' }
}

function HoldemCards({ cards, count = 2, visible = true, className = '', ownerId, dealtCount = count }: { cards?: Card[]; count?: number; visible?: boolean; className?: string; ownerId?: string; dealtCount?: number }) {
  return <div className={`holdem-cards ${className}`} data-holdem-cards={ownerId}>{Array.from({ length: count }, (_, index) => <span className="holdem-card-target" key={index} data-holdem-card-index={index} data-holdem-card-arrived={index < dealtCount} style={{ visibility: index < dealtCount ? undefined : 'hidden' }}><PlayingCardView card={displayCard(cards?.[index], `holdem-${index}`, visible && index < dealtCount)} index={index} compact disabled prepareReveal /></span>)}</div>
}

function Confirmation({ title, text, confirmLabel, disabled, onCancel, onConfirm }: { title: string; text: string; confirmLabel: string; disabled: boolean; onCancel: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { dialog.current?.showModal(); cancelButton.current?.focus() }, [])
  return <dialog ref={dialog} className="holdem-confirm" aria-labelledby="holdem-confirm-title" onCancel={onCancel}>
    <h2 id="holdem-confirm-title">{title}</h2><p>{text}</p>
    <div className="holdem-confirm-actions"><button ref={cancelButton} type="button" className="holdem-button" onClick={onCancel}>取消</button><button type="button" className="holdem-button holdem-button--gold" disabled={disabled} onClick={onConfirm}>{confirmLabel}</button></div>
  </dialog>
}

function RaiseDialog({ to, min, max, current, bet, valid, canAllIn, onChange, onCancel, onAllIn, onSubmit }: { to: string; min: number; max: number; current: number; bet: boolean; valid: boolean; canAllIn: boolean; onChange: (value: string) => void; onCancel: () => void; onAllIn: () => void; onSubmit: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  const additional = Number(to) - current
  return <dialog ref={dialog} className="holdem-confirm" aria-labelledby="holdem-raise-title" onCancel={onCancel}><h2 id="holdem-raise-title">{bet ? '下注' : '加注'}</h2><p>本街累计下注到该金额</p><form onSubmit={(event) => { event.preventDefault(); if (valid) onSubmit() }}><label className="holdem-field">目标金额<input type="number" inputMode="numeric" min={min} max={max} step={1} value={to} onChange={(event) => onChange(event.target.value)} autoFocus /></label><small className="holdem-menu-note">最少 {min} · 最多 {max} · 再投入 {Number.isFinite(additional) ? Math.max(0, additional) : '—'}</small><div className="holdem-raise-presets"><button type="button" className="holdem-button" onClick={() => onChange(String(min))}>最小加注</button>{canAllIn && <button type="button" className="holdem-button" onClick={onAllIn}>全下确认</button>}</div><div className="holdem-confirm-actions"><button type="button" className="holdem-button" onClick={onCancel}>取消</button><button className="holdem-button holdem-button--gold" disabled={!valid}>确认投入</button></div></form></dialog>
}

function Seat({ player, roundPlayer, position, room, isSelf = false, showCards, showWinner, presentingSettlement, reduced, dealtCount, foldPending, stack }: { player: HoldemSeatPlayer; roundPlayer?: HoldemRoundPlayer; position: SeatPosition; room: HoldemRoomState; isSelf?: boolean; showCards: boolean; showWinner: boolean; presentingSettlement: boolean; reduced: boolean; dealtCount: number; foldPending: boolean; stack?: number }) {
  const round = room.round
  const isCurrent = room.status === 'active' && round?.currentPlayerId === player.id
  const winner = room.status === 'finished' && showWinner && round?.winnerIds.includes(player.id)
  const displayStack = stack ?? (roundPlayer ? roundPlayer.stack - (presentingSettlement ? roundPlayer.payout ?? 0 : 0) : player.stack)
  const status = roundPlayer?.folded ? '已弃牌' : roundPlayer?.allIn ? 'ALL IN' : !roundPlayer && player.stack === 0 ? '筹码用完' : room.status === 'waiting' ? player.ready ? '已准备' : '待准备' : !roundPlayer ? '等待下一手' : winner ? '获胜' : isCurrent ? '行动中' : '在局中'
  return <div className={`holdem-seat club-table-seat holdem-seat--${position}${isCurrent ? ' holdem-seat--current' : ''}${roundPlayer?.folded ? ' holdem-seat--folded' : ''}${roundPlayer?.allIn ? ' holdem-seat--allin' : ''}${winner ? ' holdem-seat--winner' : ''}${isSelf ? ' holdem-seat--self' : ''}`} data-holdem-player={player.id}>
    <div className="holdem-seat-identity"><span className="holdem-avatar club-table-avatar"><span>{player.name.slice(0, 1)}</span></span><div className="holdem-seat-name"><b className="club-table-player-name" title={player.name}>{player.name}{isSelf ? '（你）' : ''}</b><span className="club-table-player-score"><i className="holdem-chip-icon" aria-hidden="true" /><AnimatedNumber value={displayStack} /> <small>筹码</small></span></div></div>
    <div className="holdem-seat-badges">{round && player.seat === round.buttonSeat && <span className="holdem-position-mark" title="庄位">D</span>}{round?.smallBlindId === player.id && <span className="holdem-position-mark">SB</span>}{round?.bigBlindId === player.id && <span className="holdem-position-mark">BB</span>}<span className="holdem-seat-status club-table-player-status">{status}</span>{player.connected === false && <span className="holdem-offline">离线</span>}</div>
    {roundPlayer && <span className="holdem-seat-bet"><span>本街</span> <b>{roundPlayer.streetBet}</b></span>}
    {!isSelf && roundPlayer && <motion.div key={`${room.roomId}-${room.roundNumber}`} className="holdem-seat-hole" initial={false} animate={{ opacity: roundPlayer.folded && !foldPending ? 0 : 1, scale: roundPlayer.folded && !foldPending ? 0.8 : 1 }} transition={{ duration: reduced ? 0 : 0.15 }}>
      <HoldemCards cards={roundPlayer.cards} visible={showCards} ownerId={player.id} dealtCount={dealtCount} />
    </motion.div>}
    {winner && <span className="holdem-win">WIN</span>}
  </div>
}

export function HoldemGame({ onBack, playerName, onPlayerNameChange, initialJoinCode = '' }: HoldemGameProps) {
  const { state, playerId, playMode, connectionStatus, presentationEpoch, pending, error, notice, connect, createRoom, joinRoom, startSolo, ready, start, action, rebuy, rename, leave, reset, handoverStart, claimStart } = useHoldemStore()
  const reduced = useMotionPreference()
  const effectsMuted = useSyncExternalStore(subscribeSound, getEffectsMuted, () => false)
  const musicMuted = useSyncExternalStore(subscribeSound, getMusicMuted, () => false)
  const [joinCode, setJoinCode] = useState(initialJoinCode)
  const [localError, setLocalError] = useState<string>()
  const [raiseTo, setRaiseTo] = useState('')
  const [showRaise, setShowRaise] = useState(false)
  const [confirm, setConfirm] = useState<'fold' | 'all-in' | 'leave' | 'reset'>()
  const round = state?.round
  const self = state?.players.find((player) => player.id === playerId)
  const selfRound = round?.players.find((player) => player.id === playerId)
  const legal = round?.legalActions
  const isSolo = playMode === 'solo'
  const connected = isSolo || connectionStatus === 'connected'
  const locked = pending || !connected
  const isHost = state?.hostId === playerId
  const roundKey = `${state?.roomId}-${state?.roundNumber}`
  const presentation = useHoldemPresentation(state, playerId, connected, isSolo, reduced, presentationEpoch)
  const { presentedBoard, presentingSettlement, showSettlement, displayPot } = presentation
  const displayShowdownCards = presentation.showShowdownCards
  const displaySelfStack = presentation.displayStacks[playerId ?? ''] ?? self?.stack ?? 0
  const canAct = Boolean(state?.status === 'active' && round?.currentPlayerId === playerId && legal && !locked && !presentation.busy)

  useEffect(() => { connect() }, [connect])
  useEffect(() => { setRaiseTo(String(legal?.minRaiseTo ?? '')); setShowRaise(false); setConfirm((current) => current === 'leave' || current === 'reset' ? current : undefined) }, [roundKey, round?.street, round?.currentPlayerId, legal?.minRaiseTo])
  useEffect(() => { if (!connected) { setConfirm(undefined); setShowRaise(false) } }, [connected])

  const run = (task: () => Promise<void>) => { setLocalError(undefined); void task().catch((failure: unknown) => setLocalError(failure instanceof Error ? failure.message : '操作失败，请重试')) }
  const submit = (next: HoldemAction) => { if (!canAct) return; setConfirm(undefined); setShowRaise(false); run(() => action(next)) }
  const raisedAmount = Number(raiseTo)
  const validRaise = Boolean(legal?.canRaise && Number.isSafeInteger(raisedAmount) && raisedAmount >= legal.minRaiseTo && raisedAmount <= legal.maxRaiseTo)
  const feedback = localError ?? error
  const settings = state?.settings
  const sortedPlayers = [...(state?.players ?? [])].sort((a, b) => a.seat - b.seat)
  const viewerIndex = Math.max(0, sortedPlayers.findIndex((player) => player.id === playerId))
  const ordered = [...sortedPlayers.slice(viewerIndex), ...sortedPlayers.slice(0, viewerIndex)]
  const rankingPlayers = sortedPlayers.map(player => {
    const participant = round?.players.find(candidate => candidate.id === player.id)
    const totalBuyIn = player.totalBuyIn ?? settings?.initialStack ?? 2000
    const net = state?.status === 'active' && participant ? participant.startStack - totalBuyIn : player.stack - totalBuyIn
    return {
      id: player.id, name: player.name, connected: player.connected, isSelf: player.id === playerId,
      score: net - (presentingSettlement ? participant?.roundDelta ?? 0 : 0),
    }
  })
  const survivors = state?.players.filter((player) => player.stack > 0 && player.connected) ?? []
  const waitingReady = survivors.filter(player => !player.ready)
  const needsChips = state?.status === 'finished' && self?.stack === 0
  const canStart = isSolo ? Boolean(self && self.stack > 0) : survivors.length >= 2 && survivors.every(player => player.ready && player.connected)
  const connectionLabel = isSolo ? '单机' : connected ? '在线' : connectionStatus === 'connecting' ? '连接中' : '重连中'
  const roomStatusMessage = feedback ?? (!connected ? '连接中断，正在恢复原房间…' : pending ? '正在确认操作…' : isSolo ? '可以开始下一手，累计输赢继续保留。' : survivors.length < 2 ? '等待至少两位玩家在线、有筹码并准备' : waitingReady.length ? `等待 ${waitingReady.map(player => player.name).join('、')} 准备` : isHost ? `玩家已准备，可以开始${showSettlement ? '下一手' : '游戏'}。` : `等待 ${state?.players.find(player => player.id === (state.starterId ?? state.hostId))?.name ?? '开局玩家'} 开始${showSettlement ? '下一手' : '游戏'}`)
  const settingsControls = <>
    <div className="sound-controls" aria-label="声音设置">{state && <RenameControl currentName={self?.name ?? playerName} disabled={locked} onRename={rename} />}<button type="button" className="sound-toggle" aria-label={effectsMuted ? '开启音效' : '关闭音效'} aria-pressed={!effectsMuted} onClick={toggleEffectsMuted}>音效 <span>{effectsMuted ? '关' : '开'}</span></button><button type="button" className="sound-toggle" aria-label={musicMuted ? '开启背景音乐' : '关闭背景音乐'} aria-pressed={!musicMuted} onClick={toggleMusicMuted}>BGM <span>{musicMuted ? '关' : '开'}</span></button></div>
    <AudioVolumeControls /><MotionSettingsControls />
  </>
  const roomMenu = <TableSheet label="菜单" title={isSolo ? '单机练习菜单' : '房间菜单'}>
    {settingsControls}
    {state && <>
      <p className="holdem-menu-note">NLHE · 盲注 {settings?.smallBlind}/{settings?.bigBlind}</p>
      {isSolo ? <p className="holdem-menu-note">单机练习不上传，刷新后重新开始。</p> : <RoomInvite code={state.roomId} game="texas-holdem" />}
      <details className="holdem-history"><summary>对局记录</summary><ol>{state.history.map((item) => <li key={item.id}><small>第 {item.round} 手</small> {item.text}</li>)}</ol></details>
      <div className="club-menu-actions">{(isSolo || isHost) && <button type="button" className="holdem-button" disabled={locked || (!isSolo && state.status === 'active')} onClick={() => setConfirm('reset')}>{isSolo ? '重新开始练习' : '重开整场'}</button>}
      <button type="button" className="holdem-button holdem-button--danger" disabled={locked || (!isSolo && state.status === 'active')} onClick={() => setConfirm('leave')}>{isSolo ? '退出单机练习' : '退出房间'}</button></div>{!isSolo && state.status === 'active' && <small className="holdem-menu-note">本局结束后可退出房间</small>}
    </>}
  </TableSheet>
  const roomRanking = state && <RankingSheet players={rankingPlayers} unit="筹码" description="按已结算对局排序，补码不计入盈利" summary={state.sessionSummary} gameLabel="德州扑克" roomLabel={isSolo ? '单机练习' : state.roomId} />
  const header = <ClubTableHeader gameLabel="德州扑克" subtitle={isSolo ? '单机练习' : `房间 ${state?.roomId ?? ''}`} roundLabel={state ? `第 ${state.roundNumber} 手` : undefined} connectionLabel={connectionLabel} connected={connected} className="holdem-header" tools={<>{roomMenu}{roomRanking}</>} />

  if (!state) return <GameLobby game="texas-holdem" onSelectGame={(game) => { if (game === 'zhajinhua') onBack() }} playerName={playerName} onPlayerNameChange={onPlayerNameChange} joinCode={joinCode} onJoinCodeChange={setJoinCode} connected={connected} busy={pending} online message={feedback ?? notice} onSolo={() => run(() => startSolo(playerName.trim()))} onCreate={() => run(() => createRoom(playerName.trim()))} onJoin={() => run(() => joinRoom(joinCode.trim().toUpperCase(), playerName.trim()))} />

  if (state.status === 'waiting' || showSettlement) return <ClubRoomLayout game="texas-holdem">
    <ClubRoomHeading gameLabel="德州扑克" roomCode={state.roomId} isSolo={isSolo} roundLabel={showSettlement ? `第 ${state.roundNumber} 手结束` : '等待入座'} finished={showSettlement} connectionLabel={connectionLabel} connected={connected} tools={<>{!showSettlement && roomMenu}{roomRanking}</>} />
    <p className={`club-room-status${feedback ? ' club-room-status--error' : ''}`} role="status">{roomStatusMessage}</p>
    {showSettlement && round?.board.length ? <section className="holdem-settlement-board" aria-label="本局公共牌"><span className="holdem-settlement-board-label">本局公共牌</span><HoldemCards cards={round.board} count={round.board.length} /></section> : null}
    <div className={showSettlement ? 'holdem-lobby-players club-result-players' : 'club-room-players'}>{sortedPlayers.map((player) => {
      const result = round?.players.find((candidate) => candidate.id === player.id)
      const winner = Boolean(showSettlement && round?.winnerIds.includes(player.id))
      const net = player.stack - (player.totalBuyIn ?? settings?.initialStack ?? 2000)
      if (!showSettlement) return <div key={player.id} className="club-room-player">
        <span className="club-room-player-avatar" aria-hidden="true">{player.name.slice(0, 1)}</span><div className="club-room-player-identity"><span className="club-room-player-name" title={player.name}>{player.name}{player.id === playerId ? '（你）' : ''}</span><small className="club-room-player-meta">筹码 {player.stack} · 累计 {net > 0 ? '+' : ''}{net}{!player.connected && <span className="holdem-offline"> · 已离线</span>}</small></div>
        <span className={`club-room-player-status${player.connected && player.ready ? ' ready-mark' : ''}`}>{!player.connected ? '已离线' : player.ready ? '已准备' : '等待准备'}</span>
      </div>
      return <div key={player.id} className={`holdem-result-row club-result-player${winner ? ' holdem-result-row--winner club-result-player--winner' : ''}`}>
        <div className="holdem-result-name club-result-identity"><b className="club-result-name" title={player.name}>{player.name}{player.id === playerId ? '（你）' : ''}</b>{winner && <span className="holdem-result-win">WIN · 本局赢家</span>}{player.stack === 0 && <small className="holdem-no-chips">筹码用完</small>}{player.rebuyCount > 0 && <small title={`累计领取 ${player.totalBuyIn} 筹码`}>补码 {player.rebuyCount} 次</small>}{!player.connected && <small className="holdem-offline">已离线</small>}</div>
        {result?.cards?.length ? <HoldemCards cards={result.cards} className="holdem-result-cards club-result-hand" /> : <span className="holdem-result-hidden club-result-hand">{result?.folded ? '已弃牌' : result ? '底牌未公开' : '本手观战'}</span>}<div className="holdem-result-score club-result-score"><b className={result?.roundDelta === undefined || result.roundDelta === 0 ? '' : result.roundDelta > 0 ? 'round-profit' : 'round-loss'}>{result?.roundDelta === undefined ? '本局 —' : `本局 ${result.roundDelta > 0 ? '+' : ''}${result.roundDelta}`}</b><span>筹码 {player.stack}</span><span className="holdem-result-net">累计 {net > 0 ? '+' : ''}{net}</span><small>{result?.handCategory ?? (result?.folded ? '已弃牌' : '')}</small></div>
      </div>
    })}</div>
    {showSettlement && round?.pots.length ? <div className="holdem-pots">{round.pots.map((pot, index) => <p key={index}><span>{index ? `边池 ${index}` : '主池'} · {pot.amount}</span><b>{pot.winnerIds.map((id) => state.players.find((player) => player.id === id)?.name ?? '玩家').join('、')}{pot.winnerIds.length > 1 ? ' · 平分' : ''}</b></p>)}</div> : null}
    {needsChips && <div className="holdem-rebuy-panel"><p>筹码用完，补码后可从下一手继续。</p><button type="button" className="holdem-button holdem-button--gold" disabled={locked} onClick={() => run(rebuy)}>补充 {settings?.initialStack ?? 2000} 筹码并继续</button></div>}
    <div className="holdem-lobby-actions club-room-actions">{!isSolo && self && self.stack > 0 && <button type="button" className="holdem-button" disabled={locked} onClick={() => run(() => ready(!self.ready))}>{self.ready ? '取消准备' : showSettlement ? '准备下一手' : '准备'}</button>}{isHost && <button type="button" className="holdem-button holdem-button--gold" disabled={locked || !canStart} onClick={() => run(start)}>{showSettlement ? '开始下一手' : '开始游戏'}</button>}</div>
    {!isSolo && <RoomStartControls players={state.players} selfId={playerId} starterId={state.starterId ?? state.hostId} claimAt={state.starterClaimAt} status={state.status} disabled={locked} onTransfer={handoverStart} onClaim={claimStart} />}
    <footer className="club-room-footer"><span className="club-room-footer-meta club-room-count">{isSolo ? '你和 4 位人机' : `${state.players.length} / 6 人`}</span>{!isSolo && !showSettlement && <RoomInvite code={state.roomId} game="texas-holdem" />}<div className="club-room-footer-tools">{showSettlement && (isSolo || isHost) && <button type="button" className="holdem-button" disabled={locked} onClick={() => setConfirm('reset')}>{isSolo ? '重新练习' : '重开整场'}</button>}<button type="button" className="holdem-button" aria-label={isSolo ? '退出单机练习' : '退出房间'} disabled={locked} onClick={() => setConfirm('leave')}>退出</button></div></footer>
    <details className="holdem-history club-room-history"><summary>对局记录</summary><ol>{state.history.map((item) => <li key={item.id}><small>第 {item.round} 手</small> {item.text}</li>)}</ol></details>
    {renderConfirmation()}
  </ClubRoomLayout>

  const winningBoard = new Set(presentation.awardedIds.flatMap(id => round?.players.find(player => player.id === id)?.bestHand ?? []).map(card => `${card.suit}:${card.rank}`))
  return <div className="holdem-root holdem-root--table" data-presentation-phase={presentation.phase}>{header}
    {!connected && <div className="holdem-reconnect" role="status">连接中断，正在恢复德州房间…</div>}
    <main className="holdem-table-main"><section className="holdem-felt" aria-label="德州牌桌" data-player-count={state.players.length}>
      <div className="holdem-felt-ring" aria-hidden="true" /><TableSignature className="holdem-table-signature" variant="holdem" />
      {ordered.map((player, index) => player.id !== playerId && <Seat key={player.id} player={player} roundPlayer={round?.players.find((candidate) => candidate.id === player.id)} position={positions[ordered.length]?.[index] ?? 'top'} room={state} showCards={displayShowdownCards} showWinner={presentation.awardedIds.includes(player.id)} presentingSettlement={presentingSettlement} reduced={reduced} dealtCount={presentation.presentedHoleCards[player.id] ?? 2} foldPending={presentation.pendingFoldIds.includes(player.id)} stack={presentation.displayStacks[player.id]} />)}
      <div className="holdem-board-area"><span className="holdem-street">{state.status === 'finished' ? '摊牌' : round ? streets[round.street] : ''}</span><div className="holdem-board" aria-label="公共牌">
        {Array.from({ length: 5 }, (_, index) => {
          const arrived = Boolean(round?.board[index] && index < presentedBoard)
          return <div key={`${roundKey}-${index}`} data-holdem-board-index={index} data-holdem-card-arrived={arrived} className={`holdem-board-slot${arrived ? ' holdem-board-slot--dealt' : ''}${arrived && winningBoard.has(`${round!.board[index].suit}:${round!.board[index].rank}`) ? ' holdem-board-slot--winning' : ''}`}>
            {!arrived && <span className="holdem-board-empty" aria-label={`第 ${index + 1} 张公共牌未发出`}><ClubMark /></span>}
            <span className="holdem-board-card" style={{ visibility: arrived ? undefined : 'hidden' }} aria-hidden={!arrived}><PlayingCardView card={displayCard(round?.board[index], `board-${index}`, arrived)} index={index} compact disabled prepareReveal /></span>
          </div>
        })}
      </div><div className={`holdem-pot${presentation.phase === 'payout' ? ' holdem-pot--collecting' : ''}`} data-holdem-pot style={{ visibility: presentation.phase === 'payout' && presentation.awardedIds.length > 0 ? 'hidden' : undefined }}><span><i className="holdem-chip-icon" aria-hidden="true" />底池</span><strong><AnimatedNumber value={displayPot} /></strong>{round && round.currentBet > 0 && <small>本街最高下注 {round.currentBet}</small>}</div></div>
      <div className="holdem-card-piles" aria-hidden="true"><span className="holdem-deck" data-holdem-deck>♠</span><span className="holdem-discard" data-holdem-discard>♠</span></div>
    </section><section className="holdem-self-dock" aria-label="你的手牌与操作">
      <div className="holdem-self-hand">{self && <div className={`holdem-self-summary${presentation.awardedIds.includes(self.id) ? ' holdem-self-summary--winner' : ''}`} data-holdem-player={self.id}><span className="holdem-avatar holdem-self-avatar club-table-avatar" aria-hidden="true"><span>{self.name.slice(0, 1)}</span></span><b title={self.name}>{self.name}（你）</b><span className="holdem-self-stack"><i className="holdem-chip-icon" aria-hidden="true" />{displaySelfStack}<small> 筹码</small></span><small>{round && self.seat === round.buttonSeat && <span className="holdem-position-mark">D </span>}{round?.smallBlindId === self.id && <span className="holdem-position-mark">SB </span>}{round?.bigBlindId === self.id && <span className="holdem-position-mark">BB </span>}{selfRound?.folded ? '已弃牌' : selfRound?.allIn ? 'ALL IN' : selfRound ? `本街 ${selfRound.streetBet}` : self?.stack === 0 ? '筹码用完 · 本手观战' : '本手观战'}</small>{presentation.awardedIds.includes(self.id) && <span className="holdem-self-win">WIN</span>}</div>}{selfRound && <HoldemCards cards={selfRound.cards} ownerId={playerId} dealtCount={presentation.presentedHoleCards[playerId ?? ''] ?? 2} className={selfRound.folded ? 'holdem-own-cards--folded' : 'holdem-own-cards'} />}</div>
      <div className="holdem-action-area"><p className="holdem-turn-status" role="status">{feedback ?? (pending ? '正在确认操作…' : presentation.phase === 'payout' ? '赢家收取底池…' : presentation.dealing ? '正在发牌…' : presentation.busy ? '牌面正在依次揭晓…' : state.status === 'finished' ? '本局结束' : canAct ? '轮到你操作' : round?.currentPlayerId ? `等待 ${state.players.find((player) => player.id === round.currentPlayerId)?.name ?? '玩家'} 操作` : notice)}</p>
        {canAct && <div className="holdem-actions">{legal?.canFold && <button type="button" className="holdem-button holdem-button--danger" onClick={() => setConfirm('fold')}>弃牌</button>}{legal?.canCheck && <button type="button" className="holdem-button" onClick={() => submit({ type: 'check' })}>过牌</button>}{legal?.canCall && <button type="button" className="holdem-button holdem-button--green" onClick={() => submit({ type: 'call' })}>跟注 {legal.callAmount}</button>}{legal?.canRaise && <button type="button" className="holdem-button holdem-button--gold" onClick={() => setShowRaise(true)}>{round?.currentBet ? '加注' : '下注'}</button>}{legal?.canAllIn && <button type="button" className="holdem-button holdem-button--allin" onClick={() => setConfirm('all-in')}>ALL IN</button>}</div>}
      </div>
    </section></main>
    {showRaise && legal && canAct && <RaiseDialog to={raiseTo} min={legal.minRaiseTo} max={legal.maxRaiseTo} current={selfRound?.streetBet ?? 0} bet={!round?.currentBet} valid={validRaise && canAct} canAllIn={legal.canAllIn} onChange={setRaiseTo} onCancel={() => setShowRaise(false)} onAllIn={() => { setShowRaise(false); setConfirm('all-in') }} onSubmit={() => submit({ type: round?.currentBet ? 'raise' : 'bet', to: raisedAmount })} />}{renderConfirmation()}
    <HoldemTableMotion events={presentation.events} reduced={reduced} onArrival={presentation.onArrival} onCardArrival={presentation.onCardArrival} onComplete={presentation.onComplete} />
  </div>

  function renderConfirmation() {
    if (!confirm) return null
    const messages = {
      fold: { title: '确认弃牌', text: '弃牌后，本手已投入的筹码留在底池，等待下一手。', button: '确认弃牌' },
      'all-in': { title: '确认 ALL IN', text: `将剩余 ${selfRound?.stack ?? self?.stack ?? 0} 筹码全部投入本手。`, button: '确认全下' },
      leave: { title: isSolo ? '退出单机练习' : '退出德州房间', text: isSolo ? '本场单机练习将结束，再次进入会重新开始。' : '退出会释放座位，重新加入作为新玩家入座。', button: '确认退出' },
      reset: { title: isSolo ? '重新开始练习' : '重开整场', text: `所有玩家筹码重置为 ${settings?.initialStack ?? 2000}，清除本场记录和累计盈亏，${isSolo ? '重新开局' : '重新准备后开局'}。`, button: isSolo ? '重新开始' : '重开整场' },
    }
    const current = messages[confirm]
    return <Confirmation title={current.title} text={current.text} confirmLabel={current.button} disabled={locked || ((confirm === 'fold' || confirm === 'all-in') && !canAct)} onCancel={() => setConfirm(undefined)} onConfirm={() => {
      const selected = confirm
      setConfirm(undefined)
      if (selected === 'leave') run(leave)
      else if (selected === 'reset') run(reset)
      else submit({ type: selected })
    }} />
  }
}
