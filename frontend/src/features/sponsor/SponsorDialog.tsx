import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { paymentCredential } from '../../shared/cardano/address'
import { formatAda, shorten, walletLabel } from '../../shared/format'
import { CopyValue } from '../../shared/ui/CopyValue'
import { Icon } from '../../shared/ui/Icon'
import { ErrorNotice, Loading, Notice } from '../../shared/ui/Notice'
import { usePrefetchCampaign } from '../campaigns/queries'
import { useConnectRequest } from '../wallet/connect-request'
import { useWallet } from '../wallet/WalletProvider'
import { BUSY, failureText } from './messages'
import { LIMITS, STEPS, defaultForm, estimateLovelace, newRun, nextStep, validateForm, type FormErrors, type FormField, type Run } from './plan'
import { useSponsorEngine } from './SponsorEngineProvider'
import { takesNoRegistrations, useDeployment } from './queries'
import { loadRuns } from './run-store'
import { isRunning, type SponsorState } from './sponsor-reducer'
import { useSponsor } from './useSponsor'

const FAUCET = 'https://docs.cardano.org/cardano-testnets/tools/faucet'
const REPO_RISKS = 'https://github.com/edtripodi/cardano-vested-drops#risks'

const FIELDS: { id: FormField; label: string; unit: string; hint: string }[] = [
  { id: 'tokens', label: 'Amount', unit: 'tokens', hint: `Test tokens, from ${LIMITS.tokens.min.toLocaleString('en-US')} to ${LIMITS.tokens.max.toLocaleString('en-US')}. Minted by your wallet, then vested to you by the campaign.` },
  { id: 'durationMinutes', label: 'Vesting time', unit: 'minutes', hint: 'How long the tokens take to unlock after you claim. A short time lets you see it move.' },
  { id: 'windowDays', label: 'Claim window', unit: 'days', hint: 'After this, whatever you did not claim can be swept back to you.' },
]

const FORM_ID = 'sponsor-form'

function Form({ onSubmit, creationFee }: { onSubmit: (values: Record<FormField, string>) => FormErrors | null; creationFee: bigint }) {
  const [values, setValues] = useState(defaultForm)
  const [errors, setErrors] = useState<FormErrors>({})
  return (
    <form
      id={FORM_ID}
      className="form-grid"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        setErrors(onSubmit(values) ?? {})
      }}
    >
      <div className="stack-sm">
        {FIELDS.map(({ id, label, unit }) => (
          <div key={id} className="field">
            <label htmlFor={`f-${id}`}>{label}</label>
            <div className="field-row">
              <input
                id={`f-${id}`}
                inputMode="numeric"
                autoComplete="off"
                value={values[id]}
                aria-invalid={errors[id] ? true : undefined}
                aria-describedby={errors[id] ? `h-${id}` : undefined}
                onChange={(event) => setValues({ ...values, [id]: event.target.value })}
              />
              <span className="muted">{unit}</span>
            </div>
            {errors[id] && (
              <p id={`h-${id}`} className="err small">
                {errors[id]}
              </p>
            )}
          </div>
        ))}
        <details className="more small">
          <summary>What do these mean?</summary>
          <dl>
            {FIELDS.map(({ id, label, hint }) => (
              <div key={id}>
                <dt>{label}</dt>
                <dd className="muted">{hint}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
      <div className="stack-sm">
        <Notice tone="info" title={`About ${formatAda(estimateLovelace(creationFee).toString())} of test ADA needed`}>
          <p className="small">
            From the{' '}
            <a href={FAUCET} target="_blank" rel="noreferrer noopener">
              Cardano faucet
            </a>
            ; most stays locked. You sign twice.
          </p>
        </Notice>
        <Notice tone="warn" title="Irreversible · no refunds">
          <p className="small">
            Unaudited preprod demo.{' '}
            <a href={REPO_RISKS} target="_blank" rel="noreferrer noopener">
              Full list of risks
            </a>
            .
          </p>
        </Notice>
      </div>
    </form>
  )
}

function Progress({ state, run, onRetry, onAgain }: { state: SponsorState; run: Run; onRetry: () => void; onAgain: () => void }) {
  const done = state.status === 'done'
  const prefetch = usePrefetchCampaign()
  const policyId = run.campaign?.policyId
  useEffect(() => {
    if (done && policyId) prefetch(policyId)
  }, [done, policyId]) // eslint-disable-line react-hooks/exhaustive-deps
  const current = isRunning(state) || state.status === 'failed' ? STEPS.findIndex((s) => s.id === state.step) : -1
  const label = done ? 'Done' : current >= 0 ? `Step ${current + 1} of ${STEPS.length} · ${STEPS[current]!.label}` : 'Not started'
  return (
    <section className="stack" aria-labelledby="sp-progress">
      <h2 id="sp-progress">Creating your test campaign</h2>
      <p className="sr" role="status" aria-live="polite">
        {label}
      </p>
      <ol className="steps" aria-label="Steps">
        {STEPS.map((step, i) => (
          <li key={step.id} className={`${done || i < current ? 'done' : ''} ${i === current && !done ? 'now' : ''}`.trim()}>
            <span className="n" aria-hidden="true">
              {done || i < current ? '✓' : i + 1}
            </span>
            {step.label}
          </li>
        ))}
      </ol>
      {isRunning(state) && (
        <p className="muted">
          <Icon name="spin" /> {BUSY[state.phase]} Keep this tab open.
        </p>
      )}
      {state.status === 'failed' && (
        <Notice tone="bad" title={failureText(state.step, state.reason).title} live="alert">
          <p>{failureText(state.step, state.reason).text}</p>
          {state.code && <p className="muted small">Error code: {state.code}</p>}
          <p className="notice-actions">
            <button type="button" className="btn secondary" onClick={onRetry}>
              Try again
            </button>
          </p>
        </Notice>
      )}
      {done && run.campaign && (
        <>
          <Notice tone="ok" title="Your test campaign is ready" live="status">
            <p>
              Campaign <CopyValue value={run.campaign.policyId} what="policy ID" />. You are its sponsor and its only recipient.
            </p>
          </Notice>
          <Link className="btn block" to={`/c/${run.campaign.policyId}/claim`}>
            Claim your allocation
          </Link>
          <button type="button" className="btn secondary block" onClick={onAgain}>
            Create another
          </button>
        </>
      )}
    </section>
  )
}

function Previous({ runs, onContinue, disabled }: { runs: Run[]; onContinue: (run: Run) => void; disabled: boolean }) {
  const prefetch = usePrefetchCampaign()
  if (runs.length === 0) return null
  return (
    <details className="fold plain" aria-labelledby="sp-runs">
      <summary>
        <h3 id="sp-runs">Your test campaigns in this browser ({runs.length})</h3>
      </summary>
      <ul className="runs">
        {runs.map((run) => (
          <li key={run.id}>
            <span className="run-text" title={run.campaign?.policyId}>
              {run.params.tokens.toLocaleString('en-US')} tokens · {run.params.durationMinutes} min
              {run.campaign && <span className="mono muted"> · {shorten(run.campaign.policyId, 6, 4)}</span>}
            </span>
            {nextStep(run) === null && run.campaign ? (
              <Link to={`/c/${run.campaign.policyId}`} onPointerEnter={() => prefetch(run.campaign!.policyId)} onFocus={() => prefetch(run.campaign!.policyId)} onTouchStart={() => prefetch(run.campaign!.policyId)}>
                Open
              </Link>
            ) : (
              <button type="button" className="btn secondary" disabled={disabled} onClick={() => onContinue(run)}>
                Continue
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * The test campaign for the connected wallet, as a modal (a bottom drawer on narrow screens) over the list,
 * at `/sponsor/new`. It cannot be closed while a transaction is being made.
 */
export function SponsorDialog() {
  const navigate = useNavigate()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  const { wallet } = useWallet()
  const requestConnect = useConnectRequest()
  const deployment = useDeployment()
  const { state, run, begin, reset } = useSponsor(useSponsorEngine())

  const credential = wallet.status === 'connected' ? paymentCredential(wallet.address) : null
  const beneficiary = credential?.startsWith('key:') ? credential.slice('key:'.length) : null
  // `state` and `run` change whenever a step is kept, so the list is read again then.
  const previous = useMemo(() => (beneficiary ? loadRuns().filter((r) => r.beneficiary === beneficiary) : []), [beneficiary, state, run]) // eslint-disable-line react-hooks/exhaustive-deps
  const busy = isRunning(state)
  const close = () => {
    if (!busy) ref.current?.close()
  }

  let body: React.ReactNode
  let showForm = false
  if (deployment.isPending) body = <Loading label="Loading…" lines={2} />
  else if (deployment.isError) {
    body = takesNoRegistrations(deployment.error) ? (
      <Notice tone="info" title="Test campaigns are not available here">
        <p>This relayer does not take new campaigns. Open one of the campaigns on the home page instead.</p>
      </Notice>
    ) : (
      <ErrorNotice title="Could not load the deployment" error={deployment.error} onRetry={() => void deployment.refetch()} />
    )
  } else if (wallet.status === 'unavailable') {
    body = <p className="muted">No Cardano wallet was found in this browser. Install a CIP-30 wallet such as Lace or Eternl, then reload.</p>
  } else if (wallet.status === 'disconnected') {
    body = (
      <div className="stack-sm">
        <p className="muted">Connect a preprod wallet to create your test campaign.</p>
        {wallet.available.map((name) => (
          <button key={name} type="button" className="btn secondary block" onClick={() => requestConnect(name)}>
            Connect {walletLabel(name)}
          </button>
        ))}
      </div>
    )
  } else if (wallet.status === 'connecting') {
    body = (
      <Notice tone="info" title={`Connecting ${walletLabel(wallet.name)}…`} live="status">
        <p>Approve the request in your wallet.</p>
      </Notice>
    )
  } else if (wallet.status === 'wrong-network') {
    body = (
      <Notice tone="bad" title="Wrong network" live="status">
        <p>Your wallet is on a different network. Switch it to a preprod account (testnet) and reconnect.</p>
      </Notice>
    )
  } else if (beneficiary === null) {
    body = (
      <Notice tone="bad" title="Unsupported address" live="status">
        <p>The test campaign needs a wallet whose payment credential is a key. Use a standard preprod account.</p>
      </Notice>
    )
  } else if (state.status !== 'idle' && run) {
    body = <Progress state={state} run={run} onRetry={() => void begin(run)} onAgain={reset} />
  } else {
    showForm = true
    body = (
      <>
        <p className="muted small d-only">
          Your wallet is the sponsor and the only recipient, from {LIMITS.tokens.min.toLocaleString('en-US')} to{' '}
          {LIMITS.tokens.max.toLocaleString('en-US')} test tokens.
        </p>
        <Previous runs={previous} disabled={busy} onContinue={(r) => void begin(r)} />
        <Form
          creationFee={BigInt(deployment.data.settings.creationFee)}
          onSubmit={(values) => {
            const checked = validateForm(values)
            if (!checked.ok) return checked.errors
            void begin(newRun(beneficiary, checked.params, Date.now()))
            return null
          }}
        />
      </>
    )
  }

  return (
    <dialog
      ref={ref}
      className="claim-dlg sponsor-dlg"
      aria-labelledby="sponsor-title"
      onCancel={(event) => {
        if (busy) event.preventDefault()
      }}
      onClose={() => navigate('/')}
    >
      <div className="dlg-head">
        <h2 id="sponsor-title">Try it with your wallet</h2>
        <button type="button" className="iconbtn" aria-label="Close dialog" aria-disabled={busy || undefined} onClick={close}>
          <Icon name="x" />
        </button>
      </div>
      <div className="dlg-body stack-sm">{body}</div>
      <div className="dlg-foot">
        {showForm ? (
          <button type="submit" form={FORM_ID} className="btn block" disabled={busy}>
            Create test campaign
          </button>
        ) : (
          <button type="button" className="btn secondary block" onClick={close} disabled={busy} aria-disabled={busy || undefined}>
            Close
          </button>
        )}
      </div>
    </dialog>
  )
}
