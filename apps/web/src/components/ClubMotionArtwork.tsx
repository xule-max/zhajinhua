import { memo, useId } from 'react'
import './ClubMotionArtwork.css'

/** An anonymous club token: animation artwork never receives cards or private state. */
export const MintedChip = memo(function MintedChip({ tone = 'brass' }: { tone?: 'brass' | 'peacock' | 'ivory' }) {
  return <svg className={`club-chip club-chip--${tone}`} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
    <use href={`#club-token-${tone}`} />
  </svg>
})

/** Shared geometry avoids constructing a full engraved SVG for every flying chip. */
export function ClubArtworkSymbols() {
  return <svg width="0" height="0" style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden="true" focusable="false"><defs>
    <linearGradient id="club-token-metal" x1="0" y1="0" x2=".8" y2="1"><stop stopColor="#fff0c6" /><stop offset=".3" stopColor="#c9ad77" /><stop offset=".55" stopColor="#f1dca7" /><stop offset="1" stopColor="#75532f" /></linearGradient>
    {(['brass', 'peacock', 'ivory'] as const).map(tone => <radialGradient key={tone} id={`club-token-face-${tone}`} cx=".32" cy=".23" r=".88"><stop stopColor={tone === 'peacock' ? '#327481' : tone === 'ivory' ? '#f0e5c9' : '#c9aa6a'} /><stop offset="1" stopColor={tone === 'peacock' ? '#102e39' : tone === 'ivory' ? '#a48f69' : '#75502e'} /></radialGradient>)}
    {(['brass', 'peacock', 'ivory'] as const).map(tone => <g key={tone} id={`club-token-${tone}`}>
    <circle cx="24" cy="25" r="22" fill="#04090e" fillOpacity=".48" />
    <circle cx="24" cy="23" r="21" fill="url(#club-token-metal)" stroke="#f4dfab" strokeWidth=".7" />
    <circle cx="24" cy="23" r="18.3" fill={`url(#club-token-face-${tone})`} stroke="#59452c" strokeWidth=".8" />
    {Array.from({ length: 8 }, (_, index) => <path key={index} d="M21.5 3.5L22.5 8H25.5L26.5 3.5Z" transform={`rotate(${index * 45} 24 23)`} fill="#fff0c8" fillOpacity=".75" />)}
    <circle cx="24" cy="23" r="13.8" fill="none" stroke="#f3dcaa" strokeOpacity=".78" strokeWidth=".7" />
    <circle cx="24" cy="23" r="11.7" fill="none" stroke="#413625" strokeOpacity=".35" strokeWidth=".65" />
    <path d="M24 12L33 23L24 34L15 23Z" fill="#f0d49a" fillOpacity=".38" stroke="#fff1c9" strokeWidth=".7" />
    <path d="M24 16L26 21L30 23L26 25L24 30L22 25L18 23L22 21Z" fill="#fff0c3" />
    <path d="M8 13C12 7 20 4 29 7" fill="none" stroke="#fff5d5" strokeWidth="1" strokeLinecap="round" opacity=".8" />
    </g>)}
  </defs></svg>
}

type Point = { x: number; y: number }

/** Fine inlaid ribbons describe the same directed movement as the token flight. */
export function FlightRibbon({ from, to, lift = 36, delay = 0, duration = .65, payout = false }: { from: Point; to: Point; lift?: number; delay?: number; duration?: number; payout?: boolean }) {
  const id = useId().replace(/:/g, '')
  const path = `M ${from.x} ${from.y} Q ${(from.x + to.x) / 2} ${Math.min(from.y, to.y) - lift} ${to.x} ${to.y}`
  return <svg className={`club-flight-ribbon${payout ? ' club-flight-ribbon--payout' : ''}`} width="100%" height="100%" style={{ animationDuration: `${duration}s`, animationDelay: `${delay}s` }} aria-hidden="true">
    <defs><linearGradient id={`${id}-ribbon`} gradientUnits="userSpaceOnUse" x1={from.x} y1={from.y} x2={to.x} y2={to.y}><stop stopColor="#c9ad77" stopOpacity="0" /><stop offset=".38" stopColor="#e7d1a0" stopOpacity=".75" /><stop offset="1" stopColor="#fff0cd" /></linearGradient></defs>
    <path d={path} className="club-flight-ribbon-shadow" stroke={`url(#${id}-ribbon)`} />
    <path d={path} className="club-flight-ribbon-core" stroke={`url(#${id}-ribbon)`} />
  </svg>
}

export function VictoryLaurel() {
  return <svg className="club-victory-laurel" viewBox="0 0 160 64" aria-hidden="true" focusable="false" fill="none">
    <path d="M48 54C24 50 13 34 18 15M112 54C136 50 147 34 142 15" stroke="currentColor" strokeWidth="1.1" />
    {[0, 1, 2, 3, 4].map(index => <g key={index} transform={`translate(0 ${index * -7})`}><path d={`M${44 - index * 5} ${51 - index * .3}q-14 1-15-8q11-2 15 8Z`} fill="currentColor" fillOpacity=".62" /><path d={`M${116 + index * 5} ${51 - index * .3}q14 1 15-8q-11-2-15 8Z`} fill="currentColor" fillOpacity=".62" /></g>)}
    <path d="M59 56H72M88 56H101M80 51L85 56L80 61L75 56Z" stroke="currentColor" />
  </svg>
}
