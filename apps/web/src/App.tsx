import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { evaluateHand } from '@zhajinhua/shared'
import { PlayingCardView } from './components/PlayingCardView'
import { CardBackArtwork, CardFrontArtwork } from './components/CardArtwork'
import { LobbyIdentity, TableSignature } from './components/ClubVisuals'
import { BetCoinMotion } from './components/BetCoinMotion'
import { PayoutMotion } from './components/PayoutMotion'
import { usePayoutPresentation } from './components/usePayoutPresentation'
import { AnimatedNumber } from './components/AnimatedNumber'
import { AudioVolumeControls } from './components/AudioVolumeControls'
import { MotionSettingsControls } from './components/MotionSettingsControls'
import { RenamePlayer } from './components/RenamePlayer'
import { LeaveRoom } from './components/LeaveRoom'
import { RoomInvite } from './components/RoomInvite'
import { RoomHistory } from './components/RoomHistory'
import { RoomStartControls } from './components/RoomStartControls'
import type { GameMode } from './components/GameEntry'
import { GameLobby } from './components/GameLobby'
import { ClubRoomHeading, ClubRoomLayout, ClubTableHeader } from './components/ClubRoomLayout'
import { HoldemGame } from './components/HoldemGame'
import { readHoldemSession, useHoldemStore } from './store/holdemStore'
import { TableSheet } from './components/TableSheet'
import { RankingSheet } from './components/RankingSheet'
import { SettlementHand } from './components/SettlementHand'
import './components/Settlement.css'
import { PlayerSeat } from './components/PlayerSeat'
import { TableCardMotion, useTableCardMotion } from './components/TableCardMotion'
import { ComparePresentation } from './components/ComparePresentation'
import { createTablePresentationSelector } from './components/comparisonTableSnapshot'
import { CompareConfirm } from './components/CompareConfirm'
import { getEffectsMuted, getMusicMuted, initializeAudio, playSound, setBackgroundMusic, subscribeSound, toggleEffectsMuted, toggleMusicMuted } from './audio/sound'
import { useGameStore } from './store/gameStore'
import { useMotionPreference } from './animationSettings'

const compareCards = [
  { rank: '7', suit: 'heart' },
  { rank: 'Q', suit: 'club' },
  { rank: '2', suit: 'diamond' },
] as const

const rankValues = { '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, J: 11, Q: 12, K: 13, A: 14 } as const
const sharedSuits = { spade: 'spades', club: 'clubs', heart: 'hearts', diamond: 'diamonds' } as const

function SoloResetButton() {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) dialog.current?.showModal() }, [open])
  return <>
    <button type="button" className="leave-room-button" onClick={() => setOpen(true)}>重新开始练习</button>
    {open && <dialog ref={dialog} className="compare-confirm" aria-labelledby="solo-reset-title" onCancel={() => setOpen(false)}>
      <h2 id="solo-reset-title">重新开始练习</h2>
      <p>当前牌局、累计积分和练习记录将清空，重新与你的 4 位人机开始。</p>
      <div className="confirm-actions"><button type="button" className="game-button game-button--ghost" onClick={() => setOpen(false)}>取消</button><button type="button" className="game-button game-button--raise" onClick={() => { setOpen(false); useGameStore.getState().resetSolo() }}>确认重开</button></div>
    </dialog>}
  </>
}

function App() {
  const reducedMotion = useMotionPreference()
  const selectTable = useMemo(createTablePresentationSelector, [])
  const {
    roomCode,
    accessStatus,
    unlockAccess,
    roomId,
    round,
    pot,
    betMotion,
    actionNotice,
    pendingAction,
    actionSyncing,
    participating,
    starterId,
    starterClaimAt,
    sessionSummary,
    handoverStart,
    claimStart,
    resumeEpoch,
    currentBet,
    currentPlayerId,
    isComparing,
    comparePending,
    handRevealAnimation,
    hand,
    players,
    lastEvent,
    revealHand,
    peekCard,
    follow,
    raise,
    fold,
    startCompare,
    finishCompare,
    connect,
    createRoom,
    joinRoom,
    toggleReady,
    startRoom,
    startSolo,
    playMode,
    inRoom,
    isOnline,
    connectionStatus,
    lobbyPlayers,
    roomStatus,
    playerId,
    hostId,
    roundWinnerId,
    compare,
  } = useGameStore(selectTable)
  const isSolo = playMode === 'solo'
  const [playerName, setPlayerName] = useState('玩家')
  const [selectedGame, setSelectedGame] = useState<GameMode>(() => new URLSearchParams(window.location.search).get('game') === 'texas-holdem' || readHoldemSession() ? 'texas-holdem' : 'zhajinhua')
  const holdemState = useHoldemStore(state => state.state)
  const holdemConnection = useHoldemStore(state => state.connectionStatus)
  const holdemPlayMode = useHoldemStore(state => state.playMode)
  const selectGame = (game: GameMode) => {
    setSelectedGame(game)
    const url = new URL(window.location.href)
    if (game === 'texas-holdem') url.searchParams.set('game', game)
    else url.searchParams.delete('game')
    window.history.replaceState(null, '', url)
  }
  const startZhajinhuaSolo = () => {
    selectGame('zhajinhua')
    void startSolo(playerName.trim()).catch(error => useGameStore.setState({ lastEvent: error instanceof Error ? error.message : '无法开始单机练习' }))
  }
  const [accessKey, setAccessKey] = useState('')
  const [joinCode, setJoinCode] = useState(() => {
    const code = new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? ''
    return /^[A-Z0-9]{8}$/.test(code) ? code : ''
  })
  const [comparisonTarget, setComparisonTarget] = useState('mina')
  const [comparisonStep, setComparisonStep] = useState(0)
  const [confirmTargetId, setConfirmTargetId] = useState<string>()
  const [raiseIncrement, setRaiseIncrement] = useState(10)
  const raiseAmount = currentBet + raiseIncrement
  useEffect(() => { setRaiseIncrement(10) }, [currentBet, currentPlayerId, roomId, round])
  const effectsMuted = useSyncExternalStore(subscribeSound, getEffectsMuted, () => false)
  const musicMuted = useSyncExternalStore(subscribeSound, getMusicMuted, () => false)
  const cardMotion = useTableCardMotion(roomId, inRoom ? roomStatus : 'waiting', players, comparePending || isComparing)
  const { payout, arrive: arrivePayout, complete: completePayout } = usePayoutPresentation({
    roomId, round, status: roomStatus, inRoom: inRoom && isOnline,
    connected: connectionStatus === 'connected', resumeEpoch, pot, winnerId: roundWinnerId,
    players: lobbyPlayers,
  })
  const payoutId = payout?.id
  const handlePayoutArrival = useCallback(() => { if (payoutId) arrivePayout(payoutId) }, [payoutId, arrivePayout])
  const handlePayoutComplete = useCallback(() => { if (payoutId) completePayout(payoutId) }, [payoutId, completePayout])
  const [arrivedBetId, setArrivedBetId] = useState<number>()
  const handleBetArrival = useCallback((id: number) => {
    if (useGameStore.getState().betMotion?.id === id) setArrivedBetId(id)
  }, [])
  const displayedPot = payout ? payout.arrived ? 0 : payout.pot
    : roomStatus === 'active' && betMotion && arrivedBetId !== betMotion.id ? betMotion.previousPot : pot
  const tablePlayers = players.map((player) => {
    const comparingSide = isComparing && compare && !compare.finished &&
      (player.id === compare.initiatorId || player.id === compare.targetId)
    const state = comparingSide && player.state === '已弃牌'
      ? (player.id === compare.initiatorId ? compare.initiatorSeen : compare.targetSeen) ? '已看牌' : '闷牌'
      : player.state
    return { ...player, state, score: payout && !payout.arrived && player.id === payout.winnerId ? payout.scoreBefore : player.score }
  })
  const [visibleNotice, setVisibleNotice] = useState<typeof actionNotice>()
  useEffect(() => {
    setVisibleNotice(actionNotice)
    if (!actionNotice) return
    const timer = window.setTimeout(() => setVisibleNotice(undefined), 1600)
    return () => window.clearTimeout(timer)
  }, [actionNotice, resumeEpoch])
  const self = tablePlayers.find((player) => player.isSelf)
  const reconnecting = !isSolo && isOnline && inRoom && connectionStatus !== 'connected'
  const currentPlayer = players.find((player) => player.id === currentPlayerId)
  const tableEvent = reconnecting ? '连接中断，正在恢复原房间…' : payout && !isComparing
    ? `${players.find((player) => player.id === payout.winnerId)?.name ?? '赢家'} 收取底池`
    : !isSolo && currentPlayer?.connected === false ? `等待 ${currentPlayer.name} 重新连接` : lastEvent
  const connectionNotice = reconnecting && <div className="connection-notice" role="status">连接中断，正在恢复原房间…</div>
  const comparisonInitiatorId = compare?.initiatorId ?? playerId
  const initiator = players.find((player) => player.id === comparisonInitiatorId)
  const effectiveComparisonTarget = compare?.targetId ?? comparisonTarget
  const target = players.find((player) => player.id === effectiveComparisonTarget)
  const handType = self?.state === '已看牌' && hand.length === 3 && hand.every((card) => card.phase === 'revealed')
    ? evaluateHand(hand.map((card) => ({ rank: rankValues[card.rank], suit: sharedSuits[card.suit] }))).categoryName
    : undefined
  const activeComparisonStep = isOnline ? (compare?.revealed ?? 0) : comparisonStep
  const canSee = Boolean((!isOnline || connectionStatus === 'connected') && (!isOnline || participating) && self && roomStatus === 'active' && !cardMotion.busy && !isComparing && !comparePending && !handRevealAnimation && !pendingAction && !actionSyncing && self.state !== '已弃牌')
  const canAct = Boolean(canSee && currentPlayerId === self?.id)
  const showActions = canAct || Boolean(roomStatus === 'active' && pendingAction && ['follow', 'raise', 'fold'].includes(pendingAction))
  const confirmTarget = players.find((player) => player.id === confirmTargetId && !player.isSelf && player.state !== '已弃牌' && player.participating !== false)
  const activePlayerCount = players.filter((player) => player.state !== '已弃牌' && player.participating !== false).length
  const soundControls = <div className="sound-controls" aria-label="声音设置">
    {isOnline && inRoom && <RenamePlayer />}
    <button type="button" className="sound-toggle" aria-label={effectsMuted ? '开启音效' : '关闭音效'} aria-pressed={!effectsMuted} onClick={toggleEffectsMuted}>音效 <span>{effectsMuted ? '关' : '开'}</span></button>
    <button type="button" className="sound-toggle" aria-label={musicMuted ? '开启背景音乐' : '关闭背景音乐'} aria-pressed={!musicMuted} onClick={toggleMusicMuted}>BGM <span>{musicMuted ? '关' : '开'}</span></button>
  </div>
  const rankingPlayers = isOnline ? lobbyPlayers.map(player => ({
    id: player.id, name: player.name, connected: player.connected, isSelf: player.id === playerId,
    score: (player.cumulativeScore ?? player.score) - (roomStatus === 'finished' && (payout || isComparing || cardMotion.busy) ? player.roundDelta ?? 0 : 0),
  })) : players.map(player => ({ id: player.id, name: player.name, score: player.score, connected: player.connected, isSelf: player.isSelf }))
  const ranking = <RankingSheet players={rankingPlayers} unit="积分" description="按已结算对局排序" summary={sessionSummary} gameLabel="炸金花" roomLabel={isSolo ? '单机练习' : roomCode} />

  useEffect(() => {
    connect()
  }, [connect])

  useEffect(initializeAudio, [])

  useEffect(() => {
    if (!canAct || !confirmTarget) setConfirmTargetId(undefined)
  }, [canAct, confirmTarget, roomId])

  const musicRoomActive = inRoom ? isSolo || !isOnline || connectionStatus === 'connected'
    : selectedGame === 'texas-holdem' && Boolean(holdemState) && (holdemPlayMode === 'solo' || holdemConnection === 'connected')
  useEffect(() => {
    setBackgroundMusic(musicRoomActive)
    return () => setBackgroundMusic(false)
  }, [musicRoomActive])

  if (!inRoom && selectedGame === 'texas-holdem' && ((holdemPlayMode === 'solo' && holdemState) || !isOnline || accessStatus === 'granted')) {
    return <HoldemGame playerName={playerName} onPlayerNameChange={setPlayerName} initialJoinCode={joinCode} onBack={() => {
      if (useHoldemStore.getState().state) return
      useHoldemStore.getState().disconnect()
      selectGame('zhajinhua')
    }} />
  }

  if (!isSolo && isOnline && accessStatus !== 'granted') {
    return <div className="game-shell lobby-shell"><main className="lobby-card lobby-card--access">
      <LobbyIdentity compact />
      <span className="eyebrow">朋友专属 · 夜泊牌局</span>
      <h1>请输入访问密钥</h1>
      <p className="lobby-copy">验证后即可创建或加入房间。</p>
      <form onSubmit={(event) => { event.preventDefault(); unlockAccess(accessKey.trim()); setAccessKey('') }}>
        <label className="lobby-label">访问密钥<input type="password" autoComplete="current-password" value={accessKey} maxLength={256} onChange={(event) => setAccessKey(event.target.value)} /></label>
        <p className="lobby-copy" role="status">{accessStatus === 'checking' && connectionStatus !== 'error' ? '正在连接并验证…' : lastEvent}</p>
        <button type="submit" className="game-button game-button--raise lobby-action" disabled={!accessKey.trim() || (accessStatus === 'checking' && connectionStatus !== 'error')}>验证并进入</button>
      </form>
      <label className="lobby-label">练习昵称<input value={playerName} onChange={(event) => setPlayerName(event.target.value)} maxLength={24} /></label>
      <button type="button" className="game-button game-button--follow lobby-action" disabled={!playerName.trim()} onClick={startZhajinhuaSolo}>炸金花单机练习 · 4 位人机</button>
      <button type="button" className="game-button game-button--follow lobby-action" disabled={!playerName.trim()} onClick={() => {
        selectGame('texas-holdem')
        void useHoldemStore.getState().startSolo(playerName.trim()).catch(error => useGameStore.setState({ lastEvent: error instanceof Error ? error.message : '无法开始单机练习' }))
      }}>德州单机练习 · 4 位人机</button>
    </main></div>
  }

  if (!inRoom) {
    return <GameLobby game="zhajinhua" onSelectGame={selectGame} playerName={playerName} onPlayerNameChange={setPlayerName}
      joinCode={joinCode} onJoinCodeChange={setJoinCode} connected={connectionStatus === 'connected'} online={isOnline}
      busy={Boolean(pendingAction) || actionSyncing}
      message={lastEvent !== '轮到你操作' && lastEvent !== '已连接牌局服务器' ? lastEvent : undefined}
      onSolo={startZhajinhuaSolo} onCreate={() => createRoom(playerName.trim())} onJoin={() => joinRoom(joinCode, playerName.trim())}
      onDemo={() => useGameStore.setState({ inRoom: true, isStarted: true, roomStatus: 'active' })} />
  }

  if (isOnline && (roomStatus === 'waiting' || (roomStatus === 'finished' && !isComparing && !cardMotion.busy && !payout))) {
    const isFinished = roomStatus === 'finished'
    const selfReady = lobbyPlayers.find((player) => player.id === playerId)?.ready ?? false
    const winnerPresent = lobbyPlayers.some((player) => player.id === roundWinnerId)
    const nextStarterId = starterId ?? (isFinished && winnerPresent ? roundWinnerId : hostId)
    const canStartRound = isSolo || nextStarterId === playerId
    const onlinePlayers = lobbyPlayers.filter(player => player.connected !== false)
    const unreadyPlayers = onlinePlayers.filter(player => !player.ready)
    return (
      <ClubRoomLayout game="zhajinhua">
          <ClubRoomHeading gameLabel="炸金花" roomCode={roomCode} isSolo={isSolo} finished={isFinished}
            roundLabel={round > 0 ? `第 ${round} 局${isFinished ? '结束' : ''}` : undefined}
            connected={isSolo || connectionStatus === 'connected'} connectionLabel={isSolo ? '单机' : connectionStatus === 'connected' ? '在线' : '重连中'}
            tools={<>{!isFinished && <TableSheet label="菜单" title="房间菜单">{soundControls}<AudioVolumeControls /><MotionSettingsControls /><RoomInvite code={roomCode} /><RoomHistory /><div className="club-menu-actions"><LeaveRoom /></div></TableSheet>}{ranking}</>} />
          {connectionNotice}
          <p className="club-room-status">{isSolo ? isFinished ? '可以开始下一局，累计积分继续保留。' : '你和 4 位人机，同样的炸金花规则。' : actionSyncing ? '正在核对服务器牌局状态…' : unreadyPlayers.length ? `等待 ${unreadyPlayers.map(player => player.name).join('、')} 准备` : onlinePlayers.length < 2 ? '等待至少两位玩家在线并准备' : canStartRound ? `玩家已准备，可以开始${isFinished ? '下一局' : '游戏'}。` : `等待 ${lobbyPlayers.find(player => player.id === nextStarterId)?.name ?? '开局玩家'} 开始${isFinished ? '下一局' : '游戏'}`}</p>
          <div className={isFinished ? 'lobby-players club-result-players' : 'lobby-players club-room-players'}>{lobbyPlayers.map((player) => <div className={`lobby-player-row ${isFinished ? `settlement-player-row club-result-player${player.id === roundWinnerId ? ' settlement-player-row--winner club-result-player--winner' : ''}` : 'club-room-player'}`} key={player.id}>
            {!isFinished && <span className="mini-avatar club-room-player-avatar">{player.name.slice(0, 1)}</span>}
            {isFinished ? <div className="settlement-player-identity club-result-identity">
              <span className="lobby-player-name club-result-name" title={player.name}>{player.name}{player.id === playerId ? '（你）' : ''}</span>
              {(player.connected === false || (player.id === playerId && reconnecting)) && <small className="lobby-offline">{player.id === playerId && reconnecting ? '重连中' : '已离线'}</small>}
              {player.id === roundWinnerId && <span className="settlement-winner-badge">本局赢家</span>}
              {!isSolo && player.connected !== false && !player.ready && <small className="waiting-mark">等待准备</small>}
            </div> : <div className="club-room-player-identity"><span className="lobby-player-name club-room-player-name" title={player.name}>{player.name}{player.id === playerId ? '（你）' : ''}</span><small className="club-room-player-meta">累计 {player.score > 0 ? '+' : ''}{player.score} 积分{(player.connected === false || (player.id === playerId && reconnecting)) && <span className="lobby-offline"> · {player.id === playerId && reconnecting ? '重连中' : '已离线'}</span>}</small></div>}
            {isFinished ? <>
              <div className="club-result-hand">{player.cards?.length ? <SettlementHand cards={player.cards} /> : <span className="settlement-no-hand">未参与本局</span>}</div>
              <span className="result-summary club-result-score">
                <b className={player.roundDelta === undefined || player.roundDelta === 0 ? '' : player.roundDelta > 0 ? 'round-profit' : 'round-loss'}>本局 {player.roundDelta === undefined ? '—' : `${player.roundDelta > 0 ? '+' : ''}${player.roundDelta}`}</b>
                <span className="cumulative-score">累计 {player.score > 0 ? '+' : ''}{player.score}</span>
                <small>{player.handCategory}</small>
              </span>
            </> : <span className={`club-room-player-status ${player.ready ? 'ready-mark' : 'waiting-mark'}`}>{isSolo ? player.id === playerId ? '你' : '人机' : player.ready ? '已准备' : '等待准备'}</span>}
          </div>)}</div>
          <div className="lobby-room-actions club-room-actions">{!isSolo && (!isFinished || !selfReady) && <button type="button" className="game-button" disabled={Boolean(pendingAction) || actionSyncing || reconnecting} aria-busy={pendingAction === 'ready'} onClick={() => toggleReady(!selfReady)}>{pendingAction === 'ready' ? '提交中…' : selfReady ? '取消准备' : isFinished ? '准备下一局' : '准备'}</button>}{canStartRound && <button type="button" className="game-button game-button--raise" disabled={Boolean(pendingAction) || actionSyncing || reconnecting || (!isSolo && (onlinePlayers.length < 2 || unreadyPlayers.length > 0))} aria-busy={pendingAction === 'start'} onClick={startRoom}>{pendingAction === 'start' ? '开局中…' : isFinished ? '开始下一局' : '开始游戏'}</button>}</div>
          {!isSolo && <RoomStartControls players={lobbyPlayers} selfId={playerId} starterId={nextStarterId} claimAt={starterClaimAt} status={roomStatus} disabled={Boolean(pendingAction) || actionSyncing || reconnecting} onTransfer={handoverStart} onClaim={claimStart} />}
          <div className="lobby-room-footer club-room-footer"><span className="lobby-footnote club-room-count">{isSolo ? '你和 4 位人机' : `${lobbyPlayers.length} / 6 人`}</span>{!isSolo && !isFinished && <RoomInvite code={roomCode} />}<LeaveRoom /></div>
          <RoomHistory />
      </ClubRoomLayout>
    )
  }

  const handleReveal = () => {
    if (!canSee) return
    revealHand()
  }

  const handlePeek = (index: number) => {
    if (!canSee || hand[index]?.phase !== 'hidden') return
    peekCard(index)
  }

  const handleFollow = () => {
    if (!isOnline) playSound('follow')
    follow()
  }

  const handleRaise = () => {
    if (!isOnline) playSound('raise')
    raise(raiseAmount)
  }

  const handleFold = () => {
    if (!isOnline) playSound('fold')
    fold()
  }

  const handleCompare = (playerId: string) => {
    if (!canAct) return
    const selected = players.find((player) => player.id === playerId)
    const myState = useGameStore.getState().players.find((player) => player.isSelf)?.state
    if (!selected || selected.participating === false || selected.state === '已弃牌' || myState === '已弃牌') return
    setConfirmTargetId(undefined)
    setComparisonTarget(playerId)
    setComparisonStep(0)
    if (!isOnline) playSound('compare-start')
    startCompare(playerId)
    if (isOnline) return
    const isBothSeen = selected.state === '已看牌' && myState === '已看牌'
    const revealCount = isBothSeen ? 0 : selected.state === '闷牌' && myState === '闷牌' ? 6 : 3
    if (revealCount === 0) {
      window.setTimeout(() => {
        playSound('compare-win')
      }, 1200)
      return
    }
    for (let step = 1; step <= revealCount; step += 1) {
      window.setTimeout(() => {
        setComparisonStep(step)
        playSound('compare-reveal')
        if (step === revealCount) {
          window.setTimeout(() => {
            playSound('compare-win')
          }, 760)
        }
      }, step * 680)
    }
  }

  const compareRevealMode = compare
    ? compare.revealOrder.length === 0
      ? 'both-seen'
      : compare.revealOrder.length === 6
        ? 'both-blind'
        : 'one-seen'
    : self?.state === '已看牌' && target?.state === '已看牌'
      ? 'both-seen'
        : self?.state === '闷牌' && target?.state === '闷牌'
          ? 'both-blind'
          : 'one-seen'

  const selfCompareComplete = compare
    ? (compare.cards[comparisonInitiatorId ?? '']?.length ?? 0) >= 3
    : compareRevealMode === 'both-seen' || (compareRevealMode === 'both-blind' ? activeComparisonStep >= 5 : activeComparisonStep >= 3)
  const targetCompareComplete = compare
    ? (compare.cards[effectiveComparisonTarget]?.length ?? 0) >= 3
    : compareRevealMode === 'both-seen' || activeComparisonStep >= (compareRevealMode === 'both-blind' ? 6 : 3)

  const isCompareCardRevealed = (ownerId: string | undefined, cardIndex: number) => {
    if (!ownerId) return false
    if (compare) return Boolean(compare.cards[ownerId]?.some((card) => card.id.endsWith(`-${cardIndex}`)))
    return activeComparisonStep >= (compareRevealMode === 'both-blind' ? cardIndex * 2 + (ownerId === effectiveComparisonTarget ? 2 : 1) : cardIndex + 1)
  }

  return (
    <div className={`game-shell game-shell--table${isOnline && isComparing && !compare?.intro ? ' game-shell--compare-open' : ''}`}>
      <div className="ambient-glow ambient-glow--one" />
      <div className="ambient-glow ambient-glow--two" />
      <ClubTableHeader className="topbar" gameLabel="炸金花" subtitle={isSolo ? '单机练习 · 4 位人机' : `房间 ${roomCode}`}
        connected={isSolo || connectionStatus === 'connected'} connectionLabel={isSolo ? '单机' : reconnecting ? '重连中' : '在线'}
        roundLabel={round > 0 ? `第 ${round} 局` : undefined} tools={<>
          <TableSheet label="菜单" title={isSolo ? '单机练习菜单' : '房间菜单'}>
            {soundControls}
            <AudioVolumeControls />
            <MotionSettingsControls />
            {!isSolo && <RoomInvite code={roomCode} />}<RoomHistory />
            {isSolo && <p className="lobby-copy">练习仅保存在当前页面，刷新后重新开始。</p>}
            <div className="club-menu-actions">{isSolo && <SoloResetButton />}{isOnline && <LeaveRoom />}</div>
          </TableSheet>
          {ranking}
        </>} />

      <main className="table-stage">
        <div className="table-decoration table-decoration--left" />
        <div className="table-decoration table-decoration--right" />
        <section className="felt-table" aria-label="炸金花牌桌" data-player-count={players.length}>
          <div className="felt-noise" />
          <div className="felt-ring felt-ring--outer" />
          <div className="felt-ring felt-ring--inner" />
          <TableSignature />
          <div className="pot-display" style={{ visibility: payout?.arrived ? 'hidden' : undefined }}>
            <span className="club-pot-ornament" aria-hidden="true">◇</span>
            <span className="pot-caption">当前底池</span>
            <strong data-bet-pot><AnimatedNumber value={displayedPot} /></strong>
            <span className="pot-unit">积分</span>
            <div className="pot-separator" />
            <span className="bet-caption">跟注 <b>{currentBet}</b></span>
            <div className="table-card-pile" data-card-pile aria-label="牌堆"><span>♠</span></div>
          </div>

          {tablePlayers.filter((player) => !player.isSelf).map((player) => (
            <PlayerSeat key={player.id} player={player} actionNotice={visibleNotice?.playerId === player.id ? visibleNotice : undefined} dealing={cardMotion.dealing} isCurrent={roomStatus === 'active' && currentPlayerId === player.id} onCompare={!canAct ? undefined : setConfirmTargetId} />
          ))}

          <div className="table-event" role="status" style={{ visibility: payout ? 'hidden' : undefined }}><span className="event-spark">✦</span><AnimatePresence mode="wait"><motion.span key={tableEvent} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }}>{tableEvent}</motion.span></AnimatePresence></div>
          <div className="self-dock">
            <div className="self-actions-left">{showActions && <button type="button" className="game-button game-button--ghost" disabled={!canAct} aria-busy={pendingAction === 'fold'} onClick={handleFold}>{pendingAction === 'fold' ? '提交中…' : '弃牌'}</button>}</div>
            {self && <PlayerSeat player={tablePlayers.find((player) => player.isSelf)!} actionNotice={visibleNotice?.playerId === self.id ? visibleNotice : undefined} isCurrent={roomStatus === 'active' && currentPlayerId === self.id} reconnecting={reconnecting} />}
            <div className="self-actions-right">{showActions && <>
              <button type="button" className="game-button game-button--follow" disabled={!canAct} aria-busy={pendingAction === 'follow'} onClick={handleFollow}>{pendingAction === 'follow' ? '提交中…' : <>跟注 <small>{currentBet * (self?.state === '已看牌' ? 2 : 1)}</small></>}</button>
              <div className="raise-controls">
                <button type="button" className="game-button game-button--raise" disabled={!canAct} aria-busy={pendingAction === 'raise'} aria-label={pendingAction === 'raise' ? '加注提交中' : `加注 扣 ${raiseAmount * (self?.state === '已看牌' ? 2 : 1)} 分`} onClick={handleRaise}>{pendingAction === 'raise' ? '提交中…' : <>加注 <small>{raiseAmount * (self?.state === '已看牌' ? 2 : 1)}</small></>}</button>
              </div>
              {canAct && <TableSheet label="调整金额" title="调整加注金额">
                <p>基础注 {raiseAmount} · 本次扣 {raiseAmount * (self?.state === '已看牌' ? 2 : 1)} 分</p>
                <div className="raise-adjust"><button disabled={raiseIncrement <= 10} aria-label="此次加注减少10积分" onClick={() => setRaiseIncrement((value) => Math.max(10, value - 10))}>−</button><button aria-label="重置加注幅度" onClick={() => setRaiseIncrement(10)}>重置</button><button aria-label="此次加注增加10积分" onClick={() => setRaiseIncrement((value) => value + 10)}>＋</button></div>
              </TableSheet>}
            </>}</div>
          </div>
        </section>
        <section className="player-console" aria-label="你的手牌区">
          <div className="hand-heading">
            <div>
              <span className="eyebrow">你的手牌</span>
              <h1>{isOnline && !participating ? '等待下局' : self?.state === '已弃牌' ? '已弃牌' : cardMotion.dealing ? '发牌中' : self?.state === '已看牌' ? '已看牌' : '闷牌中'}</h1>
              {handType && <div className="hand-category">牌型：<strong>{handType}</strong></div>}
            </div>
          </div>
          <div className="hand-and-actions">
            <div className="hand-wrap" data-card-owner={playerId} style={{ visibility: cardMotion.dealing || self?.state === '已弃牌' ? 'hidden' : 'visible' }}>
              {hand.map((card, index) => <PlayingCardView key={index} card={card} index={index} disabled={!canSee || card.phase !== 'hidden'} onPeek={handlePeek} />)}
              {hand.some((card) => card.phase === 'hidden') && <button type="button" className="peek-all-button" disabled={!canSee} onClick={handleReveal}><span>↗</span> 看牌</button>}
            </div>
          </div>
        </section>
      </main>

      <TableCardMotion flights={cardMotion.flights} reducedMotion={cardMotion.reducedMotion} />
      <BetCoinMotion onArrival={handleBetArrival} />
      {payout && !isComparing && !cardMotion.busy && <PayoutMotion key={payout.id} winnerId={payout.winnerId} pot={payout.pot} netScore={payout.netScore} onArrival={handlePayoutArrival} onComplete={handlePayoutComplete} />}
      <ComparePresentation />
      {canAct && confirmTarget && <CompareConfirm name={confirmTarget.name} cost={currentBet * (self?.state === '已看牌' ? 2 : 1)} open={activePlayerCount === 2} onCancel={() => setConfirmTargetId(undefined)} onConfirm={() => handleCompare(confirmTarget.id)} />}

      <AnimatePresence>
        {!isOnline && isComparing && !compare?.intro && <motion.div className="compare-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div className="compare-modal" initial={{ y: 32, scale: 0.94 }} animate={{ y: 0, scale: 1 }} exit={{ y: 16, scale: 0.96 }}>
            <div className="compare-modal-top"><span>{compare?.open ? '开牌比拼' : '局部比牌'}</span><span className="compare-round">{compare?.open ? '最后两人直接开牌' : compareRevealMode === 'both-seen' ? '双方已看牌' : compareRevealMode === 'both-blind' ? '闷牌对决' : '一明一暗'}</span></div>
            <div className="compare-versus">
              <div className="compare-player"><div className="compare-avatar compare-avatar--gold">{initiator?.initials ?? '你'}</div><strong>{comparisonInitiatorId === playerId ? '你' : initiator?.name ?? '发起者'}</strong><span>{(compare ? compare.initiatorSeen : self?.state === '已看牌') ? '已看牌' : '闷牌'}</span></div>
              <div className="versus-mark">VS</div>
              <div className="compare-player"><div className="compare-avatar compare-avatar--blue">{target?.initials ?? '对'}</div><strong>{effectiveComparisonTarget === playerId ? '你' : target?.name ?? '对手'}</strong><span>{(compare ? compare.targetSeen : target?.state === '已看牌') ? '已看牌' : '闷牌'}</span></div>
            </div>
            <div className={`compare-reveal compare-reveal--${compareRevealMode}`}>
              <div className="compare-side compare-side--you">
                <div className="compare-cards">{hand.map((card, index) => {
                  const revealedCard = compare?.cards[comparisonInitiatorId ?? '']?.find((candidate) => candidate.id.endsWith(`-${index}`))
                  const isRevealed = compare ? Boolean(revealedCard) : compareRevealMode === 'both-seen' || (compareRevealMode === 'one-seen' && self?.state === '已看牌') || isCompareCardRevealed(playerId, index)
                  return <PlayingCardView key={index} card={{ ...(revealedCard ?? card), phase: isRevealed ? 'revealed' : 'hidden' }} index={index} compact disabled />
                })}</div>
                {selfCompareComplete ? <b className="compare-type">{compare?.initiatorCategory ?? '同花顺 · 黑桃'}</b> : <span className="compare-wait">等待亮牌</span>}
              </div>
              <div className="compare-side compare-side--target">
                <div className="compare-cards">{compareCards.map((card, index) => {
                  const revealedCard = compare?.cards[effectiveComparisonTarget]?.find((candidate) => candidate.id.endsWith(`-${index}`))
                  const isRevealed = compare ? Boolean(revealedCard) : compareRevealMode === 'both-seen' || (compareRevealMode === 'one-seen' && target?.state === '已看牌') || isCompareCardRevealed(effectiveComparisonTarget, index)
                  const rank = revealedCard?.rank ?? card.rank
                  const suit = revealedCard?.suit ?? card.suit
                  const isRed = suit === 'heart' || suit === 'diamond'
                  return <motion.div key={`${card.rank}-${card.suit}-${reducedMotion ? 'simple' : 'standard'}`} className={`compare-card-mini ${isRevealed ? 'compare-card-mini--revealed' : ''}`} initial={false} animate={isRevealed ? { rotateY: 180 } : { rotateY: 0 }} transition={{ duration: reducedMotion ? 0 : 0.55 }}><span className="mini-card-back"><CardBackArtwork /></span><span className={`mini-card-front ${isRevealed && isRed ? 'mini-card-front--red' : ''}`}>{isRevealed && <CardFrontArtwork rank={rank} suit={suit} />}</span></motion.div>
                })}</div>
                {targetCompareComplete ? <b className="compare-type compare-type--muted">{compare?.targetCategory ?? '对子 · 红桃'}</b> : <span className="compare-wait">逐张亮牌中…</span>}
              </div>
            </div>
            <div className="compare-progress"><span style={{ width: `${Math.min(100, compareRevealMode === 'both-seen' ? 100 : activeComparisonStep / (compareRevealMode === 'both-blind' ? 6 : 3) * 100)}%` }} /></div>
            <p className="compare-note">{compareRevealMode === 'both-seen' ? '双方牌型已确认' : '牌面正在依次揭晓，请稍候…'}</p>
            {compare?.finished && <button type="button" className="compare-close-button" onClick={finishCompare}>关闭比牌结果</button>}
          </motion.div>
        </motion.div>}
      </AnimatePresence>
    </div>
  )
}

export default App
