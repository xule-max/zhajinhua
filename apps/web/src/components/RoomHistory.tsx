import { useMemo, useState } from 'react'
import { useGameStore } from '../store/gameStore'
import './RoomHistory.css'

export function RoomHistory() {
  const history = useGameStore((state) => state.history)
  const roomId = useGameStore((state) => state.roomId)
  const currentRound = useGameStore((state) => state.round)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const rounds = useMemo(() => {
    const groups = new Map<number, typeof history>()
    for (const entry of history) {
      const entries = groups.get(entry.round) ?? []
      entries.push(entry)
      groups.set(entry.round, entries)
    }
    return [...groups].sort(([a], [b]) => b - a).map(([round, entries]) => ({ round, entries: [...entries].sort((a, b) => b.id - a.id) }))
  }, [history])

  return <details className="room-history room-history--grouped">
    <summary>对局记录</summary>
    {rounds.length ? <div className="room-history-rounds" aria-label="按局查看对局记录">
      {rounds.map(({ round, entries }) => {
        const key = `${roomId ?? 'local'}:${round}`
        const isCurrent = round === currentRound
        const open = expanded[key] ?? isCurrent
        return <details key={key} className={`room-history-round${isCurrent ? ' room-history-round--current' : ''}`} open={open} onToggle={(event) => {
          const next = event.currentTarget.open
          if (next !== open) setExpanded((previous) => ({ ...previous, [key]: next }))
        }}>
          <summary><span><strong>{round > 0 ? `第 ${round} 局` : '房间记录'}</strong>{isCurrent && round > 0 && <em>本局</em>}</span><small>{entries.length} 条</small></summary>
          <ol aria-label={round > 0 ? `第 ${round} 局操作记录` : '房间操作记录'}>{entries.map((entry) => <li key={entry.id}>{entry.text}</li>)}</ol>
        </details>
      })}
    </div> : <p className="room-history-empty">暂无操作记录</p>}
  </details>
}
