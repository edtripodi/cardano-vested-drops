/** Wallet session states (docs/06 Q18). Preprod and preview share CIP-30 networkId 0. */
export type WalletState =
  | { status: 'unavailable'; available: string[] }
  | { status: 'disconnected'; available: string[] }
  | { status: 'connecting'; name: string; available: string[] }
  | { status: 'connected'; name: string; address: string; available: string[] }
  | { status: 'wrong-network'; name: string; available: string[] }

export type WalletEvent =
  | { type: 'detected'; names: string[] }
  | { type: 'connect'; name: string }
  | { type: 'connected'; address: string; networkId: number }
  | { type: 'connect-failed' }
  | { type: 'disconnect' }

export const initialWallet: WalletState = { status: 'unavailable', available: [] }

export function walletReducer(state: WalletState, event: WalletEvent): WalletState {
  switch (event.type) {
    case 'detected':
      if (state.status !== 'unavailable' && state.status !== 'disconnected') return state
      return event.names.length === 0 ? state : { status: 'disconnected', available: event.names }
    case 'connect':
      if (state.status !== 'disconnected' || !state.available.includes(event.name)) return state
      return { status: 'connecting', name: event.name, available: state.available }
    case 'connected':
      if (state.status !== 'connecting') return state
      return event.networkId === 0
        ? { status: 'connected', name: state.name, address: event.address, available: state.available }
        : { status: 'wrong-network', name: state.name, available: state.available }
    case 'connect-failed':
      return state.status === 'connecting' ? { status: 'disconnected', available: state.available } : state
    case 'disconnect':
      return state.status === 'connecting' || state.status === 'connected' || state.status === 'wrong-network'
        ? { status: 'disconnected', available: state.available }
        : state
  }
}
