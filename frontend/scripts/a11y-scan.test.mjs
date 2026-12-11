import assert from 'node:assert/strict'
import { test } from 'node:test'
import { failed, reportLines, screenPaths, summarize } from './a11y-scan-lib.mjs'

const ID = 'ab'.repeat(28)

const axeViolation = (over = {}) => ({
  id: 'link-in-text-block',
  impact: 'serious',
  nodes: [{ target: ['.info', 'a'], html: 'x'.repeat(200), any: [{ message: 'low contrast' }], all: [], none: [] }],
  ...over,
})

test('summarize keeps the rule, the impact, where the node is and why axe objected', () => {
  const [one] = summarize([axeViolation()])
  assert.equal(one.rule, 'link-in-text-block')
  assert.equal(one.impact, 'serious')
  assert.equal(one.nodes[0].target, '.info a')
  assert.equal(one.nodes[0].html.length, 140)
  assert.equal(one.nodes[0].why, 'low contrast')
})

test('summarize takes the reason from whichever check axe filled in, and none when there is none', () => {
  const node = (checks) => ({ target: ['b'], html: '<b>', any: [], all: [], none: [], ...checks })
  assert.equal(summarize([{ id: 'r', impact: 'minor', nodes: [node({ all: [{ message: 'from all' }] })] }])[0].nodes[0].why, 'from all')
  assert.equal(summarize([{ id: 'r', impact: 'minor', nodes: [node({ none: [{ message: 'from none' }] })] }])[0].nodes[0].why, 'from none')
  assert.equal(summarize([{ id: 'r', impact: 'minor', nodes: [node({})] }])[0].nodes[0].why, undefined)
})

test('screenPaths lists the seven screens, with the campaign of the relayer in the two that need one', () => {
  const all = screenPaths([{ policyId: ID }])
  assert.equal(all.length, 7)
  assert.deepEqual(all.filter((p) => p.includes(ID)), [`/c/${ID}`, `/c/${ID}/claim`])
})

test('screenPaths narrows to the screens that start with --only, and says so when there is no campaign', () => {
  assert.deepEqual(screenPaths([{ policyId: ID }], '/wallets'), ['/wallets'])
  assert.deepEqual(screenPaths([{ policyId: ID }], '/c/'), [`/c/${ID}`, `/c/${ID}/claim`])
  assert.throws(() => screenPaths([]), /lists no campaign/)
})

test('reportLines names the screen, its size and scheme, and every violation under it, with the ID shortened', () => {
  const runs = [
    { path: `/c/${ID}`, size: '420x729', scheme: 'dark', seen: 'Campaigns / x', violations: summarize([axeViolation()]), incomplete: [] },
    { path: '/me', size: '1280x800', scheme: 'light', seen: 'My positions', violations: [], incomplete: summarize([axeViolation({ id: 'label-content-name-mismatch' })]) },
  ]
  const text = reportLines(runs).join('\n')
  assert.match(text, /\/c\/:id\s+420x729\s+dark\s+violations 1\s+incomplete 0/)
  assert.match(text, /VIOLATION link-in-text-block \(serious\) \.info a/)
  assert.match(text, /incomplete label-content-name-mismatch/)
  assert.doesNotMatch(text, new RegExp(ID))
})

test('failed is true only when some screen has a violation: incomplete does not fail the scan', () => {
  assert.equal(failed([{ violations: [], incomplete: summarize([axeViolation()]) }]), false)
  assert.equal(failed([{ violations: [], incomplete: [] }, { violations: summarize([axeViolation()]), incomplete: [] }]), true)
  assert.equal(failed([]), false)
})
