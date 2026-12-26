// @vitest-environment node
/**
 * The CLI as npx runs it: built by this package's own config, then started
 * in folders whose ancestor holds an `effect` that is not ours. With
 * `--legacy-peer-deps` npx installs no peers, Node walks up to that ancestor,
 * and an Effect 3 there crashed the CLI before it printed anything (#200).
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'tsdown'
import { afterAll, beforeAll, expect, test } from 'vitest'
import configs from '../tsdown.config.js'

const packageDir = resolve(import.meta.dirname, '..')
const root = mkdtempSync(join(tmpdir(), 'foldkit-plus-cli-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

// The package as npx unpacks it: its manifest beside the built CLI.
const installed = join(root, 'node_modules', 'foldkit-plus')
const run = (folder: string, args: ReadonlyArray<string>, node: ReadonlyArray<string> = []) =>
  spawnSync(process.execPath, [...node, join(installed, 'dist', 'cli.mjs'), ...args], {
    cwd: folder,
    encoding: 'utf8',
  })

beforeAll(async () => {
  const cli = [configs].flat().find(config => config.entry?.toString() === 'src/cli.ts')
  if (cli === undefined) throw new Error('tsdown.config.ts has no build of src/cli.ts')
  await build({
    ...cli,
    config: false,
    cwd: packageDir,
    outDir: join(installed, 'dist'),
    logLevel: 'silent',
  })
  copyFileSync(join(packageDir, 'package.json'), join(installed, 'package.json'))
  // The ancestor's `effect`, which throws if anything imports it.
  const stranger = join(root, 'node_modules', 'effect')
  mkdirSync(stranger, { recursive: true })
  writeFileSync(
    join(stranger, 'package.json'),
    JSON.stringify({ name: 'effect', version: '3.19.8', type: 'module', exports: './index.js' }),
  )
  writeFileSync(join(stranger, 'index.js'), "throw new Error('the ancestor effect was loaded')\n")
  // A project with one package installed, and its README.
  const app = join(root, 'app')
  const remote = join(app, 'node_modules', 'foldkit-remote')
  mkdirSync(remote, { recursive: true })
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({ name: 'app', dependencies: { 'foldkit-remote': '2.0.0' } }),
  )
  writeFileSync(
    join(remote, 'package.json'),
    JSON.stringify({ name: 'foldkit-remote', version: '2.0.0' }),
  )
  writeFileSync(join(remote, 'README.md'), '# Remote\n\n## Preloading\n\nCall `Data.preload`.\n')
}, 120_000)

test('the built CLI prints its guide beneath an ancestor `effect` it must not load', () => {
  const empty = join(root, 'empty')
  mkdirSync(empty)
  const setup = run(empty, ['setup'])
  expect(setup.stderr).toBe('')
  expect(setup.status).toBe(0)
  expect(setup.stdout).toMatch(/^# Foldkit Plus \d+\.\d+\.\d+: setup/)
})

test('the built CLI answers from the installed docs, and fails on nothing found', () => {
  const app = join(root, 'app')
  const found = run(app, ['docs', 'Data.preload'])
  expect(found.stderr).toBe('')
  expect(found.status).toBe(0)
  expect(found.stdout).toContain('From foldkit-remote@2.0.0 README.md › Remote › Preloading')

  const json = JSON.parse(run(app, ['docs', 'preloading', '--json']).stdout)
  expect(json.sections[0]).toMatchObject({ source: 'foldkit-remote@2.0.0 README.md', line: 3 })

  const missing = run(app, ['docs', 'zebra'])
  expect(missing.status).toBe(1)
  expect(missing.stderr).toContain('matches "zebra"')

  const unknown = run(app, ['docs', '--list', 'mirror'])
  expect(unknown.status).toBe(1)
  expect(unknown.stderr).toContain('The topics are: remote.')
})

// A project whose installed `foldkit-plus` ships a skill and a guide, and keeps an older skill of its own.
const shippedApp = () => {
  const app = join(root, 'shipped-app')
  const plus = join(app, 'node_modules', 'foldkit-plus')
  mkdirSync(join(plus, 'skill', 'references'), { recursive: true })
  mkdirSync(join(plus, 'guides'), { recursive: true })
  mkdirSync(join(app, '.agents', 'skills', 'foldkit-plus'), { recursive: true })
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({ name: 'shipped', dependencies: { 'foldkit-plus': '5.0.0' } }),
  )
  writeFileSync(
    join(plus, 'package.json'),
    JSON.stringify({ name: 'foldkit-plus', version: '5.0.0' }),
  )
  writeFileSync(
    join(plus, 'skill', 'SKILL.md'),
    "---\nname: foldkit-plus\nmetadata:\n  version: '5.1.0'\n---\n# Skill\n\n## Owners\n\nOne owner per datum.\n",
  )
  writeFileSync(
    join(plus, 'skill', 'references', 'remote.md'),
    '# Remote\n\n## Zebra stripes\n\nStripe a list.\n',
  )
  writeFileSync(join(plus, 'guides', 'wiring.md'), '# Wiring\n\n## Seams\n\nWire the seams once.\n')
  writeFileSync(
    join(app, '.agents', 'skills', 'foldkit-plus', 'SKILL.md'),
    "---\nname: foldkit-plus\nmetadata:\n  version: '0.9.0'\n---\n",
  )
  return app
}

test('the built CLI answers from the skill and guides shipped with foldkit-plus, and notes an older skill', () => {
  const app = shippedApp()
  const guide = run(app, ['docs', 'wire the seams'])
  expect(guide.status).toBe(0)
  expect(guide.stdout).toContain('From foldkit-plus@5.0.0 guide wiring.md › Wiring › Seams')
  expect(guide.stderr).toContain(
    'The skill in .agents/skills/foldkit-plus is 0.9.0, older than the 5.1.0 that ships with foldkit-plus@5.0.0',
  )
  const reference = run(app, ['docs', 'zebra stripes', '--json'])
  expect(JSON.parse(reference.stdout).sections[0]).toMatchObject({
    source: 'foldkit-plus@5.0.0 skill references/remote.md',
  })
  expect(run(app, ['docs', '--list']).stdout).toContain('wiring')
})

test('the built CLI installs the shipped skill, and refuses a different version until forced', () => {
  const app = shippedApp()
  const refused = run(app, ['skill'])
  expect(refused.status).toBe(1)
  expect(refused.stderr).toContain('.agents/skills/foldkit-plus holds foldkit-plus skill 0.9.0')
  const forced = run(app, ['skill', '--force'])
  expect(forced.status).toBe(0)
  expect(forced.stdout).toBe(
    'Replaced .agents/skills/foldkit-plus: foldkit-plus skill 5.1.0 from foldkit-plus@5.0.0 (2 files).\n',
  )
  expect(
    readFileSync(join(app, '.agents', 'skills', 'foldkit-plus', 'references', 'remote.md'), 'utf8'),
  ).toContain('Zebra')
  expect(run(app, ['skill']).stdout).toContain('is already foldkit-plus skill 5.1.0')
  expect(run(app, ['skill', '--bogus']).status).toBe(1)
})

// What lies above the temporary folder is the machine's, so an ancestor of the application holds a
// `tsx` here whatever the machine has, and a run that is to have none loads this module first.
const withoutTsx = (): ReadonlyArray<string> => {
  const stranger = join(root, 'node_modules', 'tsx')
  mkdirSync(stranger, { recursive: true })
  writeFileSync(join(stranger, 'package.json'), JSON.stringify({ name: 'tsx', version: '3.12.0' }))
  const hides = join(root, 'without-tsx.mjs')
  writeFileSync(
    hides,
    `import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
const { existsSync } = fs
const tsx = join('node_modules', 'tsx', 'package.json')
fs.existsSync = path => !String(path).endsWith(tsx) && existsSync(path)
syncBuiltinESMExports()
`,
  )
  return ['--import', pathToFileURL(hides).href]
}

// Run with `withoutTsx`, a project with no `tsx`: the module loads through Node's own TypeScript
// support, and `foldkit-entity` is the project's.
const lawsApp = () => {
  const app = join(root, 'laws-app')
  const entity = join(app, 'node_modules', 'foldkit-entity')
  mkdirSync(entity, { recursive: true })
  writeFileSync(
    join(entity, 'package.json'),
    JSON.stringify({
      name: 'foldkit-entity',
      type: 'module',
      exports: { '.': { import: './index.js' }, './laws': { import: './laws.js' } },
    }),
  )
  writeFileSync(
    join(entity, 'laws.js'),
    'export const Laws = { show: report => `stub shows ${report.findings.length} findings`, check: () => ({ pairs: [], arrows: [], states: [], findings: [] }) }\n',
  )
  writeFileSync(
    join(app, 'report.ts'),
    "const findings: ReadonlyArray<{ readonly _tag: string }> = [{ _tag: 'Unreached' }]\nexport const report = { pairs: [], arrows: [], states: [], findings }\n",
  )
  writeFileSync(join(app, 'neither.ts'), 'export default 3\n')
  writeFileSync(
    join(app, 'imports.ts'),
    "import { report } from './report.js'\nexport default report\n",
  )
  return app
}

test('the built CLI prints a report through Node alone, and a report with findings still exits 0', () => {
  const printed = run(lawsApp(), ['laws', 'report.ts#report'], withoutTsx())
  expect(printed.stdout).toBe('stub shows 1 findings\n')
  expect(printed.status).toBe(0)
})

test('without tsx, a `.js` specifier for a `.ts` file fails with the advice to install it', () => {
  const failed = run(lawsApp(), ['laws', 'imports.ts'], withoutTsx())
  expect(failed.status).toBe(1)
  expect(failed.stderr).toContain("with Node's own TypeScript support")
  expect(failed.stderr).toContain('npm install --save-dev tsx')
})

test('a module of neither shape exits 1 and says what it found; no module is a usage error', () => {
  const neither = run(lawsApp(), ['laws', 'neither.ts'], withoutTsx())
  expect(neither.status).toBe(1)
  expect(neither.stderr).toContain('The default export of')
  expect(neither.stderr).toContain('is number')
  const usage = run(lawsApp(), ['laws'])
  expect(usage.status).toBe(1)
  expect(usage.stderr).toContain('npx foldkit-plus laws <module>')
})

test("the built CLI prints the writes example's report, through the tsx the repository holds", () => {
  const kept = readFileSync(join(packageDir, '../../examples/writes/LAWS.md'), 'utf8')
  const printed = run(resolve(packageDir, '../..'), ['laws', 'examples/writes/src/laws.ts#report'])
  expect(printed.stderr).toBe('')
  expect(printed.stdout).toBe(`${/```text\n([\s\S]*?)\n```/.exec(kept)![1]}\n`)
  expect(printed.status).toBe(0)
  // It starts a second Node and loads a whole example there: about 4 s of the default 5 on CI.
}, 30_000)
