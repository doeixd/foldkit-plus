// @vitest-environment node
/**
 * `typecheck:fast` on two fixture projects, one clean and one with a type
 * error: the error must reach the exit status, not only the output.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { closurePaths, projectsToCheck, readArguments, readRun } from '../typecheck-fast.mjs'

const root = resolve(import.meta.dirname, '../..')
const fast = (...projects: string[]) => {
  const result = spawnSync('node', ['scripts/typecheck-fast.mjs', ...projects], {
    cwd: root,
    encoding: 'utf8',
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

test('a clean project exits 0 and says it is only a look', () => {
  const { status, output } = fast('scripts/test/fixture/typed-ok')
  expect(output).toMatch(/not the verdict/)
  expect(status).toBe(0)
}, 120_000)

test('a type error exits 1 and is printed', () => {
  const { status, output } = fast('scripts/test/fixture/typed-bad')
  expect(output).toMatch(/typed-bad\/a\.ts\(1,14\): error TS2322/)
  expect(status).toBe(1)
}, 120_000)

// base <- middle <- top. None holds an error: the gate checks a changed file's own project.
const chain = 'scripts/test/fixture/typed-chain'

test('a named project alone is one project checked, and passes', () => {
  const { status, output } = fast(`${chain}/base`)
  expect(output.trim().split('\n').at(-1)).toMatch(/: 1 project checked, 0 known errors/)
  expect(status).toBe(0)
}, 120_000)

test('--dependents checks what references a named project, however far, with nothing changed', () => {
  const { status, output } = fast(`${chain}/base`, '--dependents')
  for (const each of ['base', 'middle', 'top'])
    expect(output).toMatch(new RegExp(`ok {3}${chain}/${each} `))
  expect(output.trim().split('\n').at(-1)).toMatch(/: 3 projects checked, 0 known errors/)
  expect(status).toBe(0)
}, 120_000)

test('the arguments name projects, or say what changed counts', () => {
  expect(readArguments([])).toEqual({ named: [], since: undefined, dependents: false })
  expect(readArguments(['--dependents', '--since', 'main'])).toEqual({
    named: [],
    since: 'main',
    dependents: true,
  })
  expect(readArguments(['packages/a', '--dependents', 'packages/b'])).toEqual({
    named: ['packages/a', 'packages/b'],
    since: undefined,
    dependents: true,
  })
  expect(readArguments(['--since', 'main', 'packages/a']).problem).toMatch(/one or the other/)
})

test('a misspelt flag exits 2 and checks nothing', () => {
  const { status, output } = fast(`${chain}/base`, '--dependants')
  expect(output).toBe(
    'typecheck:fast: there is no flag --dependants; there is --dependents, --since <value>\n',
  )
  expect(status).toBe(2)
}, 120_000)

test('dependents follow the names given, however a name is written', () => {
  const graph = new Map([
    ['packages/a', []],
    ['packages/b', ['packages/a']],
    ['examples/c', ['packages/b']],
    ['packages/d', []],
  ])
  const named = ['packages\\a\\']
  expect(projectsToCheck({ named }, graph)).toEqual(['packages/a'])
  expect(projectsToCheck({ named, dependents: true }, graph)).toEqual([
    'examples/c',
    'packages/a',
    'packages/b',
  ])
})

test('a project maps what its references reference, and its own mapping wins', () => {
  const base = mkdtempSync(join(tmpdir(), 'closure-paths-'))
  const project = (name: string, paths: Record<string, string[]>, references: string[]) => {
    mkdirSync(join(base, name), { recursive: true })
    writeFileSync(
      join(base, name, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { paths },
        references: references.map(path => ({ path })),
      }),
    )
  }
  try {
    project('examples/app', { view: ['../../packages/view/src/index.ts'] }, ['../../packages/view'])
    project('packages/view', { view: ['./src/other.ts'], media: ['../media/src/index.ts'] }, [
      '../media/tsconfig.json',
    ])
    // A cycle ends: each project is read once.
    project('packages/media', { media: ['./src/index.ts'] }, ['../view'])
    expect(closurePaths('examples/app', base)).toEqual({
      view: ['../../packages/view/src/index.ts'],
      media: ['../../packages/media/src/index.ts'],
    })
    expect(closurePaths('packages/media', base)).toEqual({
      media: ['./src/index.ts'],
      view: ['../view/src/other.ts'],
    })
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

const listed = {
  file: 'packages/ab/src/x.ts',
  code: 'TS2345',
  says: "Argument of type 'A<",
  count: 2,
  why: 'a sample',
}
const line = (at: number, says = "Argument of type 'A<1>' is not assignable.", code = 'TS2345') =>
  `packages/ab/src/x.ts(${at},3): error ${code}: ${says}\n  Type 'A' is not 'B'.`
const read = (lines: ReadonlyArray<string>, project = 'packages/ab', status = 1) =>
  readRun({ project, status, output: lines.join('\n') }, [listed])

test('listed errors alone pass, wherever their lines moved, and are counted', () => {
  expect(read([line(5), line(90)])).toMatchObject({ status: 0, fresh: [], stale: [] })
  expect(read([line(5), line(90)]).known).toHaveLength(2)
})

test.each([
  ['another message', line(7, "Property 'b' is missing.")],
  ['the message under another code', line(7, undefined, 'TS2322')],
  ['the listed error in another file', line(7).replace('src/x.ts', 'src/y.ts')],
  ['an error that names no file', "error TS5023: Unknown compiler option 'x'."],
])('beside the listed errors, %s fails', (_, extra) => {
  // First, so that a match too wide takes a listed error's place.
  const { status, known, fresh } = read([extra, line(5), line(90)])
  expect(status).toBe(1)
  expect(known).toHaveLength(2)
  expect(fresh).toEqual([extra.split('\n')[0]])
})

test('one more of a listed error than its count fails', () => {
  const { status, fresh } = read([line(5), line(90), line(99)])
  expect(status).toBe(1)
  expect(fresh).toHaveLength(1)
})

test('an entry its own project gives less often than its count fails, and not for a dependent', () => {
  expect(read([line(5)])).toMatchObject({ status: 1, fresh: [], stale: [listed] })
  expect(read([], 'packages/ab', 0)).toMatchObject({ status: 1, stale: [listed] })
  expect(read([line(5)], 'packages/b')).toMatchObject({ status: 0, stale: [] })
  // A project whose name begins another's does not own its entries.
  expect(read([], 'packages/a', 0).status).toBe(0)
})

test('a failed run that names no error could not run', () => {
  expect(read(['npm error network'])).toEqual({ status: 2, known: [], fresh: [], stale: [] })
  expect(read([], 'packages/b')).toMatchObject({ status: 2 })
})

test('a folder with no tsconfig exits 2 without running anything', () => {
  const { status, output } = fast('scripts/test/fixture')
  expect(output).toMatch(/has no tsconfig\.json/)
  expect(status).toBe(2)
}, 120_000)
