import { useState } from 'react'
import type { SessionSummary } from '@zhajinhua/shared'
import { rankPlayers, type RankingPlayer } from '../leaderboard'
import { TableSheet } from './TableSheet'
import { SessionSummaryView } from './SessionSummaryView'
import './RankingSheet.css'

const scoreFormat = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero', maximumFractionDigits: 0 })

export function RankingSheet({
  players,
  unit = '积分',
  title = '累计输赢排名',
  description = '按本房间累计输赢排序',
  summary,
  gameLabel = '炸金花',
  roomLabel,
}: {
  players: readonly RankingPlayer[]
  unit?: '积分' | '筹码'
  title?: string
  description?: string
  summary?: SessionSummary
  gameLabel?: string
  roomLabel?: string
}) {
  const [tab, setTab] = useState<'ranking' | 'session'>('ranking')
  const ranked = rankPlayers(players)
  return <TableSheet label="排名" title={title}>
    <div className="ranking-panel">
      {summary && <div className="ranking-tabs" role="tablist" aria-label="战绩视图"><button role="tab" aria-selected={tab === 'ranking'} onClick={() => setTab('ranking')}>排名</button><button role="tab" aria-selected={tab === 'session'} onClick={() => setTab('session')}>整场战绩</button></div>}
      {summary && tab === 'session' ? <SessionSummaryView summary={summary} gameLabel={gameLabel} roomLabel={roomLabel} unit={unit} /> : <>
      <p className="ranking-description">{description}</p>
      {ranked.length > 0 ? <table className="ranking-table" aria-label={title}>
        <thead><tr><th scope="col">名次</th><th scope="col">玩家</th><th scope="col">累计输赢</th></tr></thead>
        <tbody>{ranked.map(player => {
          const score = scoreFormat.format(player.score)
          return <tr key={player.id} className={player.isSelf ? 'ranking-row--self' : undefined} data-ranking-player={player.id} data-ranking-score={player.score} aria-label={`第 ${player.rank} 名，${player.name}${player.isSelf ? '，你' : ''}${player.connected === false ? '，离线' : ''}，累计输赢 ${score} ${unit}`}>
            <td><span className={`ranking-place${player.rank <= 3 ? ' ranking-place--top' : ''}`}>{player.rank}</span></td>
            <td><div className="ranking-player"><span className="ranking-name" title={player.name}>{player.name}</span>{player.isSelf && <span className="ranking-self">你</span>}{player.connected === false && <span className="ranking-offline">离线</span>}</div></td>
            <td className={`ranking-score ranking-score--${player.score > 0 ? 'positive' : player.score < 0 ? 'negative' : 'zero'}`}>{score}</td>
          </tr>
        })}</tbody>
      </table> : <p className="ranking-empty">暂无玩家</p>}
      {ranked.length > 0 && <p className="ranking-unit">单位：{unit}</p>}
      </>}
    </div>
  </TableSheet>
}
