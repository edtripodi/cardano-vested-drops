import type * as MeshCore from '@meshsdk/core'

export type Chain = 'proxy' | 'koios'

type Mesh = Pick<typeof MeshCore, 'BlockfrostProvider' | 'KoiosProvider'>

type Options = { chain: Chain; chainUrl: string }

/**
 * Both read the chain through the relayer: it holds the key and lets through only
 * the routes the flows need. `chain` says which API its provider speaks, so which
 * of Mesh's providers builds the requests.
 */
export function chainProvider(mesh: Mesh, { chain, chainUrl }: Options) {
  const url = new URL(chainUrl, window.location.origin).toString().replace(/\/+$/, '')
  if (chain === 'proxy') return new mesh.BlockfrostProvider(url)
  const provider = new mesh.KoiosProvider(url)
  // Without a token Mesh still sends "Bearer undefined"; the relayer sends its own upstream.
  const http = (provider as unknown as { _axiosInstance?: { defaults: { headers: Record<string, unknown> } } })._axiosInstance
  if (!http) throw new Error('Unsupported @meshsdk/provider: cannot reach its HTTP client.')
  delete http.defaults.headers.Authorization
  return provider
}
