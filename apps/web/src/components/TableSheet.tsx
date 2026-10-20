import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ClubIcon } from './ClubVisuals'

export function TableSheet({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) dialog.current?.showModal() }, [open])
  return <>
    <button className="table-sheet-trigger" onClick={() => setOpen(true)}><ClubIcon kind={label === '排名' ? 'ranking' : label === '菜单' ? 'menu' : 'adjust'} /><span>{label}</span></button>
    {open && <dialog className="table-sheet" ref={dialog} aria-label={title} onCancel={() => setOpen(false)} onClick={(event) => { if (event.target === dialog.current) setOpen(false) }}>
      <div className="table-sheet-content"><header><div className="club-sheet-title"><small>朋友棋牌</small><strong>{title}</strong></div><button aria-label="关闭面板" onClick={() => setOpen(false)}><ClubIcon kind="close" /><span>关闭</span></button></header>{children}</div>
    </dialog>}
  </>
}
