/**
 * The Node a check runs on: the one `pnpm-workspace.yaml` pins
 * (`useNodeVersion`), which `pnpm` and CI take. A hook or a script that says
 * `node` takes the machine's, where a check can pass that fails on the
 * project's: `node:sqlite` reads a text with a NUL whole on Node 26 and cut
 * short on Node 22.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { ownCommandLine } from './flags.mjs'

/** The version a `pnpm-workspace.yaml` pins, or undefined where it pins none. */
export const pinnedIn = text => /^useNodeVersion:\s*["']?([\w.-]+)/m.exec(text)?.[1]

/** pnpm's Node for the workspace at `root`: its version and where it is, or why pnpm gave none. */
const fromPnpm = root => {
  const asked = spawnSync('pnpm exec node -p "process.versions.node + process.execPath"', {
    cwd: root,
    shell: true,
    encoding: 'utf8',
  })
  const [, version, path] = /^(\d+\.\d+\.\d+)(.+)$/m.exec(asked.stdout ?? '') ?? []
  return path === undefined
    ? { why: `${asked.stdout ?? ''}${asked.stderr ?? ''}`.trim() || String(asked.error) }
    : { version, path: path.trim() }
}

/**
 * What the program `name` does on the Node `running`: goes on (`here`), starts
 * again on the pinned one (`again`), or stops (`problem`). `ask` finds pnpm's
 * Node, and is asked only where the versions differ.
 */
export const nodeFor = ({ name, pinned, running, ask }) => {
  if (pinned === undefined || pinned === running) return { here: true }
  const found = ask()
  return found.version === pinned
    ? { again: found.path }
    : {
        problem: `${name}: pnpm-workspace.yaml pins Node ${pinned}, this is Node ${running}, and pnpm gave ${found.why ?? `Node ${found.version}`}`,
      }
}

/**
 * Has the program `name` run on the Node the workspace at `root` pins: goes on
 * where it does, else runs it again there with the same arguments and exits as
 * it does. Whatever the program starts as `node` takes that Node too.
 */
export const onPinnedNode = ({ name, root }) => {
  const file = join(root, 'pnpm-workspace.yaml')
  const { again, problem } = nodeFor({
    name,
    pinned: existsSync(file) ? pinnedIn(readFileSync(file, 'utf8')) : undefined,
    running: process.versions.node,
    ask: () => fromPnpm(root),
  })
  if (problem !== undefined) {
    console.error(problem)
    process.exit(2)
  }
  const node = again ?? process.execPath
  process.env.PATH = `${dirname(node)}${delimiter}${process.env.PATH}`
  if (again === undefined) return
  const done = spawnSync(again, ownCommandLine(), {
    stdio: 'inherit',
  })
  process.exit(done.status ?? 1)
}
