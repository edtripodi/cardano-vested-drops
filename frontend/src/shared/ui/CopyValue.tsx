import { useEffect, useRef, useState } from 'react'
import { shorten } from '../format'
import { Icon } from './Icon'

const COPIED_MS = 1500

/** A long identifier, shortened for reading, whole in the tooltip and on the clipboard. */
export function CopyValue({ value, what, head = 10, tail = 6 }: { value: string; what: string; head?: number; tail?: number }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = () => {
    void navigator.clipboard?.writeText(value)
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), COPIED_MS)
  }
  return (
    <span className="copyvalue">
      <span className="mono" title={value}>
        {shorten(value, head, tail)}
      </span>
      <button type="button" className="icon-btn" onClick={copy} aria-label={`Copy ${what}`}>
        <Icon name={copied ? 'check' : 'copy'} />
      </button>
      <span className="sr" role="status">{copied ? 'Copied' : ''}</span>
    </span>
  )
}
