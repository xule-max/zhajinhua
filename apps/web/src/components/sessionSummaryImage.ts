import type { SessionPlayerSummary, SessionSummary } from '@zhajinhua/shared'

export interface SessionImageOptions { gameLabel: string; roomLabel?: string; unit: '积分' | '筹码' }

const scores = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero', maximumFractionDigits: 0 })
const numbers = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 })

export function sortedSessionPlayers(summary: SessionSummary): SessionPlayerSummary[] {
  return summary.players.map((player, index) => ({ player, index }))
    .sort((a, b) => b.player.net - a.player.net || a.index - b.index).map(({ player }) => player)
}

function fitText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text
  const characters = Array.from(text)
  while (characters.length && context.measureText(`${characters.join('')}…`).width > maxWidth) characters.pop()
  return `${characters.join('')}…`
}

function fitNumberLine(context: CanvasRenderingContext2D, text: string, maxWidth: number, fontSize: number, weight = '') {
  do {
    context.font = `${weight} ${fontSize}px "Microsoft YaHei", "PingFang SC", sans-serif`.trim()
    fontSize--
  } while (fontSize >= 8 && context.measureText(text).width > maxWidth)
}

function panel(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  context.beginPath()
  context.moveTo(x + radius, y)
  context.arcTo(x + width, y, x + width, y + height, radius)
  context.arcTo(x + width, y + height, x, y + height, radius)
  context.arcTo(x, y + height, x, y, radius)
  context.arcTo(x, y, x + width, y, radius)
  context.closePath()
}

/** Renders only public, completed-hand statistics; no table DOM or private cards are captured. */
async function renderSessionPage(summary: SessionSummary, options: SessionImageOptions, players: SessionPlayerSummary[], pageNumber: number, pageCount: number): Promise<Blob> {
  const width = 840
  const rowHeight = 140
  const height = 320 + Math.max(1, players.length) * rowHeight
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前浏览器无法生成战绩图片')

  const background = context.createLinearGradient(0, 0, width, height)
  background.addColorStop(0, '#16313e')
  background.addColorStop(1, '#080f18')
  context.fillStyle = background
  context.fillRect(0, 0, width, height)
  context.strokeStyle = '#c9ad7755'
  context.lineWidth = 1
  panel(context, 18, 18, width - 36, height - 36, 24)
  context.stroke()
  context.font = '500 18px "Microsoft YaHei", "PingFang SC", sans-serif'
  context.fillStyle = '#c9ad77'
  context.fillText(fitText(context, `${options.gameLabel} · 夜泊牌局`, 740), 44, 62)
  context.fillStyle = '#f3eddf'
  context.font = '600 42px "Microsoft YaHei", "PingFang SC", sans-serif'
  context.fillText(`整场战绩${pageCount > 1 ? `  ${pageNumber}/${pageCount}` : ''}`, 44, 120)
  context.font = '20px "Microsoft YaHei", "PingFang SC", sans-serif'
  context.fillStyle = '#adbec4'
  const room = options.roomLabel ? `${options.roomLabel}  ·  ` : ''
  context.fillText(fitText(context, `${room}已完成 ${numbers.format(summary.completedRounds)} 局  ·  ${summary.players.length} 位玩家`, 752), 44, 162)
  context.font = '16px "Microsoft YaHei", "PingFang SC", sans-serif'
  context.fillStyle = '#90a5aa'
  context.fillText('仅统计已结算的对局 · 补充筹码不计入输赢', 44, 196)

  if (!players.length) {
    context.fillStyle = '#adbec4'
    context.font = '24px "Microsoft YaHei", "PingFang SC", sans-serif'
    context.fillText('暂无已记录玩家', 44, 294)
  }
  players.forEach((player, index) => {
    const y = 224 + index * rowHeight
    context.fillStyle = index === 0 ? '#c9ad7712' : '#ffffff04'
    panel(context, 36, y, 768, rowHeight - 12, 14)
    context.fill()
    context.strokeStyle = '#c9ad7725'
    context.stroke()
    context.fillStyle = '#dbc18b'
    context.font = '600 19px "Microsoft YaHei", "PingFang SC", sans-serif'
    context.fillText(String((pageNumber - 1) * 20 + index + 1).padStart(2, '0'), 54, y + 36)
    context.fillStyle = '#f3eddf'
    context.font = '600 24px "Microsoft YaHei", "PingFang SC", sans-serif'
    context.fillText(fitText(context, player.name, 410), 102, y + 37)
    context.fillStyle = player.net > 0 ? '#ddc58c' : player.net < 0 ? '#d29a90' : '#adbec4'
    context.textAlign = 'right'
    const netText = `${scores.format(player.net)} ${options.unit}`
    fitNumberLine(context, netText, 258, 24, '600')
    context.fillText(netText, 780, y + 37)
    context.textAlign = 'left'
    context.fillStyle = '#adbec4'
    const roundsText = `参与 ${numbers.format(player.roundsPlayed)} 局  ·  获胜 ${numbers.format(player.wins)} 局`
    fitNumberLine(context, roundsText, 282, 17)
    context.fillText(roundsText, 54, y + 73)
    const extremesText = `单局最高 ${scores.format(player.biggestWin)}  ·  最大亏损 ${scores.format(player.biggestLoss)}`
    fitNumberLine(context, extremesText, 430, 17)
    context.fillText(extremesText, 350, y + 73)
    context.fillStyle = '#90a5aa'
    const chipDetails = player.totalBuyIn !== undefined ? `累计带入 ${numbers.format(player.totalBuyIn)}  ·  补码 ${numbers.format(player.rebuyCount ?? 0)} 次` : '积分制'
    const detailsText = `${chipDetails}${player.present ? '' : '  ·  已离开房间'}`
    fitNumberLine(context, detailsText, 726, 15)
    context.fillText(detailsText, 54, y + 106)
  })
  context.fillStyle = '#90a5aa'
  context.font = '15px "Microsoft YaHei", "PingFang SC", sans-serif'
  context.fillText(`牌局开始于 ${new Date(summary.startedAt).toLocaleString('zh-CN')}`, 44, height - 42)
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('生成图片失败，请重试')), 'image/png')
  })
}

/** Twenty players per image keeps long sessions within mobile canvas limits. */
export async function createSessionSummaryImages(summary: SessionSummary, options: SessionImageOptions): Promise<Blob[]> {
  const players = sortedSessionPlayers(summary)
  const pageCount = Math.max(1, Math.ceil(players.length / 20))
  const blobs: Blob[] = []
  for (let page = 0; page < pageCount; page++) {
    blobs.push(await renderSessionPage(summary, options, players.slice(page * 20, (page + 1) * 20), page + 1, pageCount))
  }
  return blobs
}
