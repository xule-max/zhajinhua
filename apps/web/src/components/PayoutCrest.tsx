import { memo, useEffect, useId, useState, type CSSProperties } from 'react'
import './PayoutCrest.css'

export interface PayoutCrestProps {
  amount: number
  caption: string
  detail?: string
  /** Viewport coordinates when used inside the fixed motion layers. */
  x: number
  y: number
  width?: number
  delayMs?: number
  reduced?: boolean
  compact?: boolean
}

const leafPositions = [
  [24, 24, -28], [21, 33, -18], [23, 43, -4],
  [28, 53, 12], [36, 63, 29], [46, 71, 42],
] as const

/** Settlement artwork only: authoritative balances never wait for this presentation. */
export const PayoutCrest = memo(function PayoutCrest({ amount, caption, detail, x, y, width, delayMs = 0, reduced = false, compact = false }: PayoutCrestProps) {
  const [visible, setVisible] = useState(delayMs <= 0)
  useEffect(() => {
    setVisible(delayMs <= 0)
    if (delayMs <= 0) return
    // Global reduced-motion styles can remove CSS animation delays. Keep the
    // monetary award hidden until arrival independently of those visual styles.
    const timer = window.setTimeout(() => setVisible(true), delayMs)
    return () => window.clearTimeout(timer)
  }, [delayMs])
  const id = `payout-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const crestWidth = width ?? (compact ? 140 : 156)
  const value = `${amount > 0 ? '+' : ''}${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(amount)}`
  // Leave room for the metal branches, including unusually large room balances.
  const fontSize = Math.min(compact ? 26 : 29, (crestWidth * 0.58) / (value.length * 0.61))
  const style = {
    left: x,
    top: y,
    width: crestWidth,
    height: compact ? 74 : 84,
    visibility: visible ? 'visible' : 'hidden',
    '--crest-delay': `${Math.max(0, delayMs)}ms`,
    '--crest-number-size': `${fontSize}px`,
  } as CSSProperties

  return <div className={`payout-crest${compact ? ' payout-crest--compact' : ''}${reduced ? ' payout-crest--reduced' : ''}`} style={style} aria-hidden="true" data-payout-crest data-payout-visible={visible} data-payout-amount={amount}>
    <div className="payout-crest__stage">
      <svg className="payout-crest__metal" viewBox="0 0 180 96" fill="none" focusable="false">
        <defs>
          <linearGradient id={`${id}-brass`} x1="0" y1="0" x2=".65" y2="1">
            <stop stopColor="#fff4cf" /><stop offset=".25" stopColor="#d5b87d" /><stop offset=".49" stopColor="#f6dfac" /><stop offset=".73" stopColor="#aa8250" /><stop offset="1" stopColor="#e8cc96" />
          </linearGradient>
          <linearGradient id={`${id}-enamel`} x1=".1" y1="0" x2=".8" y2="1">
            <stop stopColor="#24444e" /><stop offset=".46" stopColor="#102c39" /><stop offset="1" stopColor="#071723" />
          </linearGradient>
          <g id={`${id}-branch`}>
            <path d="M68 83C48 79 28 68 21 47C18 37 20 27 25 18" stroke="#07131b" strokeWidth="2.6" />
            <path d="M68 82C48 78 29 67 22 46C19 36 21 27 26 18" stroke={`url(#${id}-brass)`} strokeWidth="1.25" />
            {leafPositions.map(([leafX, leafY, angle], index) => <g key={index} transform={`translate(${leafX} ${leafY}) rotate(${angle})`}>
              <path d="M0 4C-8 1-12-6-10-12C-3-10 1-4 0 4Z" fill={`url(#${id}-brass)`} stroke="#f8e5b4" strokeOpacity=".55" strokeWidth=".45" />
              <path d="M1 6C6 2 10-3 8-9C3-7 0-1 1 6Z" fill={`url(#${id}-brass)`} fillOpacity=".84" stroke="#f8e5b4" strokeOpacity=".42" strokeWidth=".4" />
              <path d="M-8-9L0 3M6-6L1 5" stroke="#7a5e3c" strokeWidth=".55" opacity=".8" />
            </g>)}
          </g>
        </defs>
        <path d="M42 28L51 18H129L138 28V69L127 80H53L42 69Z" fill="#030b12" fillOpacity=".6" transform="translate(0 3)" />
        <path d="M36 29L49 19H131L144 29V67L130 80H50L36 67Z" fill={`url(#${id}-enamel)`} stroke={`url(#${id}-brass)`} strokeWidth="1" />
        <path d="M40 31L51 23H129L140 31V65L128 76H52L40 65Z" stroke="#d2b783" strokeOpacity=".28" strokeWidth=".65" />
        <path d="M52 21H128M48 69L55 75M132 69L125 75" stroke="#fff0c6" strokeOpacity=".62" strokeWidth=".65" />
        <path d="M48 38V57M132 38V57" stroke="#77a5ad" strokeOpacity=".32" strokeWidth=".6" />
        <g className="payout-crest__branch payout-crest__branch--left"><use href={`#${id}-branch`} /></g>
        <g className="payout-crest__branch payout-crest__branch--right"><use href={`#${id}-branch`} transform="translate(180 0) scale(-1 1)" /></g>
        <path d="M66 83H79M101 83H114M90 79L94 83L90 87L86 83Z" stroke={`url(#${id}-brass)`} strokeWidth=".8" />
        <path d="M84 13H96M86 10H94M90 4L93 7L90 10L87 7Z" stroke={`url(#${id}-brass)`} strokeWidth=".7" />
        <path d="M58 18V15M64 18V16M116 18V16M122 18V15" stroke="#cfb57f" strokeWidth=".75" />
      </svg>
      <div className="payout-crest__shine-clip"><i className="payout-crest__shine" /></div>
      <span className="payout-crest__caption">{caption}</span>
      <strong className="payout-crest__value" data-payout-value={value}>
        {[...value].map((character, index) => <span key={index} className="payout-crest__digit" style={{ '--digit-delay': `${Math.min(index * 20, 120)}ms` } as CSSProperties}>{character}</span>)}
      </strong>
      {detail && <span className="payout-crest__detail">{detail}</span>}
      <i className="payout-crest__spark payout-crest__spark--one" /><i className="payout-crest__spark payout-crest__spark--two" /><i className="payout-crest__spark payout-crest__spark--three" /><i className="payout-crest__spark payout-crest__spark--four" />
    </div>
  </div>
})
