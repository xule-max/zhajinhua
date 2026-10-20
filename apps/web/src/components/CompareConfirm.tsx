import { useEffect, useRef } from 'react'

export function CompareConfirm({ name, cost, open, onConfirm, onCancel }: { name: string; cost: number; open: boolean; onConfirm: () => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    cancel.current?.focus()
  }, [])
  return <dialog ref={dialog} className="compare-confirm" aria-labelledby="compare-confirm-title" onCancel={onCancel}>
    <h2 id="compare-confirm-title">{open ? '确认开牌' : '确认比牌'}</h2>
    <p>与 <strong>{name}</strong> {open ? '开牌决胜' : '进行比牌'}，本次需支付 <strong>{cost}</strong> 积分。</p>
    <div className="confirm-actions">
      <button ref={cancel} type="button" className="game-button game-button--ghost" onClick={onCancel}>取消</button>
      <button type="button" className="game-button game-button--raise" onClick={onConfirm}>{open ? '确认开牌' : '确认比牌'}</button>
    </div>
  </dialog>
}
