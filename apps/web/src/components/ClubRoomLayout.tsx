import type { ReactNode } from 'react'
import { ClubMark } from './ClubVisuals'
import type { GameMode } from './GameEntry'
import './ClubRoomLayout.css'

export function ClubRoomLayout({ game, children }: { game: GameMode; children: ReactNode }) {
  return <div className={`game-shell lobby-shell club-room-shell club-room-shell--${game === 'texas-holdem' ? 'holdem' : 'zhajinhua'}`} data-game={game}>
    <div className="ambient-glow ambient-glow--one" /><div className="ambient-glow ambient-glow--two" />
    <main className="lobby-card lobby-card--room club-room-card">{children}</main>
  </div>
}

export interface ClubRoomHeadingProps {
  gameLabel: string
  roomCode?: string
  isSolo: boolean
  roundLabel?: string
  finished: boolean
  connectionLabel: string
  connected: boolean
  tools?: ReactNode
}

export function ClubRoomHeading({ gameLabel, roomCode, isSolo, roundLabel, finished, connectionLabel, connected, tools }: ClubRoomHeadingProps) {
  return <header className={`club-room-heading${finished ? ' club-room-heading--finished' : ''}`}>
    <div className="club-room-masthead"><ClubMark /><span>{finished ? '本 场 记 分 簿' : '夜 泊 牌 局'}</span><span className="club-room-game-label">{gameLabel}</span></div>
    <div className="club-room-heading-main">
      <div className="club-room-heading-identity"><span className="eyebrow">{isSolo ? '单机牌桌' : '房间号'}</span><h1 className="room-code-large">{isSolo ? '单机练习' : roomCode}</h1><p className="club-room-round-label">{roundLabel || (finished ? '本局结束' : '等待入座')}</p></div>
      <div className="club-room-heading-tools"><span className={`connection-badge${connected ? '' : ' connection-badge--waiting'}`}><span className={`connection-dot${connected ? '' : ' connection-dot--waiting'}`} />{connectionLabel}</span><div className="club-room-tool-row">{tools}</div></div>
    </div>
  </header>
}

export interface ClubTableHeaderProps {
  gameLabel: string
  subtitle: string
  connectionLabel: string
  connected: boolean
  roundLabel?: string
  tools: ReactNode
  className?: string
}

export function ClubTableHeader({ gameLabel, subtitle, connectionLabel, connected, roundLabel, tools, className = '' }: ClubTableHeaderProps) {
  return <header className={`club-table-header ${className}`}>
    <div className="club-table-brand"><ClubMark /><div className="club-table-brand-copy"><strong>{gameLabel}</strong><small>{subtitle}{roundLabel && <span className="club-table-mobile-round"> · {roundLabel}</span>}</small></div></div>
    <div className={`club-table-connection${connected ? '' : ' club-table-connection--waiting'}`}><span className={`connection-dot${connected ? '' : ' connection-dot--waiting'}`} /><span>{connectionLabel}</span>{roundLabel && <small>{roundLabel}</small>}</div>
    <div className="club-table-tools">{tools}</div>
  </header>
}
