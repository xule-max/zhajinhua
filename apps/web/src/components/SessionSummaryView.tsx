import { useEffect, useRef, useState } from 'react'
import type { SessionSummary } from '@zhajinhua/shared'
import { createSessionSummaryImages, sortedSessionPlayers } from './sessionSummaryImage'

const scores = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero', maximumFractionDigits: 0 })
const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })

export function SessionSummaryView({ summary, gameLabel, roomLabel, unit }: {
  summary: SessionSummary
  gameLabel: string
  roomLabel?: string
  unit: '积分' | '筹码'
}) {
  const [exporting, setExporting] = useState(false)
  const [status, setStatus] = useState('')
  const [downloads, setDownloads] = useState<Array<{ url: string; name: string }>>([])
  const mounted = useRef(true)
  const activeExport = useRef(false)
  const downloadUrls = useRef<string[]>([])
  const players = sortedSessionPlayers(summary)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      for (const url of downloadUrls.current) URL.revokeObjectURL(url)
    }
  }, [])

  async function exportImage() {
    if (activeExport.current) return
    activeExport.current = true
    setExporting(true)
    setStatus('')
    try {
      const blobs = await createSessionSummaryImages(summary, { gameLabel, roomLabel, unit })
      if (!mounted.current) return
      const files: Array<{ url: string; name: string }> = []
      try {
        for (let index = 0; index < blobs.length; index++) files.push({
          url: URL.createObjectURL(blobs[index]),
          name: `${gameLabel}-整场战绩-${new Date().toISOString().slice(0, 10)}${blobs.length > 1 ? `-${index + 1}` : ''}.png`,
        })
      } catch (error) {
        for (const file of files) URL.revokeObjectURL(file.url)
        throw error
      }
      for (const url of downloadUrls.current) URL.revokeObjectURL(url)
      downloadUrls.current = files.map((file) => file.url)
      setDownloads(files)
      if (files.length === 1) {
        const anchor = document.createElement('a')
        anchor.href = files[0].url
        anchor.download = files[0].name
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
      }
      setStatus(files.length === 1 ? '战绩图片已生成；也可点击下方保存' : `已生成 ${files.length} 页，包含全部玩家，请逐页保存`)
    } catch (error) {
      if (mounted.current) setStatus(error instanceof Error ? error.message : '导出失败，请重试')
    } finally {
      activeExport.current = false
      if (mounted.current) setExporting(false)
    }
  }

  return <section className="session-summary" aria-label="整场战绩">
    <div className="session-summary-overview"><span>已完成 <strong>{numbers.format(summary.completedRounds)}</strong> 局</span><span>{players.length} 位玩家</span></div>
    <p className="ranking-description">仅计已结算对局，包含已离开的玩家；补码不计入输赢。</p>
    <div className="session-summary-players">{players.map((player) => <article className="session-summary-player" key={player.id} data-session-player={player.id}>
      <div className="session-summary-player-header"><div className="session-summary-player-name"><strong title={player.name}>{player.name}</strong>{!player.present && <span>已离开</span>}</div><strong className={`ranking-score--${player.net > 0 ? 'positive' : player.net < 0 ? 'negative' : 'zero'}`}>{scores.format(player.net)}<small> {unit}</small></strong></div>
      <dl className="session-summary-metrics"><div><dt>参与局数</dt><dd>{numbers.format(player.roundsPlayed)}</dd></div><div><dt>获胜次数</dt><dd>{numbers.format(player.wins)}</dd></div><div><dt>单局最高</dt><dd className="ranking-score--positive">{scores.format(player.biggestWin)}</dd></div><div><dt>最大亏损</dt><dd className="ranking-score--negative">{scores.format(player.biggestLoss)}</dd></div>{player.totalBuyIn !== undefined && <><div><dt>累计带入</dt><dd>{numbers.format(player.totalBuyIn)}</dd></div><div><dt>补码次数</dt><dd>{numbers.format(player.rebuyCount ?? 0)}</dd></div></>}</dl>
    </article>)}</div>
    {players.length === 0 && <p className="ranking-empty">暂无玩家战绩</p>}
    <button className="session-summary-export" disabled={exporting || players.length === 0} aria-busy={exporting} onClick={() => void exportImage()}>{exporting ? '正在生成…' : '导出战绩图片'}</button>
    <p className="session-summary-export-status" role="status">{status}</p>
    {downloads.length > 0 && <div className="session-summary-downloads">{downloads.map((file, index) => <a key={file.url} href={file.url} download={file.name}>{downloads.length > 1 ? `保存第 ${index + 1} 页` : '保存战绩图片'}</a>)}</div>}
  </section>
}
