// @vitest-environment node
/** A gate run on another Node than the project's runs again on the project's, or stops and says so (`pinned-node.mjs`). */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from 'vitest'
import { root } from '../changed-projects.mjs'
import { mutatedText } from '../mutation-plugin.mjs'
import { nodeFor, pinnedIn } from '../pinned-node.mjs'
import { withPnpm } from './support/fakePnpm.js'

const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')

test('the pinned version is read from the workspace file', () => {
  expect(pinnedIn(workspace)).toMatch(/^22\.\d+\.\d+$/)
  expect(pinnedIn("packages: []\nuseNodeVersion: '24.1.0'\n")).toBe('24.1.0')
  expect(pinnedIn('packages: []\n')).toBeUndefined()
})

test('only the pinned Node goes on, and pnpm is asked for it only where it is another', () => {
  let asked = 0
  const ask = () => {
    asked++
    return { version: '22.1.0', path: '/node22' }
  }
  const on = (pinned: string | undefined, running: string) =>
    nodeFor({ name: 'rules', pinned, running, ask })
  expect(on('22.1.0', '22.1.0')).toEqual({ here: true })
  expect(on(undefined, '26.5.0')).toEqual({ here: true })
  expect(asked).toBe(0)
  expect(on('22.1.0', '26.5.0')).toEqual({ again: '/node22' })
  expect(on('22.2.0', '26.5.0')).toEqual({
    problem:
      'rules: pnpm-workspace.yaml pins Node 22.2.0, this is Node 26.5.0, and pnpm gave Node 22.1.0',
  })
})

/** Runs `use` in a folder that holds this repository's scripts and a workspace file. */
const inWorkspace = (file: string, use: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'pinned-'))
  try {
    mkdirSync(join(dir, 'scripts'))
    for (const name of readdirSync(join(root, 'scripts')))
      if (name.endsWith('.mjs'))
        writeFileSync(join(dir, 'scripts', name), mutatedText(join(root, 'scripts', name)))
    writeFileSync(join(dir, 'package.json'), '{ "private": true, "type": "module" }')
    writeFileSync(join(dir, 'pnpm-workspace.yaml'), file)
    use(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('a program begun on another Node runs again on the pinned one, with its arguments, its exit status and that Node first on the path', () => {
  const pinned = pinnedIn(workspace)!
  inWorkspace(`packages: []\nuseNodeVersion: ${pinned}\n`, dir => {
    // The first run says it is Node 0.0.0; the second is what `pnpm` gave.
    writeFileSync(
      join(dir, 'program.mjs'),
      `import { existsSync, writeFileSync } from 'node:fs'
import { onPinnedNode } from ${JSON.stringify(pathToFileURL(join(dir, 'scripts/pinned-node.mjs')).href)}
import { spawnSync } from 'node:child_process'
if (!existsSync('begun')) {
  writeFileSync('begun', '')
  Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '0.0.0' } })
} else {
  // No \`node\` of the machine's to find: where it is the pinned one, as on CI, it would answer alike.
  process.env.PATH = process.cwd()
}
onPinnedNode({ name: 'program', root: process.cwd() })
const child = spawnSync('node', ['-p', 'process.versions.node'], { encoding: 'utf8' })
console.log(JSON.stringify([process.versions.node, child.stdout.trim(), process.argv.slice(2)]))
process.exit(3)
`,
    )
    const done = spawnSync(
      process.execPath,
      ['program.mjs', '--message', 'two words\nand "a" line'],
      {
        cwd: dir,
        encoding: 'utf8',
      },
    )
    expect(done.stderr).toBe('')
    expect(JSON.parse(done.stdout)).toEqual([
      pinned,
      pinned,
      ['--message', 'two words\nand "a" line'],
    ])
    expect(done.status).toBe(3)
  })
}, 60_000)

test('the rules gate stops where the pinned Node cannot be had', () => {
  inWorkspace('packages: []\nuseNodeVersion: 0.0.1\n', dir => {
    const done = spawnSync(process.execPath, [join(dir, 'scripts/rules.mjs'), '--table'], {
      cwd: dir,
      encoding: 'utf8',
      env: withPnpm(dir, "console.error('no such Node')\nprocess.exit(1)", process.env),
    })
    expect(done.stderr).toContain(
      `rules: pnpm-workspace.yaml pins Node 0.0.1, this is Node ${process.versions.node}, and pnpm gave no such Node`,
    )
    expect(done.stdout).toBe('')
    expect(done.status).toBe(2)
  })
}, 60_000)
