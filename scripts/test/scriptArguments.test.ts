// @vitest-environment node
/**
 * What each script of `scripts/` is asked: a flag it does not know, and a name
 * it would check nothing for, end it with exit 2 before it does anything.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { readArguments as readBundleReport } from '../bundle-report.mjs'
import { readArguments as readCached } from '../cached.mjs'
import { readArguments as readCommitMessage } from '../commit-message-check.mjs'
import { readArguments as readDesignDocs } from '../design-docs-check.mjs'
import { namedProjects } from '../programs.mjs'
import { readArguments as readRules } from '../rules.mjs'

const root = resolve(import.meta.dirname, '../..')

/** The lines of a script that read what the process was started with, but for its own path. */
const reads = (text: string) =>
  text
    .split('\n')
    .filter(line => /\bargv\b|\bparseArgs\b/.test(line.replaceAll('process.argv[1]', '')))

test('only flags.mjs reads the arguments of a process', () => {
  expect(reads("const check = process.argv.includes('--check')")).toHaveLength(1)
  expect(reads('if (resolve(process.argv[1]) === here) main()')).toEqual([])
  const scripts = readdirSync(join(root, 'scripts')).filter(name => /\.(?:[cm]?js|ts)$/.test(name))
  expect(scripts.length).toBeGreaterThan(30)
  const reading = scripts.filter(
    name => reads(readFileSync(join(root, 'scripts', name), 'utf8')).length > 0,
  )
  expect(reading, 'read them with takeArguments (scripts/flags.mjs)').toEqual(['flags.mjs'])
})

test.each([
  ['rules.mjs', ['--stagde', '--dry'], 'rules: there is no flag --stagde;'],
  [
    'workspace-paths.mjs',
    ['--chekc'],
    'workspace-paths: there is no flag --chekc; there is --check',
  ],
  [
    'workspace-paths.mjs',
    ['packages/mixins'],
    'workspace-paths: it takes no name: packages/mixins',
  ],
  ['metakit-inventory.mjs', ['--chekc'], 'metakit-inventory: there is no flag --chekc;'],
  ['lint-cached.mjs', ['--all'], 'lint:cached: there is no flag --all; there is none'],
  ['tags-check.mjs', ['packages/mixin'], 'tags-check: no project with a src: packages/mixin'],
  ['writes-check.mjs', ['packages/mixin'], 'writes-check: no project with a src: packages/mixin'],
  ['design-docs-check.mjs', ['--al'], 'design-docs: there is no flag --al; there is --all'],
  ['docs-check.mjs', ['README.txt'], 'docs-check: no document this checks: README.txt'],
  ['declared-any.mjs', ['packages/mixin'], 'declared-any: no build in packages/mixin'],
  ['published-types.mjs', ['mixin'], 'published-types: no package mixin in packages/'],
  ['evidence-check.mjs', ['docs/agents'], 'evidence: docs/agents holds none of packages, examples'],
])(
  '%s %j exits 2 and says why',
  (script, args, line) => {
    const { status, stdout, stderr } = spawnSync('node', [join('scripts', script), ...args], {
      cwd: root,
      encoding: 'utf8',
    })
    expect(stderr).toContain(line)
    expect(stdout).toBe('')
    expect(status).toBe(2)
  },
  60_000,
)

test('a document with no TypeScript starts no compiler', () => {
  const { status, stdout } = spawnSync(
    'node',
    [join('scripts', 'docs-check.mjs'), 'docs/README.md'],
    { cwd: root, encoding: 'utf8', timeout: 30_000 },
  )
  expect(stdout).toContain('0 blocks in 1 documents')
  expect(status).toBe(0)
}, 60_000)

test.each([
  [[], { paths: [] }],
  [['--staged', '--message', 'fix: a'], { staged: true, message: 'fix: a', paths: [] }],
  [['--files', 'a.ts', 'b.ts', '--dry'], { files: true, dry: true, paths: ['a.ts', 'b.ts'] }],
  [['--changed', '--since', 'main'], { changed: true, since: 'main', paths: [] }],
  [['--all', '--messages', 'a..b'], { all: true, messages: 'a..b', paths: [] }],
])('rules takes %j', (args, asked) => {
  expect(readRules(args)).toEqual(asked)
})

test.each([
  [['--staged', '--all'], /^pass one of --staged and --all$/],
  [['--files'], /^--files needs paths$/],
  [['--staged', 'a.ts'], /^paths are judged with --files: a\.ts$/],
  [['--staged', '--since', 'main'], /^--since widens --changed, not --staged$/],
  [['--message', 'a', '--message-file', 'b'], /^pass one of --message and --message-file$/],
])('rules refuses %j', (args, problem) => {
  expect(readRules(args)).toEqual({ problem: expect.stringMatching(problem) })
})

test('a commit message, a file of one or a range of them is checked, one at a time', () => {
  expect(readCommitMessage(['m.txt'])).toEqual({ file: 'm.txt' })
  expect(readCommitMessage(['--range', 'a..b'])).toEqual({ range: 'a..b' })
  for (const args of [[], ['m.txt', '--message', 'fix: a'], ['m.txt', 'n.txt']])
    expect(readCommitMessage(args).problem).toMatch(/^pass one of/)
})

test('a design document the lint does not cover is not one checked', () => {
  const row = 'docs/design/metakit/decisions/293.md'
  expect(readDesignDocs([row])).toEqual({ paths: [row] })
  expect(readDesignDocs(['--all']).paths).toContain(row)
  expect(readDesignDocs([row, 'docs/design/gone-DESIGN.md', 'README.md'])).toEqual({
    problem: 'no document the lint covers: docs/design/gone-DESIGN.md, README.md',
  })
  for (const args of [[], ['--all', row]])
    expect(readDesignDocs(args).problem).toMatch(/^pass the documents/)
})

test('a cached check has a name, its inputs and a command', () => {
  expect(
    readCached(['tags:check', '--no-cache', '--inputs', 'a', 'b', '--', 'run', '--x']),
  ).toEqual({
    name: 'tags:check',
    pathspecs: ['a', 'b'],
    command: ['run', '--x'],
    bypass: true,
  })
  expect(readCached(['a', '--inputs', 'b', '--', 'run']).bypass).toBe(false)
  expect(readCached(['a', '--nocache', '--inputs', 'b', '--', 'run']).problem).toMatch(
    /no flag --nocache/,
  )
  expect(readCached(['a', '--inputs', '--', 'run']).problem).toMatch(/^a names no inputs/)
  for (const args of [
    ['a', 'b', '--', 'run'],
    ['a', '--inputs', 'b'],
    ['--inputs', '--', 'run'],
  ])
    expect(readCached(args).problem).toMatch(/^usage:/)
})

test('a bundle report reads one example, as a page or as a Worker', () => {
  expect(
    readBundleReport(['examples/a', '--route', 'x=a', '--route', 'y=b', '--landing', 'x']),
  ).toEqual({
    flags: { route: ['x=a', 'y=b'], landing: 'x' },
    names: ['examples/a'],
  })
  expect(readBundleReport(['--json', 'out.json']).problem).toMatch(
    /^it needs 1 name and was given 0$/,
  )
  expect(readBundleReport(['a', '--route', 'x=a', '--landing', 'z']).problem).toMatch(
    /names no --route$/,
  )
  expect(readBundleReport(['a', '--server', '--dump', 'd']).problem).toMatch(/read no page/)
  expect(readBundleReport(['a', '--server', '--worker', 'w']).problem).toMatch(/^pass one of/)
  expect(readBundleReport(['a', '--worker', 'w', '--rebuild']).problem).toMatch(/does not apply$/)
})

test('a named project is a folder with a src, however its name is written', () => {
  const read = namedProjects(root)
  const names = ['packages/mixins', './examples/todo-app/']
  expect(read(names)).toEqual({ names })
  expect(read([])).toEqual({ names: [] })
  // No src, no such project, a folder of projects, and a folder inside one.
  for (const name of [
    'examples/foldkit/test',
    'packages/gone',
    'examples/foldkit',
    'packages/mixins/src',
  ])
    expect(read(['packages/mixins', name])).toEqual({ problem: `no project with a src: ${name}` })
})

test('a folder inside a project is none, though it holds what a project holds', () => {
  const base = mkdtempSync(join(tmpdir(), 'projects-'))
  try {
    for (const dir of ['packages/a', 'packages/a/inner']) {
      mkdirSync(join(base, dir, 'src'), { recursive: true })
      writeFileSync(join(base, dir, 'tsconfig.json'), '{}')
    }
    expect(namedProjects(base)(['packages/a'])).toEqual({ names: ['packages/a'] })
    expect(namedProjects(base)(['packages/a/inner'])).toEqual({
      problem: 'no project with a src: packages/a/inner',
    })
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
