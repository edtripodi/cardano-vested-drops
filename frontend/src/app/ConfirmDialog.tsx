import { useEffect, useRef, type ReactNode } from 'react'

type Props = { title: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void; children: ReactNode }

/** Modal that only confirms an action. Render it while the question is open; Escape and Cancel both call `onCancel`. */
export function ConfirmDialog({ title, confirmLabel, onConfirm, onCancel, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  return (
    <dialog ref={ref} className="confirm" aria-labelledby="confirm-title" onClose={onCancel}>
      <h2 id="confirm-title">{title}</h2>
      <div className="confirm-body">{children}</div>
      <div className="actions">
        <button type="button" className="btn secondary" onClick={() => ref.current?.close()}>
          Cancel
        </button>
        <button type="button" className="btn" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  )
}
