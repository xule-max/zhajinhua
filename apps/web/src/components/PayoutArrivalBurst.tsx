import type { CSSProperties } from 'react'
import './PayoutArrivalBurst.css'

/** A short compositor-only impact at the avatar that actually receives the pot. */
export function PayoutArrivalBurst({ x, y, delayMs = 0 }: { x: number; y: number; delayMs?: number }) {
  return <div className="payout-arrival-burst" data-payout-impact style={{ left: x, top: y, '--impact-delay': `${delayMs}ms` } as CSSProperties} aria-hidden="true">
    <i className="payout-impact-core" /><i className="payout-impact-ring" /><i className="payout-impact-ring payout-impact-ring--echo" />
    {Array.from({ length: 8 }, (_, index) => {
      const angle = index * Math.PI / 4
      return <i className="payout-impact-spark" key={index} style={{ '--impact-x': `${Math.cos(angle) * 38}px`, '--impact-y': `${Math.sin(angle) * 38}px`, '--impact-angle': `${index * 45}deg` } as CSSProperties} />
    })}
  </div>
}
