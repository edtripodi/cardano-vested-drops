import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from 'react'
import type { WalletAdapter } from './adapter'
import { forgetWallet, rememberWallet, rememberedWallet } from './remembered'
import { initialWallet, walletReducer, type WalletState } from './wallet-reducer'

type WalletApi = { wallet: WalletState; connect: (name: string) => void; disconnect: () => void }

const WalletContext = createContext<WalletApi | null>(null)

// Extensions inject `window.cardano` after the page starts, so detect again shortly after load.
const REDETECT_MS = [500, 1500]

export function WalletProvider({ adapter, children }: { adapter: WalletAdapter; children: ReactNode }) {
  const [wallet, dispatch] = useReducer(walletReducer, initialWallet)
  const attempt = useRef(0)
  const resumed = useRef(false)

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
          if (attempt.current !== mine) return
          rememberWallet(name)
          dispatch({ type: 'connected', address, networkId })
        },
        () => {
          if (attempt.current !== mine) return
          forgetWallet()
          dispatch({ type: 'connect-failed' })
        },
      )
    },
    [adapter],
  )

  // After a reload, bring back the wallet the user connected, but only if it already authorized this
  // site: the extension then answers without asking anything.
  useEffect(() => {
    if (resumed.current || wallet.status !== 'disconnected') return
    const name = rememberedWallet()
    if (name === null || !wallet.available.includes(name)) return
    resumed.current = true
    adapter.isAuthorized?.(name).then(
      (authorized) => (authorized ? connect(name) : forgetWallet()),
      forgetWallet,
    )
  }, [adapter, wallet, connect])

  const disconnect = useCallback(() => {
    attempt.current++
    forgetWallet()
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
