import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'
import type { WalletAdapter } from './adapter'
import { initialWallet, walletReducer, type WalletState } from './wallet-reducer'

type WalletApi = { wallet: WalletState; connect: (name: string) => void; disconnect: () => void }

const WalletContext = createContext<WalletApi | null>(null)

// Extensions inject `window.cardano` after the page starts, so detect again shortly after load.
const REDETECT_MS = [500, 1500]

export function WalletProvider({ adapter, children }: { adapter: WalletAdapter; children: ReactNode }) {
  const [wallet, dispatch] = useReducer(walletReducer, initialWallet)
  const attempt = useRef(0)

  useEffect(() => {
    const detect = () => dispatch({ type: 'detected', names: adapter.detect() })
    detect()
    const timers = REDETECT_MS.map((ms) => setTimeout(detect, ms))
    return () => timers.forEach(clearTimeout)
  }, [adapter])

  const connect = useCallback(
    (name: string) => {
      const mine = ++attempt.current
      dispatch({ type: 'connect', name })
      adapter.connect(name).then(
        ({ address, networkId }) => {
          if (attempt.current === mine) dispatch({ type: 'connected', address, networkId })
        },
        () => {
          if (attempt.current === mine) dispatch({ type: 'connect-failed' })
        },
      )
    },
    [adapter],
  )

  const disconnect = useCallback(() => {
    attempt.current++
    adapter.disconnect?.()
    dispatch({ type: 'disconnect' })
  }, [adapter])

  const value = useMemo(() => ({ wallet, connect, disconnect }), [wallet, connect, disconnect])
  return <WalletContext value={value}>{children}</WalletContext>
}

export function useWallet(): WalletApi {
  const value = useContext(WalletContext)
  if (!value) throw new Error('useWallet must be used inside <WalletProvider>')
  return value
}
