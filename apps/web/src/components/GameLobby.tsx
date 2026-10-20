import { ClubDeck, ClubIcon, ClubMark, LobbyIdentity } from './ClubVisuals'
import { GameModePicker, type GameMode } from './GameEntry'
import './GameLobby.css'

export interface GameLobbyProps {
  game: GameMode
  onSelectGame: (game: GameMode) => void
  playerName: string
  onPlayerNameChange: (name: string) => void
  joinCode: string
  onJoinCodeChange: (code: string) => void
  connected: boolean
  busy?: boolean
  online?: boolean
  message?: string
  onSolo: () => void
  onCreate: () => void
  onJoin: () => void
  onDemo?: () => void
}

/** One invitation desk for both games; changing games never changes the page layout. */
export function GameLobby({ game, onSelectGame, playerName, onPlayerNameChange, joinCode, onJoinCodeChange, connected, busy = false, online = true, message, onSolo, onCreate, onJoin, onDemo }: GameLobbyProps) {
  const holdem = game === 'texas-holdem'
  const nameMissing = !playerName.trim()
  const networkLocked = busy || !connected || nameMissing
  const showMessage = message && !['轮到你操作', '已连接牌局服务器', '已连接德州服务器', '已连接服务器', '德州扑克服务器已连接', '正在连接德州扑克服务器…', '欢迎来到德州扑克', '请选择创建房间或加入房间'].includes(message)

  return <div className="game-shell lobby-shell club-lobby-shell" data-game={game}>
    <div className="ambient-glow ambient-glow--one" />
    <div className="ambient-glow ambient-glow--two" />
    <main className="lobby-card lobby-card--games club-lobby-card">
      <section className="club-entry-story">
        <LobbyIdentity />
        <div className="club-entry-hero">
          <span className="club-kicker">一桌好牌，一群老朋友。</span>
          <h1>好牌，<br /><span>留给老朋友。</span></h1>
          <ClubDeck variant={holdem ? 'holdem' : 'zhajinhua'} />
        </div>
        <fieldset className="club-lobby-game-picker" disabled={busy}><GameModePicker selected={game} onSelect={nextGame => { if (!busy) onSelectGame(nextGame) }} /></fieldset>
        <div className="club-lobby-selection" aria-live="polite"><strong>{holdem ? '德州扑克' : '炸金花'}</strong><span>{holdem ? '无限注 · 公共牌 · 2–6 人' : '三张底牌 · 好友对决 · 2–6 人'}</span></div>
        <p className="club-entry-connection"><span className={`connection-dot${connected ? '' : ' connection-dot--waiting'}`} />{online ? connected ? '牌桌已就绪' : '正在连接牌局服务器…' : '本地演示模式'}</p>
      </section>
      <section className="club-entry-actions">
        <span className="club-kicker">入 座</span><h2>今晚，来一局。</h2>
        <p className="lobby-copy">建一张桌，邀朋友入座。</p>
        <label className="lobby-label">你的昵称<input aria-label="你的昵称" value={playerName} onChange={event => onPlayerNameChange(event.target.value)} maxLength={24} autoComplete="nickname" /></label>
        <button type="button" className="game-button game-button--practice lobby-action" aria-label={holdem ? '德州单机练习 · 4 位人机' : '炸金花单机练习 · 4 位人机'} disabled={busy || nameMissing} onClick={onSolo}><span>单机练习 <small>你和 4 位人机</small></span><ClubIcon kind="arrow" /></button>
        {online ? <>
          <button type="button" className="game-button game-button--raise lobby-action" aria-label={holdem ? '创建德州房间' : '创建房间'} disabled={networkLocked} aria-busy={busy} onClick={onCreate}><span>{busy ? '处理中…' : '创建房间'}</span><ClubIcon kind="arrow" /></button>
          <div className="lobby-divider"><span>或加入已有房间</span></div>
          <form className="lobby-join-row" onSubmit={event => { event.preventDefault(); if (!networkLocked && joinCode.trim()) onJoin() }}>
            <input aria-label={holdem ? '德州房间号' : '房间号'} value={joinCode} onChange={event => onJoinCodeChange(event.target.value.toUpperCase())} placeholder="输入房间号" maxLength={8} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
            <button type="submit" className="game-button game-button--follow" disabled={networkLocked || !joinCode.trim()}>加入</button>
          </form>
        </> : onDemo && <button type="button" className="game-button game-button--raise lobby-action" onClick={onDemo}>进入演示牌桌</button>}
        {showMessage && <p className="club-lobby-message" role="status">{message}</p>}
        <div className="club-entry-footer"><ClubMark /><span>朋友在，牌局就在。</span></div>
      </section>
    </main>
  </div>
}
