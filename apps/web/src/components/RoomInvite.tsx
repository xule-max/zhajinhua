import { useState } from 'react'

export function RoomInvite({ code, game = 'zhajinhua' }: { code: string; game?: 'zhajinhua' | 'texas-holdem' }) {
  const [fallback, setFallback] = useState('')
  const [notice, setNotice] = useState('')
  async function copy(link: boolean) {
    const url = new URL(window.location.href)
    url.search = ''
    url.hash = ''
    url.searchParams.set('room', code)
    if (game === 'texas-holdem') url.searchParams.set('game', game)
    const value = link ? url.href : code
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value)
      else {
        const input = document.createElement('textarea')
        input.value = value
        input.style.cssText = 'position:fixed;opacity:0;left:0;top:0'
        document.body.appendChild(input)
        input.select()
        try { if (!document.execCommand('copy')) throw new Error('copy unavailable') }
        finally { input.remove() }
      }
      setFallback(''); setNotice(link ? '邀请链接已复制' : '房间号已复制')
    } catch { setFallback(value); setNotice('长按或选中文字复制') }
  }
  return <details className="room-invite"><summary>邀请好友</summary><div className="room-tools-panel">
    <button onClick={() => void copy(false)}>复制房间号</button><button onClick={() => void copy(true)}>复制邀请链接</button>
    <span role="status">{notice}</span>
    {fallback && <input aria-label="邀请内容" readOnly value={fallback} onFocus={(event) => event.target.select()} />}
  </div></details>
}
