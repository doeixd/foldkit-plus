/**
 * Points Git at `.githooks` (the rules gate before each commit, the fix-message
 * check on each message). Run by the root `prepare` script, so `pnpm install`
 * installs them; outside a Git checkout (a tarball, a container) it does nothing.
 */
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' })
if (inside.status === 0 && inside.stdout.trim() === 'true') {
  const set = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root, stdio: 'inherit' })
  process.exit(set.status ?? 1)
}
