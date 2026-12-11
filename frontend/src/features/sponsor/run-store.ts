import { runSchema, type Run } from './plan'

const KEY = 'vd.sponsor.runs.v1'
const KEEP = 20

/** The runs of this browser, newest first. A damaged entry is dropped, never trusted. */
export function loadRuns(storage: Storage = localStorage): Run[] {
  let raw: unknown
  try {
    raw = JSON.parse(storage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const runs: Run[] = []
  for (const entry of raw) {
    const parsed = runSchema.safeParse(entry)
    if (parsed.success) runs.push(parsed.data)
  }
  return runs
}

/** Keep `run`, replacing the one with its id. Storage that refuses (full, private mode) only costs the resume. */
export function saveRun(run: Run, storage: Storage = localStorage): void {
  const others = loadRuns(storage).filter((r) => r.id !== run.id)
  try {
    storage.setItem(KEY, JSON.stringify([run, ...others].slice(0, KEEP)))
  } catch {
    // The run still goes on in memory.
  }
}
