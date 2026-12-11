import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { walletColor } from '../features/wallet/brand'
import type { WalletState } from '../features/wallet/wallet-reducer'
import { shorten, walletLabel } from '../shared/format'
import { Icon, type IconName } from '../shared/ui/Icon'

type Props = {
  wallet: WalletState
  theme: 'light' | 'dark'
  campaignsCurrent: boolean
  positionsCurrent: boolean
  walletsCurrent: boolean
  onConnect: (name: string) => void
  onDisconnect: () => void
  onCopy: () => void
  onToggleTheme: () => void
}

const COPIED_MS = 1500

function Face({ wallet, className }: { wallet: WalletState; className?: string }) {
  const color = 'name' in wallet ? walletColor(wallet.name) : undefined
  const initial = 'name' in wallet ? walletLabel(wallet.name).charAt(0) : undefined
  const cls = `face ${className ?? ''}`.trim()
  if (wallet.status === 'connected') return <span className={cls} style={color ? { background: color } : undefined} aria-hidden="true">{initial}</span>
  if (wallet.status === 'wrong-network') return <span className={`${cls} bad`} aria-hidden="true"><Icon name="warn" /></span>
  if (wallet.status === 'connecting') return <span className={`${cls} neutral`} aria-hidden="true"><Icon name="spin" /></span>
  return <span className={`${cls} neutral`} aria-hidden="true"><Icon name={wallet.status === 'unavailable' ? 'wallet' : 'user'} /></span>
}

function Identity({ wallet }: { wallet: WalletState }) {
  let title: string
  let lines: ReactNode
  switch (wallet.status) {
    case 'connected':
      title = walletLabel(wallet.name)
      lines = (
        <>
          <p className="muted">Connected · preprod</p>
          <p className="mono muted" title={wallet.address}>{shorten(wallet.address, 12, 6)}</p>
        </>
      )
      break
    case 'wrong-network':
      title = 'Wrong network'
      lines = <p className="muted">Switch your wallet to a preprod account, then reconnect.</p>
      break
    case 'connecting':
      title = `Connecting ${walletLabel(wallet.name)}…`
      lines = <p className="muted">Approve the request in your wallet.</p>
      break
    case 'unavailable':
      title = 'No wallet found'
      lines = <p className="muted">Install a CIP-30 wallet (Lace, Eternl), create a preprod account and reload.</p>
      break
    case 'disconnected':
      title = 'Not connected'
      lines = <p className="muted">Connect a wallet to see your allocation.</p>
      break
  }
  return (
    <div className="menu-id" role={wallet.status === 'connecting' ? 'status' : undefined}>
      <Face wallet={wallet} className="large" />
      <div>
        <p><strong>{title}</strong></p>
        {lines}
      </div>
    </div>
  )
}

function statusText(wallet: WalletState): string {
  switch (wallet.status) {
    case 'connected': return `${walletLabel(wallet.name)} connected on preprod`
    case 'wrong-network': return 'wrong network'
    case 'connecting': return `connecting ${walletLabel(wallet.name)}`
    case 'unavailable': return 'no wallet found'
    case 'disconnected': return 'wallet not connected'
  }
}

export function AccountMenu({ wallet, theme, campaignsCurrent, positionsCurrent, walletsCurrent, onConnect, onDisconnect, onCopy, onToggleTheme }: Props) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const avatar = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const itemsOf = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
  const close = (returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) avatar.current?.focus()
  }

  useEffect(() => {
    if (open) itemsOf()[0]?.focus()
  }, [open])
  useEffect(() => () => clearTimeout(copiedTimer.current), [])

  const onMenuKey = (e: KeyboardEvent) => {
    const all = itemsOf()
    const at = all.indexOf(document.activeElement as HTMLElement)
    const go = (i: number) => {
      e.preventDefault()
      all[(i + all.length) % all.length]?.focus()
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      close(true)
    } else if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(-1)
    else if (e.key === 'Tab') close(false)
  }

  const item = (key: string, icon: ReactNode, label: string, onClick: () => void, hint?: string) => (
    <button key={key} type="button" role="menuitem" className="menu-item" onClick={onClick}>
      {icon}
      <span>{label}</span>
      {hint && <span className="hint mono">{hint}</span>}
    </button>
  )
  const act = (fn: () => void) => () => {
    close(false)
    fn()
  }
  const iconOf = (name: IconName) => <Icon name={name} className="menu-icon" />

  const walletItems =
    wallet.status === 'connected'
      ? [
          item(
            'copy',
            iconOf('copy'),
            copied ? 'Copied' : 'Copy address',
            () => {
              onCopy()
              setCopied(true)
              clearTimeout(copiedTimer.current)
              copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS)
            },
            shorten(wallet.address, 8, 4),
          ),
          item('disconnect', iconOf('unplug'), 'Disconnect wallet', act(onDisconnect)),
        ]
      : wallet.status === 'wrong-network'
        ? [item('disconnect', iconOf('unplug'), 'Disconnect wallet', act(onDisconnect))]
        : wallet.status === 'disconnected'
          ? wallet.available.map((name) =>
              item(
                `connect-${name}`,
                <span className="face small" style={walletColor(name) ? { background: walletColor(name) } : undefined} aria-hidden="true">{walletLabel(name).charAt(0)}</span>,
                `Connect ${walletLabel(name)}`,
                act(() => onConnect(name)),
              ),
            )
          : []

  return (
    <div className="account">
      {open && <div className="backdrop" data-backdrop onClick={() => close(false)} />}
      <button
        ref={avatar}
        type="button"
        className="avatar"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? 'account-menu' : undefined}
        aria-label={`Account menu, ${statusText(wallet)}`}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        <Face wallet={wallet} />
        {(wallet.status === 'connected' || wallet.status === 'wrong-network') && <span className={`dot ${wallet.status === 'wrong-network' ? 'bad' : ''}`} aria-hidden="true" />}
      </button>
      {open && (
        <div className="menu-panel" id="account-menu">
          <Identity wallet={wallet} />
          <div role="menu" aria-label="Account" ref={menu} onKeyDown={onMenuKey}>
            {walletItems}
            {walletItems.length > 0 && <div role="separator" className="menu-sep" />}
            <Link to="/" role="menuitem" className="menu-item" aria-current={campaignsCurrent ? 'page' : undefined} onClick={() => close(false)}>
              {iconOf('list')}
              <span>Campaigns</span>
            </Link>
            <Link to="/me" role="menuitem" className="menu-item" aria-current={positionsCurrent ? 'page' : undefined} onClick={() => close(false)}>
              {iconOf('clock')}
              <span>My positions</span>
            </Link>
            <Link to="/wallets" role="menuitem" className="menu-item" aria-current={walletsCurrent ? 'page' : undefined} onClick={() => close(false)}>
              {iconOf('wallet')}
              <span>Wallets</span>
            </Link>
            <div role="separator" className="menu-sep" />
            <button type="button" role="menuitemcheckbox" aria-checked={theme === 'dark'} className="menu-item" onClick={onToggleTheme}>
              {iconOf('moon')}
              <span>Dark theme</span>
              {theme === 'dark' && <Icon name="check" className="menu-check" />}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
