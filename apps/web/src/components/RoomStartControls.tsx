import { useEffect, useState } from 'react'
import './RoomStartControls.css'

interface StartPlayer { id: string; name: string; connected?: boolean }
interface Props {
  players: readonly StartPlayer[]
  selfId?: string
  starterId?: string
  claimAt?: number
  status: 'waiting' | 'active' | 'finished'
  disabled?: boolean
  onTransfer: (targetId: string) => Promise<void>
  onClaim: () => Promise<void>
}

export function RoomStartControls({ players, selfId, starterId, claimAt, status, disabled, onTransfer, onClaim }: Props) {
  const [now, setNow] = useState(Date.now)
  const [targetId, setTargetId] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const owner = players.find(player => player.id === starterId)
  const targets = players.filter(player => player.id !== selfId && player.connected !== false)
  const selected = targets.some(player => player.id === targetId) ? targetId : targets[0]?.id ?? ''
  const seconds = claimAt ? Math.max(0, Math.ceil((claimAt - now) / 1000)) : 0
  const canTransfer = owner?.id === selfId && targets.length > 0
  const canClaim = Boolean(owner && owner.id !== selfId && owner.connected === false && claimAt)

  useEffect(() => {
    setMessage('')
    setTargetId('')
  }, [starterId, status])
  useEffect(() => {
    setNow(Date.now())
    if (!claimAt || status === 'active') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [claimAt, status])
  if (status === 'active' || !owner) return null

  const run = async (operation: () => Promise<void>, success: string) => {
    if (busy || disabled) return
    setBusy(true)
    setMessage('')
    try { await operation(); setMessage(success) }
    catch (error) { setMessage(error instanceof Error ? error.message : '操作未完成，请重试') }
    finally { setBusy(false) }
  }
  return <section className="room-start-controls" aria-label="开局管理">
    <p className="room-start-owner">由 <strong title={owner.name}>{owner.id === selfId ? '你' : owner.name}</strong> 开始{status === 'finished' ? '下一局' : '游戏'}{owner.connected === false && <span> · 暂时离线</span>}</p>
    {canTransfer && <details className="room-start-transfer">
      <summary>交接开局权限</summary>
      <div className="room-start-transfer-form"><label>交接给<select aria-label="接收开局权限的玩家" value={selected} disabled={busy || disabled} onChange={event => setTargetId(event.target.value)}>{targets.map(player => <option key={player.id} value={player.id}>{player.name}</option>)}</select></label>
        <button type="button" className="room-start-button" disabled={busy || disabled || !selected} aria-busy={busy} onClick={() => void run(() => onTransfer(selected), '开局权限已交接')}>{busy ? '正在交接…' : '确认交接'}</button></div>
    </details>}
    {canClaim && <div className="room-start-claim"><span>{seconds > 0 ? `等待返回，${seconds} 秒后可接管开局` : '可接管开局，原玩家的座位和积分继续保留'}</span><button type="button" className="room-start-button" disabled={busy || disabled || seconds > 0} aria-busy={busy} onClick={() => void run(onClaim, '已接管开局权限')}>{busy ? '正在接管…' : '接管开局'}</button></div>}
    {message && <p className="room-start-message" role="status">{message}</p>}
  </section>
}
