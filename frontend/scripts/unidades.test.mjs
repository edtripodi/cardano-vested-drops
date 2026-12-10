/**
 * Relative units only (decision of 2026-12-10): `rem`, `em`, `%`, `fr`,
 * `vh/vw/dvh`; media queries in `em`. No `px`, `cm`, `mm`, `pt`, `pc`, `in`
 * anywhere under `src/`, including Tailwind arbitrary values and the
 * 1 px utilities (`p-px`, `w-px`...). Hairlines are written `0.0625rem`.
 */
import { ok } from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'
import { test } from 'node:test'
import { SRC, absoluteUnits, sourceFiles } from './scale.mjs'

test('the detector knows what the rule forbids and what it allows', () => {
  ok(absoluteUnits('.a { width: 10px } .b { margin: 1cm } @media (min-width: 640px) {}').length === 3)
  ok(absoluteUnits('w-[300px] min-[640px]:flex p-px -mt-px border-[1pt] h-[2in]').length === 6)
  ok(absoluteUnits('.a { width: 20rem; border: 0.0625rem solid; height: 100dvh } @media (min-width: 40em) {}').length === 0)
  ok(absoluteUnits('px-4 py-2 gap-px-ish pxl 10pxx /* 12px in a comment */ // 3px').length === 0)
})

test('no absolute unit anywhere in src/', () => {
  const errors = []
  for (const file of sourceFiles(SRC)) {
    for (const hit of absoluteUnits(readFileSync(file, 'utf-8'))) errors.push(`${relative(SRC, file)}  ${hit}`)
  }
  ok(errors.length === 0, `Absolute units (${errors.length}):\n${errors.join('\n')}`)
})
