/**
 * Detectors shared by the spacing (`espaciado`) and units (`unidades`) tests.
 * Pure functions over source text, so the tests can feed them known-bad input.
 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
export const SRC = join(ROOT, 'src')

/** Spacing scale of this project: 0, 2, 4 and the multiples of 8 (8, 16, 24, 32, 40, 48, 64, 80, 96 px). */
const TAILWIND_STEPS = new Set(['0', '0.5', '1', '2', '4', '6', '8', '10', '12', '16', '20', '24'])
const STEPS_PX = new Set([0, 2, 4, 8, 16, 24, 32, 40, 48, 64, 80, 96])

/** Arbitrary values that depend on the device, not on a design step. */
const DEVICE_ARBITRARY = /^\[(?=.*(?:env\(safe-area|\d(?:vh|vw|dvh|svh)\b))[^\]]+\]$/

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
const toPx = (n, unit) => Math.round(Math.abs(Number(n)) * (unit === 'rem' || unit === 'em' ? 16 : 1) * 1000) / 1000

export function* sourceFiles(dir) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* sourceFiles(path)
    else if (/\.(tsx|ts|css)$/.test(name) && !name.endsWith('.d.ts')) yield path
  }
}

const UTILITY =
  /(?<![\w[-])(?:[a-z0-9-]+:)*-?(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y)-(\[[^\]]+\]|\d+(?:\.\d+)?|px|auto)(?![\w.\]-])/g

/** Tailwind spacing utilities whose step is not in the scale. */
export function utilitiesOffScale(text) {
  const hits = []
  for (const [utility, value] of stripComments(text).matchAll(UTILITY)) {
    if (value === 'auto' || TAILWIND_STEPS.has(value)) continue
    if (value.startsWith('[') && DEVICE_ARBITRARY.test(value)) continue
    hits.push(utility)
  }
  return hits
}

const STYLE_SPACING =
  /\b(?:padding|margin|gap|rowGap|columnGap)(?:Top|Right|Bottom|Left|Inline|Block)?(?:Start|End)?\s*:\s*(['"`]?)(-?\d+(?:\.\d+)?)(px|rem|em)?\1\s*[,}\n]/g

/** Spacing in a `style` object: a bare number is px, so only 0 is allowed; strings must be a step in rem. */
export function styleOffScale(text) {
  const hits = []
  for (const [match, , number, unit] of stripComments(text).matchAll(STYLE_SPACING)) {
    const px = toPx(number, unit)
    if (px !== 0 && (!unit || !STEPS_PX.has(px))) hits.push(match.trim())
  }
  return hits
}

const CSS_SPACING =
  /\b(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block)(?:-(?:start|end))?)?\s*:\s*([^;}]+)/g

/** Spacing in a `.css`: each px/rem/em value must be a step. `var()`, `calc()`, `env()`, `auto` and `%` are left alone. */
export function cssOffScale(text) {
  const hits = []
  for (const [declaration, values] of stripComments(text).matchAll(CSS_SPACING)) {
    if (/\b(?:var|calc|env|max|min|clamp)\(/.test(values)) continue
    for (const [, number, unit] of values.matchAll(/(-?\d*\.?\d+)(px|rem|em)\b/g)) {
      if (!STEPS_PX.has(toPx(number, unit))) {
        hits.push(declaration.trim())
        break
      }
    }
  }
  return hits
}

/** Text smaller than 12 px (0.75rem): `text-[0.7rem]`, `font-size: 0.6rem`, `fontSize: 11`. */
export function smallText(text) {
  const hits = []
  const src = stripComments(text)
  for (const [m, n, unit] of src.matchAll(/(?<![\w-])text-\[(\d*\.?\d+)(px|rem|em)\]/g)) if (toPx(n, unit) < 12) hits.push(m)
  for (const [m, n, unit] of src.matchAll(/\bfont-size\s*:\s*(\d*\.?\d+)(px|rem|em)\b/g)) if (toPx(n, unit) < 12) hits.push(m)
  for (const [m, n, unit] of src.matchAll(/\bfontSize\s*:\s*['"`]?(\d+(?:\.\d+)?)(px|rem|em)?['"`]?/g)) if (toPx(n, unit) < 12) hits.push(m)
  return hits
}

const ABSOLUTE_UNIT = /(?<![\w.#-])\d*\.?\d+(?:px|cm|mm|pt|pc|in)\b/g
const ONE_PX_UTILITY = /(?<![\w-])(?:[a-z0-9-]+:)*-?[a-z]+(?:-[a-z]+)*-px(?![\w-])/g

/** Absolute units (and Tailwind's 1 px utilities such as `p-px`, `w-px`). */
export function absoluteUnits(text) {
  const src = stripComments(text)
  return [...src.matchAll(ABSOLUTE_UNIT), ...src.matchAll(ONE_PX_UTILITY)].map((m) => m[0])
}
