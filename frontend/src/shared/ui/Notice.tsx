import type { ReactNode } from 'react'
import { ApiError } from '../api/client'
import { Icon } from './Icon'

type Tone = 'ok' | 'info' | 'warn' | 'bad'

/** A message block. Pass `live` for something that appears after the page is already read. */
export function Notice({ tone, title, children, live }: { tone: Tone; title: string; children?: ReactNode; live?: 'status' | 'alert' }) {
  return (
    <div className={`notice ${tone}`} role={live}>
      <Icon name={tone === 'ok' ? 'check' : tone === 'info' ? 'clock' : 'warn'} />
      <div>
        <p className="notice-title">{title}</p>
        {children}
      </div>
    </div>
  )
}

/** What to tell the user about a failed request: our own words, never the server's. */
export function errorText(error: unknown): string {
  if (error instanceof ApiError && error.code === 'NETWORK') return 'The server could not be reached. Check your connection and try again.'
  if (error instanceof ApiError && error.code === 'RATE_LIMITED') return 'Too many requests. Wait a moment and try again.'
  return 'Something went wrong on the server. Try again in a moment.'
}

export function ErrorNotice({ title, error, onRetry }: { title: string; error: unknown; onRetry: () => void }) {
  return (
    <Notice tone="bad" title={title} live="alert">
      <p>{errorText(error)}</p>
      <p className="notice-actions">
        <button type="button" className="btn secondary" onClick={onRetry}>
          Try again
        </button>
      </p>
    </Notice>
  )
}

export function Loading({ label, lines = 1 }: { label: string; lines?: number }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr">{label}</span>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton" aria-hidden="true" />
      ))}
    </div>
  )
}
