import { createContext, useContext } from 'react'

/** Asks the shell to start (and confirm with the user) a wallet connection; screens never connect on their own. */
export const ConnectRequestContext = createContext<((name: string) => void) | null>(null)

export function useConnectRequest(): (name: string) => void {
  const request = useContext(ConnectRequestContext)
  if (!request) throw new Error('useConnectRequest must be used inside the app shell')
  return request
}
