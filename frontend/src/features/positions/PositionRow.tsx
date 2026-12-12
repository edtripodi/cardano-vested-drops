import { useState } from 'react'
import { Icon, type IconName } from '../../shared/ui/Icon'
import type { Position } from '../../shared/api/schemas'
import { assetLabel, formatDateUtc, formatUnit, shorten } from '../../shared/format'
import { WithdrawDialog } from './WithdrawDialog'
import { positionView, type PositionView } from './view'

const PHASES: Record<PositionView['phase'], { label: string; icon: IconName; className: string }> = {
  vesting: { label: 'Vesting', icon: 'clock', className: 'open' },
  unlocked: { label: 'Fully unlocked', icon: 'check', className: 'open' },
  recoverable: { label: 'Recoverable', icon: 'warn', className: 'closed' },
}

const tokenOf = (position: Position) => position.vesting.map((a) => assetLabel(a.unit.slice(56))).join(', ')

export function PositionRow({ position, nowMs }: { position: Position; nowMs: number }) {
  const view = positionView(position, nowMs)
  const [agreed, setAgreed] = useState<PositionView | null>(null)
  const phase = PHASES[view.phase]
  const id = `pos-${position.utxo.txHash}-${position.utxo.outputIndex}`
  const output = `${shorten(position.utxo.txHash, 8, 6)}#${position.utxo.outputIndex}`
  return (
    <li className="card position">
      <span className="card-head">
        <h2>{tokenOf(position)}</h2>
        <span className={`badge ${phase.className}`}>
          <Icon name={phase.icon} />
          {phase.label}
        </span>
      </span>
      <dl className="kv">
        <div>
          <dt>Withdrawable</dt>
          <dd>{view.withdrawable.length === 0 ? 'Nothing yet' : view.withdrawable.map((a) => formatUnit(a.unit, a.quantity)).join(', ')}</dd>
        </div>
        <div className="hide-narrow">
          <dt>Fully unlocked</dt>
          <dd>{formatDateUtc(position.endMs)}</dd>
        </div>
        <div>
          <dt>Recovery date</dt>
          <dd>{formatDateUtc(position.recoveryMs)}</dd>
        </div>
      </dl>
      <details className="fold plain" aria-labelledby={id}>
        <summary>
          <h3 id={id}>
            Details <span className="sr">of {tokenOf(position)} position {output}</span>
          </h3>
        </summary>
        <dl className="kv">
          <div>
            <dt>Output</dt>
            <dd className="mono" title={`${position.utxo.txHash}#${position.utxo.outputIndex}`}>
              {output}
            </dd>
          </div>
          <div>
            <dt>Locked by</dt>
            <dd className="mono" title={position.locker.hash}>
              {position.locker.kind} {shorten(position.locker.hash, 8, 6)}
            </dd>
          </div>
        </dl>
      </details>
      {view.canWithdraw && (
        <button type="button" className="btn secondary withdraw" aria-label={`Withdraw from this ${tokenOf(position)} position ${output}`} onClick={() => setAgreed(positionView(position, Date.now()))}>
          Withdraw
        </button>
      )}
      {agreed && <WithdrawDialog position={position} view={agreed} onClose={() => setAgreed(null)} />}
    </li>
  )
}
