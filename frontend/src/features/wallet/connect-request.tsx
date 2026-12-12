import { createContext, useContext } from 'react'

/** Asks the shell to start (and confirm with the user) a wallet connection; screens never connect on their own. */
export const ConnectRequestContext = createContext<((name: string) => void) | null>(null)

export function useConnectRequest(): (name: string) => void {
  const request = useContext(ConnectRequestContext)
  if (!request) throw new Error('useConnectRequest must be used inside the app shell')
  return request
}

/** Asks the shell to confirm and end the wallet session. */
export const DisconnectRequestContext = createContext<(() => void) | null>(null)

export function useDisconnectRequest(): () => void {
  const request = useContext(DisconnectRequestContext)
  if (!request) throw new Error('useDisconnectRequest must be used inside the app shell')
  return request
}
