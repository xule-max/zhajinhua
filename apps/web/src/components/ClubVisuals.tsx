import { SuitGlyph } from './CardArtwork'

/** The club's own mark: a cut diamond surrounding a pair of upright cards. */
export function ClubMark({ className = '' }: { className?: string }) {
  return <svg className={`club-mark ${className}`} viewBox="0 0 48 48" fill="none" aria-hidden="true" focusable="false">
    <path d="M24 2L43 13V35L24 46L5 35V13Z" stroke="currentColor" strokeWidth="1" opacity=".5" />
    <path d="M24 7L38.5 15.5V32.5L24 41L9.5 32.5V15.5Z" stroke="currentColor" strokeWidth=".65" opacity=".28" />
    <path d="M16 33V14H29M21 35V18H33V35H21Z" stroke="currentColor" strokeWidth="1.6" />
    <path d="M27 23L30 27L27 31L24 27Z" fill="currentColor" />
    <path d="M5 24H10M38 24H43M24 2V7M24 41V46" stroke="currentColor" strokeWidth="1" />
  </svg>
}

/** An original inlaid compass pattern, deliberately free of text and game data. */
export function TableSignature({ className = '', variant = 'zhajinhua' }: { className?: string; variant?: 'zhajinhua' | 'holdem' }) {
  return <svg className={`club-table-signature club-table-signature--${variant} ${className}`} viewBox="0 0 360 160" fill="none" aria-hidden="true" focusable="false">
    <path d="M20 80H115L145 50H215L245 80H340M40 88H111L143 120H217L249 88H320" stroke="currentColor" strokeWidth=".65" />
    <path d="M65 72H105L142 35H218L255 72H295M96 99L134 137H226L264 99" stroke="currentColor" strokeWidth=".5" opacity=".45" />
    <path d="M180 13L240 80L180 147L120 80Z" stroke="currentColor" strokeWidth=".8" />
    <path d="M180 27L227 80L180 133L133 80Z" stroke="currentColor" strokeWidth=".45" opacity=".5" />
    <path d="M180 50L207 80L180 110L153 80Z" stroke="currentColor" strokeWidth="1" />
    <path d="M20 80L26 76L32 80L26 84ZM328 80L334 76L340 80L334 84Z" fill="currentColor" />
    <path d="M180 66L190 80L180 94L170 80Z" fill="currentColor" opacity=".8" />
  </svg>
}

/** A small, hand-assembled deck sculpture for the lobby rather than stock imagery. */
export function ClubDeck({ variant = 'zhajinhua' }: { variant?: 'zhajinhua' | 'holdem' }) {
  return <span className={`club-deck-art club-deck-art--${variant}`} aria-hidden="true">
    <span className="club-deck-orbit" />
    <span className="club-deck-card club-deck-card--back"><ClubMark /></span>
    <span className="club-deck-card club-deck-card--front"><b>{variant === 'holdem' ? 'K' : 'A'}</b><span><SuitGlyph suit={variant === 'holdem' ? 'heart' : 'spade'} /></span><i>{variant === 'holdem' ? 'K' : 'A'}</i></span>
    <span className="club-deck-star">✧</span>
  </span>
}

export function LobbyIdentity({ compact = false }: { compact?: boolean }) {
  return <div className={`club-lobby-identity${compact ? ' club-lobby-identity--compact' : ''}`}><ClubMark /><div><span className="club-kicker">夜 泊 牌 局</span><strong>朋友棋牌</strong></div><span className="club-identity-stamp" aria-hidden="true">朋<br />友</span></div>
}

export function ClubIcon({ kind, className = '' }: { kind: 'menu' | 'ranking' | 'adjust' | 'close' | 'arrow'; className?: string }) {
  return <svg className={`club-icon ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {kind === 'menu' && <><path d="M8 6H20M8 12H20M8 18H20" /><path d="M4 6H4.01M4 12H4.01M4 18H4.01" strokeWidth="3" /></>}
    {kind === 'ranking' && <><path d="M4 20V13H9V20M9 20V5H15V20M15 20V10H20V20M3 20H21" /></>}
    {kind === 'adjust' && <><path d="M4 7H8M12 7H20M4 17H14M18 17H20" /><circle cx="10" cy="7" r="2" /><circle cx="16" cy="17" r="2" /></>}
    {kind === 'close' && <path d="M6 6L18 18M18 6L6 18" />}
    {kind === 'arrow' && <path d="M4 12H20M14 6L20 12L14 18" />}
  </svg>
}
