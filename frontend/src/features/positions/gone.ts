import type { Api } from '../../shared/api/client'
import type { Position } from '../../shared/api/schemas'

const PAGE = 50

/**
 * True once the relayer no longer lists the output. A withdrawal spends it, so its absence is how the
 * app knows the relayer caught up (it may serve the old list for a few seconds). A failed read throws:
 * not being able to ask is not the same as the output being gone.
 */
export async function positionGone(api: Pick<Api, 'positions'>, hash: string, utxo: Position['utxo']): Promise<boolean> {
  for (let offset = 0; ; offset += PAGE) {
    const page = await api.positions(hash, { limit: PAGE, offset })
    if (page.positions.some((p) => p.utxo.txHash === utxo.txHash && p.utxo.outputIndex === utxo.outputIndex)) return false
    if (offset + PAGE >= page.total) return true
  }
}
