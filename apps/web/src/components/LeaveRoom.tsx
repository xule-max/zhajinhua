import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '../store/gameStore'

export function LeaveRoom() {
  const active = useGameStore((state) => state.roomStatus === 'active')
  const isSolo = useGameStore((state) => state.playMode === 'solo')
  const score = useGameStore((state) => {
    const player = state.lobbyPlayers.find((candidate) => candidate.id === state.playerId)
    return player?.cumulativeScore ?? player?.score ?? 0
  })
  const canLeave = isSolo || !active
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) dialog.current?.showModal() }, [open])
  return <>
    <button type="button" className="leave-room-button" aria-label={isSolo ? '退出单机练习' : '退出房间'} title={isSolo ? '退出单机练习' : '退出房间'} onClick={() => { setError(''); setOpen(true) }}>退出</button>
    {open && <dialog ref={dialog} className="compare-confirm" aria-labelledby="leave-room-title" onCancel={(event) => { if (pending) event.preventDefault(); else setOpen(false) }}>
      <h2 id="leave-room-title">{isSolo ? '退出单机练习' : '退出房间'}</h2>
      <p>当前累计积分：<strong>{score > 0 ? '+' : ''}{score}</strong></p>
      <p>{isSolo ? '退出将结束当前练习，牌局和累计积分不保存。' : active ? '本局进行中，请在本局结束后退出房间。' : '正式退出将释放座位，重新加入从 0 分开始。误关页面或暂时掉线仍可恢复原积分。'}</p>
      {error && <p role="alert">{error}</p>}
      <div className="confirm-actions">
        <button type="button" className="game-button game-button--ghost" disabled={pending} onClick={() => setOpen(false)}>{canLeave ? '取消' : '知道了'}</button>
        {canLeave && <button type="button" className="game-button game-button--raise" disabled={pending} onClick={async () => { setPending(true); try { await useGameStore.getState().leaveRoom(); setOpen(false) } catch (failure) { setError((failure as Error).message) } finally { setPending(false) } }}>{pending ? '正在退出…' : '确认退出'}</button>}
      </div>
    </dialog>}
  </>
}
