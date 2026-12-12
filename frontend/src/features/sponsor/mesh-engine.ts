import type { BrowserWallet, NetworkInput, UTxO } from '@meshsdk/core'
import type { Api } from '../../shared/api/client'
import { chainProvider } from '../../shared/chain/provider'
import { isKnownDeployment, PREPROD_DEPLOYMENT, type Deployment } from '../../shared/deployment'
import { classify } from '../claim/classify'
import { awaitOnChain } from '../claim/confirm'
import { ClaimError } from '../claim/errors'
import type { Report, SponsorEngine } from './engine'
import { FIXED, type Run } from './plan'
import { registerCampaign } from './register'

const POLL_MS = 5000
const TIMEOUT_MS = 5 * 60_000
/** The wallet learns of a new output from its own backend, which may lag the one this app reads. */
const WALLET_TRIES = 20
const WALLET_WAIT_MS = 3000

export type MeshSponsorOptions = {
  api: Api
  /** Where the relayer's read-only chain proxy is (`<relayer>/chain`): the provider's key stays on the server. */
  chainUrl: string
  wallet: () => BrowserWallet | null
  network?: NetworkInput
  /** The scripts a campaign may be built for; the default is the preprod deployment. */
  deployment?: Deployment
  sleep?: (ms: number) => Promise<void>
}

/** What a built transaction offers here; Mesh types it by the builder that made it. */
type Sendable = { sign: () => Promise<unknown>; submit: (options: { submitter: BrowserWallet }) => Promise<unknown>; txHash: string }

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * The real assistant: mint a test token with the wallet's own key, create the campaign with that
 * token and the wallet as sponsor and only recipient, and hand the leaves to the relayer. Mesh and the
 * contract bindings load on the first run, not with the page.
 */
export function createMeshSponsorEngine({ api, chainUrl, wallet: getWallet, network = 'preprod', deployment: known = PREPROD_DEPLOYMENT, sleep = realSleep }: MeshSponsorOptions): SponsorEngine {
  return {
    async advance(start, report) {
      try {
        const wallet = getWallet()
        if (!wallet) throw new ClaimError('unknown')
        if ((await wallet.getNetworkId()) !== 0) throw new ClaimError('wrong-network')
        const [mesh, offChain, deployment] = await Promise.all([import('@meshsdk/core'), import('cardano-vested-drops-off-chain'), api.deployment()])
        if (!isKnownDeployment(deployment.deps, known)) throw new ClaimError('invalid-plan')
        const provider = chainProvider(mesh, { chain: (await api.health()).chain, chainUrl })
        const seen = (txHash: string) => async () => (await provider.fetchUTxOs(txHash)).length > 0
        const send = async (report: Report, step: 'mint' | 'create', built: Sendable) => {
          report.phase(step, 'awaiting-signature')
          await built.sign()
          report.phase(step, 'submitting')
          await built.submit({ submitter: wallet })
          report.phase(step, 'confirming')
          await awaitOnChain({ txHash: built.txHash, pollMs: POLL_MS, timeoutMs: TIMEOUT_MS, seen: seen(built.txHash) })
          return built.txHash
        }

        let run = start

        if (!run.token) {
          report.phase('mint', 'building')
          const native = { type: 'sig' as const, keyHash: run.beneficiary }
          const builder = new mesh.TxBuilder({ network, provider })
          const built = await builder.build([mesh.mint.native({ script: native, assets: { [run.assetName]: BigInt(run.params.tokens) } })], { payer: wallet })
          const txHash = await send(report, 'mint', built as unknown as Sendable)
          run = { ...run, token: { policyId: mesh.resolveNativeScriptHash(native), txHash } }
          report.run(run)
        }

        if (!run.campaign) {
          report.phase('create', 'building')
          const token = run.token!
          const unit = token.policyId + run.assetName
          for (let i = 0; i < WALLET_TRIES; i++) {
            const utxos = await wallet.getUtxos().catch(() => [])
            if (utxos.some((u) => u.output.amount.some((a) => a.unit === unit))) break
            await sleep(WALLET_WAIT_MS)
          }
          const seed = (await wallet.getUtxos()).sort((a, b) => Number(lovelaceOf(b) - lovelaceOf(a)))[0]
          if (!seed) throw new ClaimError('insufficient-funds')

          const deps = {
            vestingScriptHash: deployment.deps.vestingScriptHash,
            settingsPolicy: deployment.deps.settingsPolicy,
            settingsTokenName: deployment.deps.settingsTokenName,
            maxCreationFee: BigInt(deployment.deps.maxCreationFee),
            maxClaimFee: BigInt(deployment.deps.maxClaimFee),
          }
          const contract = new offChain.CampaignContract({ provider, network, networkId: 0, wallet, deps })
          const total = BigInt(run.params.tokens)
          const leaves = [
            {
              beneficiary: { kind: 'key' as const, hash: run.beneficiary },
              bundle: [{ policy: token.policyId, name: run.assetName, total }],
            },
          ]
          const tree = await offChain.CampaignTree.build(leaves)
          const tip = (await api.health()).tipSlot
          const claimDeadlineMs = Date.now() + run.params.windowDays * 86_400_000
          const { tx, ref } = await contract.create({
            tokenName: run.thread,
            seed,
            datum: {
              root: tree.root,
              authority: { kind: 'key', hash: run.beneficiary },
              durationMs: run.params.durationMinutes * 60_000,
              graceMs: FIXED.graceMs,
              claimDeadlineMs,
              maxRangeWidthMs: FIXED.maxRangeWidthMs,
              reserve: FIXED.reserveLovelace,
              allocated: [{ policy: token.policyId, name: run.assetName, total }],
              leaves: leaves.length,
              maxClaimsPerTx: FIXED.maxClaimsPerTx,
            },
            settings: {
              utxo: deployment.settings.utxo as unknown as UTxO,
              creationFee: BigInt(deployment.settings.creationFee),
              claimFee: BigInt(deployment.settings.claimFee),
              feeAddress: deployment.settings.feeAddress,
            },
            window: { fromSlot: tip - 30, untilSlot: tip + 120 },
          })
          const txHash = await send(report, 'create', tx as unknown as Sendable)
          run = {
            ...run,
            campaign: { txHash, policyId: contract.getScripts(ref).policyId, claimDeadlineMs, file: offChain.relayerCampaignFile({ ref, deps, leaves }) },
          }
          report.run(run)
        }

        if (!run.registered) {
          report.phase('register', 'registering')
          await registerCampaign(api, run.campaign!.file, sleep)
          run = { ...run, registered: true }
          report.run(run)
        }
        return run
      } catch (error) {
        throw classify(error)
      }
    },
  }
}

const lovelaceOf = (utxo: { output: { amount: { unit: string; quantity: string }[] } }): bigint =>
  BigInt(utxo.output.amount.find((a) => a.unit === 'lovelace')?.quantity ?? '0')
