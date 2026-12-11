/**
 * Spacing scale (this project: 0, 2, 4 and the multiples of 8): every padding,
 * margin, gap and space utility, `style` object and `.css` declaration under
 * `src/` must use a step of the scale. A red here is fixed by changing the
 * class, never by adding an exception.
 */
import { ok } from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { SRC, cssOffScale, smallText, sourceFiles, styleOffScale, utilitiesOffScale } from './scale.mjs'

test('the walker reaches src/ and does not pass green on an empty tree', () => {
  const count = [...sourceFiles(SRC)].length
  ok(count >= 1, `src/: ${count} files, expected at least 1`)
})

test('the utility detector knows what the rule forbids and what it allows', () => {
  ok(utilitiesOffScale('px-2.5 gap-1.5 sm:mb-14 file:py-1.5 -mt-7 p-[18px] p-[1.1rem]').length === 7)
  ok(
    utilitiesOffScale(
      'p-4 sm:px-6 gap-0.5 -mx-2 space-y-24 mx-auto pb-[max(1rem,env(safe-area-inset-bottom))] pt-[12vh]',
    ).length === 0,
  )
})

test('the scale is the multiples of 8 (plus 2 and 4): 12 and 20 px are out', () => {
  ok(utilitiesOffScale('p-3 gap-5 sm:mx-3 -mt-5').length === 4)
  ok(utilitiesOffScale('p-0 p-0.5 p-1 p-2 p-4 p-6 p-8 p-10 p-12 p-16 p-20 p-24').length === 0)
  ok(cssOffScale('.a { padding: 0.75rem; gap: 1.25rem }').length === 2)
  ok(cssOffScale('.a { padding: 0.125rem 0.25rem 0.5rem 1rem; gap: 1.5rem 2rem 2.5rem 3rem 4rem 5rem 6rem }').length === 0)
  ok(styleOffScale("style={{ padding: '0.75rem', gap: '1.25rem' }}").length === 2)
})

test('the style detector knows what the rule forbids and what it allows', () => {
  ok(styleOffScale("style={{ padding: 13, marginTop: '0.7rem', gap: '1rem' }}").length === 2)
  ok(
    styleOffScale("style={{ padding: 0, marginTop: '0.5rem', gap: '1rem', paddingInlineStart: '1.5rem' }} width: '37%'")
      .length === 0,
  )
})

test('the css detector knows what the rule forbids and what it allows', () => {
  ok(cssOffScale('.a { padding: 0.625rem; margin-top: 0.7rem; gap: 0.8125rem 0.5rem }').length === 3)
  ok(
    cssOffScale(
      '.a { padding: 0.5rem 1rem; margin: 0 auto; gap: 1rem; padding-inline-start: var(--x); margin-bottom: calc(1rem + 3px); padding: 50% }',
    ).length === 0,
  )
})

test('the small-text detector knows what the rule forbids and what it allows', () => {
  ok(smallText('text-[0.7rem] .b { font-size: 0.6875rem } .c { font-size: 0.6rem }').length === 3)
  ok(smallText('text-xs text-[0.75rem] .b { font-size: 0.75rem } .c { font-size: 1rem }').length === 0)
})

test('all spacing and text in src/ is on the scale', () => {
  const errors = []
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf-8')
    const rel = relative(SRC, file)
    for (const hit of utilitiesOffScale(text)) errors.push(`${rel}  ${hit}`)
    for (const hit of styleOffScale(text)) errors.push(`${rel}  ${hit}`)
    for (const hit of smallText(text)) errors.push(`${rel}  ${hit}`)
    if (file.endsWith('.css')) for (const hit of cssOffScale(text)) errors.push(`${rel}  ${hit}`)
  }
  ok(errors.length === 0, `Off the scale (${errors.length}):\n${errors.join('\n')}`)
})
