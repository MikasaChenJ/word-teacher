import { useState } from 'react'
import { Dialog } from '../components/Dialog'

type ConfirmProps = {
  title: string
  message: string
  confirmLabel: string
  /** 危险操作：确认按钮用红色 */
  danger?: boolean
  onConfirm: () => void
  onClose: () => void
}

export function ConfirmDialog({ title, message, confirmLabel, danger, onConfirm, onClose }: ConfirmProps) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p className="dialog-text">{message}</p>
      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" onClick={onClose}>取消</button>
        <button type="button" className={`btn-pill ${danger ? 'btn-red' : 'btn-green'}`} autoFocus onClick={() => { onConfirm(); onClose() }}>
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  )
}

type PromptProps = { title: string; initial: string; onSubmit: (value: string) => void; onClose: () => void }

export function PromptDialog({ title, initial, onSubmit, onClose }: PromptProps) {
  const [value, setValue] = useState(initial)
  const submit = () => {
    if (!value.trim()) return
    onSubmit(value.trim())
    onClose()
  }
  return (
    <Dialog title={title} onClose={onClose}>
      <input className="input" value={value} autoFocus onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" onClick={onClose}>取消</button>
        <button type="button" className="btn-pill btn-green" disabled={!value.trim()} onClick={submit}>确定</button>
      </div>
    </Dialog>
  )
}
