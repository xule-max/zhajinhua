import { useEffect, useId, useRef, useState } from 'react'
import { useGameStore } from '../store/gameStore'

export interface RenameControlProps {
  currentName: string
  onRename: (name: string) => Promise<void>
  disabled?: boolean
}

export function RenameControl({ currentName, onRename, disabled = false }: RenameControlProps) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const wasOpen = useRef(false)
  const titleId = useId()
  const inputId = useId()
  useEffect(() => {
    if (open) {
      if (!dialog.current?.open) dialog.current?.showModal()
      input.current?.focus()
      wasOpen.current = true
    } else if (wasOpen.current) {
      trigger.current?.focus()
      wasOpen.current = false
    }
  }, [open])
  const close = () => { if (!saving) setOpen(false) }
  return <>
    <button ref={trigger} className="sound-toggle" type="button" disabled={disabled || saving} onClick={() => { setName(currentName); setError(''); setOpen(true) }}>改名</button>
    {open && <dialog ref={dialog} className="compare-confirm" onCancel={event => { event.preventDefault(); close() }} aria-labelledby={titleId}>
      <form aria-busy={saving} onSubmit={async (event) => {
        event.preventDefault()
        if (saving || disabled || !name.trim()) return
        setError('')
        setSaving(true)
        try { await onRename(name.trim()); setOpen(false) }
        catch (failure) { setError(failure instanceof Error ? failure.message : '改名失败，请重试') }
        finally { setSaving(false) }
      }}>
        <h2 id={titleId}>修改昵称</h2>
        <label className="lobby-label" htmlFor={inputId}>新昵称<input ref={input} id={inputId} autoFocus value={name} maxLength={24} disabled={saving} onChange={(event) => setName(event.target.value)} /></label>
        {error && <p role="alert">{error}</p>}
        <div className="confirm-actions"><button type="button" className="game-button game-button--ghost" disabled={saving} onClick={close}>取消</button><button className="game-button game-button--raise" disabled={disabled || saving || !name.trim()}>{saving ? '保存中…' : '保存'}</button></div>
      </form>
    </dialog>}
  </>
}

export function RenamePlayer() {
  const currentName = useGameStore(state => state.players.find(player => player.isSelf)?.name ?? '玩家')
  const renamePlayer = useGameStore(state => state.renamePlayer)
  return <RenameControl currentName={currentName} onRename={renamePlayer} />
}
