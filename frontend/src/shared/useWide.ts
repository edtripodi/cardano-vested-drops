import { useSyncExternalStore } from 'react'

const QUERY = '(min-width: 48em)'

function subscribe(onChange: () => void) {
  if (typeof matchMedia !== 'function') return () => {}
  const list = matchMedia(QUERY)
  list.addEventListener('change', onChange)
  return () => list.removeEventListener('change', onChange)
}

/** True from 48 em up; true too where the browser cannot tell (tests). */
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => typeof matchMedia !== 'function' || matchMedia(QUERY).matches,
    () => true,
  )
}
