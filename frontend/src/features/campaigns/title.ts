import { assetLabel, type AssetAmount } from '../../shared/format'

/** Campaigns carry no name on-chain: they are called after the tokens they distribute. */
export function campaignTitle(assets: readonly AssetAmount[]): string {
  const names = [...new Set(assets.map((a) => assetLabel(a.name)))]
  return names.length === 0 ? 'Campaign' : `${names.join(' + ')} drop`
}
