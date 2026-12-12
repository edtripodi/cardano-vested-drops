import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import type { Position } from '../../shared/api/schemas'
import { formatDateUtc, formatUnit } from '../../shared/format'
import { CopyValue } from '../../shared/ui/CopyValue'
import { Icon } from '../../shared/ui/Icon'
import { Notice } from '../../shared/ui/Notice'
import { isBusy } from '../claim/claim-reducer'
import { useClaimEngine } from '../claim/ClaimEngineProvider'
import { useTransaction, type TransactionRun } from '../claim/useClaim'
import { WITHDRAW_BUSY, WITHDRAW_FAILURES } from './messages'
import type { PositionView } from './view'

const REPO_RISKS = 'https://github.com/edtripodi/cardano-vested-drops#risks'

/** The withdrawal as a modal (a bottom drawer on narrow screens). `view` is what the user agreed to: it does not move while the dialog is open. */
export function WithdrawDialog({ position, view, onClose }: { position: Position; view: PositionView; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const engine = useClaimEngine()
  const queryClient = useQueryClient()
  const run = useMemo<TransactionRun>(
    () => (onStage) => engine.withdraw({ utxo: position.utxo, beneficiary: position.beneficiary.hash, atMs: view.atMs, shown: view.withdrawable }, onStage),
    [engine, position, view],
  )
  const { state, start } = useTransaction(run)
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal()
  }, [])

  const busy = isBusy(state)
  const sent = state.status === 'confirmed' || (state.status === 'failed' && state.txHash !== undefined)
  const close = () => {
    if (!busy) ref.current?.close()
  }
  const amounts = view.withdrawable.map((a) => formatUnit(a.unit, a.quantity)).join(', ')

  let foot: React.ReactNode
  if (busy) {
    foot = (
      <button type="button" className="btn block" disabled aria-disabled="true">
        <Icon name="spin" />
        {WITHDRAW_BUSY[state.status]}
      </button>
    )
  } else if (state.status === 'confirmed' || (state.status === 'failed' && !WITHDRAW_FAILURES[state.reason].retry)) {
    foot = (
      <button type="button" className="btn secondary block" onClick={close}>
        {state.status === 'confirmed' ? 'Done' : 'Close'}
      </button>
    )
  } else {
    foot = (
      <button type="button" className="btn block" onClick={() => void start()}>
        {state.status === 'failed' ? 'Try again' : `Withdraw ${amounts}`}
      </button>
    )
  }

  return (
    <dialog
      ref={ref}
      className="claim-dlg withdraw-dlg"
      aria-labelledby="withdraw-title"
      onCancel={(event) => {
        if (busy) event.preventDefault()
      }}
      onClose={() => {
        if (sent) void queryClient.invalidateQueries({ queryKey: ['positions'] })
        onClose()
      }}
    >
      <div className="dlg-head">
        <h2 id="withdraw-title">Withdraw from your position</h2>
        <button type="button" className="iconbtn" aria-label="Close dialog" aria-disabled={busy || undefined} onClick={close}>
          <Icon name="x" />
        </button>
      </div>
      <div className="dlg-body">
        <section className="claim-review" aria-labelledby="withdraw-summary">
          <h3 id="withdraw-summary" className="sr">
            Summary
          </h3>
          <div>
            <div className="rowline">
              <p className="muted">You receive</p>
              <p className="amount">{amounts}</p>
            </div>
            <p className="muted">Unlocked as of {formatDateUtc(view.atMs)}. The rest stays locked.</p>
          </div>
          <dl className="fees">
            <div className="fee">
              <dt>Protocol fee</dt>
              <dd>None</dd>
            </div>
            <div className="fee">
              <dt>Network fee</dt>
              <dd>In your wallet</dd>
            </div>
          </dl>
          <Notice tone="warn" title="Irreversible · no refunds">
            <p className="small">
              Preprod demo with unaudited libraries.{' '}
              <a href={REPO_RISKS} target="_blank" rel="noreferrer noopener">
                Full list of risks
              </a>
              .
            </p>
          </Notice>
        </section>
        <div className="claim-status" aria-live="polite">
          {busy && <p className="muted">Keep this tab open.</p>}
          {state.status === 'confirmed' && (
            <Notice tone="ok" title="Withdrawal confirmed" live="status">
              <p>
                Transaction <CopyValue value={state.txHash} what="transaction hash" />
              </p>
            </Notice>
          )}
          {state.status === 'failed' && (
            <Notice tone="bad" title={WITHDRAW_FAILURES[state.reason].title} live="alert">
              <p>{WITHDRAW_FAILURES[state.reason].text}</p>
              {state.code && <p className="muted small">Error code: {state.code}</p>}
              {state.txHash && (
                <p>
                  Transaction <CopyValue value={state.txHash} what="transaction hash" />
                </p>
              )}
            </Notice>
          )}
        </div>
      </div>
      <div className="dlg-foot">{foot}</div>
    </dialog>
  )
}
