// The parts of scripts/a11y-scan.mjs that need neither a browser nor the network.

/** What a person needs from an axe result to find the problem: the rule, how bad it is, where, and why. */
export const summarize = (list) =>
  list.map((v) => ({
    rule: v.id,
    impact: v.impact,
    nodes: v.nodes.map((n) => ({
      target: n.target.join(' '),
      html: n.html.slice(0, 140),
      why: (n.any[0] ?? n.all[0] ?? n.none[0] ?? {}).message,
    })),
  }))

/** The screens of the app; the detail and the claim need a campaign, and `only` keeps those that start with it. */
export function screenPaths(campaigns, only) {
  const id = campaigns[0]?.policyId
  if (!id) throw new Error('the relayer lists no campaign: the detail and claim screens cannot be scanned')
  const all = ['/', `/c/${id}`, `/c/${id}/claim`, '/sponsor/new', '/me', '/wallets', '/no-such-page']
  return only ? all.filter((p) => p.startsWith(only)) : all
}

export function reportLines(runs) {
  const lines = []
  for (const r of runs) {
    lines.push(`${r.path.replace(/[0-9a-f]{56}/, ':id').padEnd(22)} ${r.size.padEnd(9)} ${r.scheme.padEnd(5)} violations ${r.violations.length}  incomplete ${r.incomplete.length}  | ${r.seen}`)
    for (const [label, items] of [['VIOLATION', r.violations], ['incomplete', r.incomplete]])
      for (const v of items) for (const n of v.nodes) lines.push(`    ${label} ${v.rule} (${v.impact}) ${n.target}`, `      ${n.why ?? ''}`)
  }
  return lines
}

/** `incomplete` is what axe could not decide: it is shown and does not fail the scan. */
export const failed = (runs) => runs.some((r) => r.violations.length > 0)
