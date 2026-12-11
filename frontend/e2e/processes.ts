import { type ChildProcess, spawn } from 'node:child_process'

export type Spawned = { child: ChildProcess; stop: () => Promise<void>; output: () => string }

/** Starts a command and resolves with the first match of `ready` in its output. Its own process group, so `stop` ends the whole tree. */
export function start(
  command: string,
  args: string[],
  options: { cwd: string; env: Record<string, string>; ready: RegExp; timeoutMs: number },
): Promise<Spawned & { match: RegExpMatchArray }> {
  const child = spawn(command, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let text = ''
  const stop = () =>
    new Promise<void>((done) => {
      if (child.exitCode !== null || child.pid === undefined) return done()
      child.once('exit', () => done())
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch {
        done()
      }
      setTimeout(() => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
        } catch {
          // already gone
        }
        done()
      }, 5000).unref()
    })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${command} ${args.join(' ')} did not become ready:\n${text.slice(-1500)}`)), options.timeoutMs)
    const onData = (chunk: Buffer) => {
      text += chunk.toString()
      const match = text.match(options.ready)
      if (match) {
        clearTimeout(timer)
        resolve({ child, stop, output: () => text, match })
      }
    }
    child.stdout!.on('data', onData)
    child.stderr!.on('data', onData)
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`${command} exited with ${code} before it was ready:\n${text.slice(-1500)}`))
    })
  })
}
