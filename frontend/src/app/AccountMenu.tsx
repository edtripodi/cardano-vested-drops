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

/** What a key does in the open menu: leave it (with the focus back on the avatar or not) or move to an item. */
export type MenuKeyAction = { close: 'refocus' | 'keep' } | { focus: number }

export function menuKeyAction(key: string, at: number): MenuKeyAction | null {
  switch (key) {
    case 'Escape': return { close: 'refocus' }
    case 'Tab': return { close: 'keep' }
    case 'ArrowDown': return { focus: at + 1 }
    case 'ArrowUp': return { focus: at < 0 ? -1 : at - 1 }
    case 'Home': return { focus: 0 }
    case 'End': return { focus: -1 }
    default: return null
  }
}

/** Applies a key of the open menu: closes it, or moves the focus around the items (wrapping at both ends). */
function handleMenuKey(e: KeyboardEvent, items: HTMLElement[], close: (returnFocus: boolean) => void) {
  const action = menuKeyAction(e.key, items.indexOf(document.activeElement as HTMLElement))
  if (!action) return
  if ('close' in action) {
    const refocus = action.close === 'refocus'
    if (refocus) e.preventDefault()
    close(refocus)
    return
  }
  e.preventDefault()
  items[(action.focus + items.length) % items.length]?.focus()
}

const menuIcon = (name: IconName) => <Icon name={name} className="menu-icon" />

function MenuButton({ icon, label, onClick, hint }: { icon: ReactNode; label: string; onClick: () => void; hint?: string }) {
  return (
    <button type="button" role="menuitem" className="menu-item" onClick={onClick}>
      {icon}
      <span>{label}</span>
      {hint && <span className="hint mono">{hint}</span>}
    </button>
  )
}

function MenuLink({ to, icon, label, current, onClick }: { to: string; icon: IconName; label: string; current: boolean; onClick: () => void }) {
  return (
    <Link to={to} role="menuitem" className="menu-item" aria-current={current ? 'page' : undefined} onClick={onClick}>
      {menuIcon(icon)}
      <span>{label}</span>
    </Link>
  )
}

function ThemeItem({ dark, onToggle }: { dark: boolean; onToggle: () => void }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={dark} className="menu-item" onClick={onToggle}>
      {menuIcon('moon')}
      <span>Dark theme</span>
      {dark && <Icon name="check" className="menu-check" />}
    </button>
  )
}

type WalletItemsProps = { wallet: WalletState; copied: boolean; act: (fn: () => void) => () => void; onCopyAddress: () => void; onDisconnect: () => void; onConnect: (name: string) => void }

/** What the wallet can do from the menu, and the separator under it when there is anything. */
function WalletItems({ wallet, copied, act, onCopyAddress, onDisconnect, onConnect }: WalletItemsProps) {
  const disconnect = <MenuButton icon={menuIcon('unplug')} label="Disconnect wallet" onClick={act(onDisconnect)} />
  let items: ReactNode = null
  if (wallet.status === 'connected') {
    items = (
      <>
        <MenuButton icon={menuIcon('copy')} label={copied ? 'Copied' : 'Copy address'} hint={shorten(wallet.address, 8, 4)} onClick={onCopyAddress} />
        {disconnect}
      </>
    )
  } else if (wallet.status === 'wrong-network') items = disconnect
  else if (wallet.status === 'disconnected' && wallet.available.length > 0)
    items = wallet.available.map((name) => (
      <MenuButton
        key={name}
        icon={<span className="face small" style={walletColor(name) ? { background: walletColor(name) } : undefined} aria-hidden="true">{walletLabel(name).charAt(0)}</span>}
        label={`Connect ${walletLabel(name)}`}
        onClick={act(() => onConnect(name))}
      />
    ))
  return items && (
    <>
      {items}
      <div role="separator" className="menu-sep" />
    </>
  )
}

type AvatarProps = { wallet: WalletState; open: boolean; onToggle: () => void; onOpen: () => void; ref: React.Ref<HTMLButtonElement> }

function Avatar({ wallet, open, onToggle, onOpen, ref }: AvatarProps) {
  const badge = wallet.status === 'connected' ? '' : wallet.status === 'wrong-network' ? 'bad' : null
  return (
    <button
      ref={ref}
      type="button"
      className="avatar"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? 'account-menu' : undefined}
      aria-label={`Account menu, ${statusText(wallet)}`}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' && !open) {
          e.preventDefault()
          onOpen()
        }
      }}
    >
      <Face wallet={wallet} />
      {badge !== null && <span className={`dot ${badge}`} aria-hidden="true" />}
    </button>
  )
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
  const act = (fn: () => void) => () => {
    close(false)
    fn()
  }

  useEffect(() => {
    if (open) itemsOf()[0]?.focus()
  }, [open])
  useEffect(() => () => clearTimeout(copiedTimer.current), [])

  const copyAddress = () => {
    onCopy()
    setCopied(true)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS)
  }

  return (
    <div className="account">
      {open && <div className="backdrop" data-backdrop onClick={() => close(false)} />}
      <Avatar ref={avatar} wallet={wallet} open={open} onToggle={() => setOpen(!open)} onOpen={() => setOpen(true)} />
      {open && (
        <div className="menu-panel" id="account-menu">
          <Identity wallet={wallet} />
          <div role="menu" aria-label="Account" ref={menu} onKeyDown={(e) => handleMenuKey(e, itemsOf(), close)}>
            <WalletItems wallet={wallet} copied={copied} act={act} onCopyAddress={copyAddress} onDisconnect={onDisconnect} onConnect={onConnect} />
            <MenuLink to="/" icon="list" label="Campaigns" current={campaignsCurrent} onClick={() => close(false)} />
            <MenuLink to="/me" icon="clock" label="My positions" current={positionsCurrent} onClick={() => close(false)} />
            <MenuLink to="/wallets" icon="wallet" label="Wallets" current={walletsCurrent} onClick={() => close(false)} />
            <div role="separator" className="menu-sep" />
            <ThemeItem dark={theme === 'dark'} onToggle={onToggleTheme} />
          </div>
        </div>
      )}
    </div>
  )
}
