import { useEffect, useRef } from 'react'
import type { Campaign } from '../../shared/api/schemas'
import { claimFeeShown } from '../../shared/fees'
import { formatAda, formatAssets, formatDuration, type AssetAmount } from '../../shared/format'
import { CopyValue } from '../../shared/ui/CopyValue'
import { Icon } from '../../shared/ui/Icon'
import { Notice } from '../../shared/ui/Notice'
import { AllocationBody, type AllocationView } from '../campaigns/AllocationPanel'
import { STAGES, isBusy, type ClaimState } from './claim-reducer'
import { BUSY, FAILURES, STEPS } from './messages'

const REPO_RISKS = 'https://github.com/edtripodi/cardano-vested-drops#risks'

export type ClaimDialogProps = {
  campaign: Campaign
  /** What to show when there is nothing to claim (no wallet, closed, not listed...). */
  view: AllocationView
  /** Present only for a wallet with an allocation to claim. */
  claim?: { bundle: AssetAmount[]; vesting: string; state: ClaimState; onStart: () => void }
  onClose: () => void
}

function stepIndex(state: ClaimState): number {
  if (state.status === 'confirmed') return STEPS.length - 1
  return (STAGES as readonly string[]).indexOf(state.status)
}

function Review({ campaign, claim }: { campaign: Campaign; claim: NonNullable<ClaimDialogProps['claim']> }) {
  return (
    <section className="claim-review" aria-labelledby="claim-summary">
      <h2 id="claim-summary" className="sr">
        Summary
      </h2>
      <div>
        <div className="rowline">
          <p className="muted">You receive</p>
          <p className="amount">{formatAssets(claim.bundle)}</p>
        </div>
        <p className="muted">Linear over {claim.vesting}, starts within 10 min</p>
      </div>
      <dl className="fees">
        <div className="fee">
          <dt>Protocol fee</dt>
          <dd>{formatAda(claimFeeShown(campaign.settings.claimFee))}</dd>
        </div>
        <div className="fee">
          <dt>Network fee</dt>
          <dd>In your wallet</dd>
        </div>
        <div className="fee">
          <dt>Locked, recoverable</dt>
          <dd>{campaign.datum ? formatAda(campaign.datum.reserve) : '—'}</dd>
        </div>
      </dl>
      <Notice tone="warn" title="Irreversible · no refunds">
        <p className="small">
          Preprod demo with unaudited libraries. Withdraw within{' '}
          {campaign.datum ? formatDuration(campaign.datum.graceMs) : 'the grace period'} after vesting ends, or the sponsor
          can take it back.{' '}
          <a href={REPO_RISKS} target="_blank" rel="noreferrer noopener">
            Full list of risks
          </a>
          .
        </p>
      </Notice>
    </section>
  )
}

function Progress({ state }: { state: ClaimState }) {
  const index = stepIndex(state)
  const done = state.status === 'confirmed'
  const number = index + 1
  const label = index >= 0 ? `Step ${number} of ${STEPS.length} · ${STEPS[index]!.label}` : state.status === 'failed' ? 'Not completed' : 'Not started'
  return (
    <section className="claim-progress" aria-labelledby="claim-progress">
      <h2 id="claim-progress" className="d-only">
        Progress
      </h2>
      <div className="m-only">
        <div className="bar" role="progressbar" aria-label="Claim progress" aria-valuemin={0} aria-valuemax={STEPS.length} aria-valuenow={Math.max(number, 0)}>
          <i style={{ width: `${(Math.max(number, 0) / STEPS.length) * 100}%` }} />
        </div>
        <p aria-hidden="true">{label}</p>
      </div>
      <p className="sr" role="status" aria-live="polite">
        {label}
      </p>
      <ol className="steps d-only" aria-label="Claim steps">
        {STEPS.map((step, i) => (
          <li key={step.id} className={`${i < index || done ? 'done' : ''} ${i === index && !done ? 'now' : ''}`.trim()}>
            <span className="n" aria-hidden="true">
              {i < index || done ? '✓' : i + 1}
            </span>
            {step.label}
          </li>
        ))}
      </ol>
      <div className="claim-status">
        <Status state={state} />
      </div>
    </section>
  )
}

function Status({ state }: { state: ClaimState }) {
  if (isBusy(state)) return <p className="muted">Keep this tab open.</p>
  if (state.status === 'confirmed') {
    return (
      <Notice tone="ok" title="Claim confirmed" live="status">
        <p>
          Transaction <CopyValue value={state.txHash} what="transaction hash" />
        </p>
      </Notice>
    )
  }
  if (state.status === 'failed') {
    const failure = FAILURES[state.reason]
    return (
      <Notice tone="bad" title={failure.title} live="alert">
        <p>{failure.text}</p>
        {state.code && <p className="muted small">Error code: {state.code}</p>}
        {state.txHash && (
          <p>
            Transaction <CopyValue value={state.txHash} what="transaction hash" />
          </p>
        )}
      </Notice>
    )
  }
  return null
}

/** The claim as a modal (a bottom drawer on narrow screens). Fixed size in every state, so nothing jumps. */
export function ClaimDialog({ campaign, view, claim, onClose }: ClaimDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  const busy = claim !== undefined && isBusy(claim.state)
  const close = () => {
    if (!busy) ref.current?.close()
  }

  let foot: React.ReactNode
  if (!claim) {
    foot = (
      <button type="button" className="btn secondary block" onClick={close}>
        Close
      </button>
    )
  } else if (isBusy(claim.state)) {
    foot = (
      <button type="button" className="btn block" disabled aria-disabled="true">
        <Icon name="spin" />
        {BUSY[claim.state.status]}
      </button>
    )
  } else if (claim.state.status === 'confirmed') {
    foot = (
      <button type="button" className="btn secondary block" onClick={close}>
        Done
      </button>
    )
  } else if (claim.state.status === 'failed' && !FAILURES[claim.state.reason].retry) {
    foot = (
      <button type="button" className="btn secondary block" onClick={close}>
        Close
      </button>
    )
  } else {
    foot = (
      <button type="button" className="btn block" onClick={claim.onStart}>
        {claim.state.status === 'failed' ? 'Try again' : `Claim ${formatAssets(claim.bundle)}`}
      </button>
    )
  }

  return (
    <dialog
      ref={ref}
      id="claim-dialog"
      className="claim-dlg"
      aria-labelledby="claim-title"
      onCancel={(event) => {
        if (busy) event.preventDefault()
      }}
      onClose={onClose}
    >
      <div className="dlg-head">
        <h2 id="claim-title">Claim your allocation</h2>
        <button type="button" className="iconbtn" aria-label="Close dialog" aria-disabled={busy || undefined} onClick={close}>
          <Icon name="x" />
        </button>
      </div>
      <div className="dlg-body">
        {claim ? (
          <div className="claim-grid">
            <Review campaign={campaign} claim={claim} />
            <Progress state={claim.state} />
          </div>
        ) : (
          <AllocationBody view={view} />
        )}
      </div>
      <div className="dlg-foot">{foot}</div>
    </dialog>
  )
}
