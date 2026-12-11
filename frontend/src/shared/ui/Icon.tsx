const PATHS = {
  sun: { w: 2, d: ['M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'], circle: [12, 12, 4] },
  moon: { w: 2, d: ['M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z'] },
  check: { w: 3, d: ['M5 12l5 5 9-10'] },
  warn: { w: 3, d: ['M12 3l10 18H2z', 'M12 10v5M12 18v.5'] },
  copy: { w: 2, d: ['M5 15V6a2 2 0 0 1 2-2h9'], rect: [9, 9, 11, 11, 2] },
  unplug: { w: 2, d: ['M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0z', 'M12 16v5'] },
  wallet: { w: 2, d: ['M3 7a2 2 0 0 1 2-2h13v4', 'M3 7v11a2 2 0 0 0 2 2h14V9H5a2 2 0 0 1-2-2z'], circle: [16, 14.5, 1] },
  user: { w: 2, d: ['M4 21a8 8 0 0 1 16 0'], circle: [12, 8, 4] },
  list: { w: 2, d: ['M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'] },
  clock: { w: 2, d: ['M12 7v5l3 2'], circle: [12, 12, 9] },
  box: { w: 2, d: ['M3 7l9-4 9 4v10l-9 4-9-4z', 'M3 7l9 4 9-4M12 11v10'] },
  x: { w: 2, d: ['M6 6l12 12M18 6L6 18'] },
  spin: { w: 3, d: ['M12 3a9 9 0 1 0 9 9'] },
} as const

export type IconName = keyof typeof PATHS

type Shape = { w: number; d: readonly string[]; circle?: readonly number[]; rect?: readonly number[] }

/** Decorative icon (always `aria-hidden`); the control that holds it carries the accessible name. */
export function Icon({ name, className }: { name: IconName; className?: string }) {
  const shape: Shape = PATHS[name]
  const cls = name === 'spin' ? `${className ?? ''} spin`.trim() : className
  return (
    <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={shape.w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {shape.circle && <circle cx={shape.circle[0]} cy={shape.circle[1]} r={shape.circle[2]} />}
      {shape.rect && <rect x={shape.rect[0]} y={shape.rect[1]} width={shape.rect[2]} height={shape.rect[3]} rx={shape.rect[4]} />}
      {shape.d.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}
