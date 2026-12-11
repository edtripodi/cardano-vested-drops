import { useCallback, useState } from 'react'

export type Theme = 'light' | 'dark'

const KEY = 'theme'
const isTheme = (v: unknown): v is Theme => v === 'light' || v === 'dark'

function stored(): Theme | undefined {
  try {
    const v = localStorage.getItem(KEY)
    return isTheme(v) ? v : undefined
  } catch {
    return undefined
  }
}

function apply(theme: Theme | undefined) {
  if (theme) document.documentElement.dataset.theme = theme
  else delete document.documentElement.dataset.theme
}

/** The chosen theme, or the system one until the user chooses. */
export function useTheme(): [Theme, () => void] {
  const [chosen, setChosen] = useState<Theme | undefined>(() => {
    const initial = stored()
    apply(initial)
    return initial
  })
  const system: Theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  const theme = chosen ?? system

  const toggle = useCallback(() => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    apply(next)
    try {
      localStorage.setItem(KEY, next)
    } catch {
      /* private mode: the choice just lasts for this visit */
    }
    setChosen(next)
  }, [theme])

  return [theme, toggle]
}
