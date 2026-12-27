// @vitest-environment node
/**
 * `typecheck:fast` on two fixture projects, one clean and one with a type
 * error: the error must reach the exit status, not only the output.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { expect, test } from 'vitest'
import {
  closurePaths,
  namesArrow,
  narrowTo,
  projectsToCheck,
  readArguments,
  readRun,
} from '../typecheck-fast.mjs'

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

test('an export no declaration can say exits 1, as it does under tsc', () => {
  // In an ignored folder, not a fixture: the commit gate checks each project a commit adds.
  const ignored = join(import.meta.dirname, '.tsbuild')
  mkdirSync(ignored, { recursive: true })
  const project = mkdtempSync(join(ignored, 'typed-undeclared-'))
  const config = {
    extends: join(root, 'tsconfig.base.json'),
    compilerOptions: { noEmit: true, types: [] },
    include: ['*.ts'],
  }
  writeFileSync(join(project, 'tsconfig.json'), JSON.stringify(config))
  writeFileSync(
    join(project, 'a.ts'),
    'export const Counter = class {\n  private count = 0\n  next = () => ++this.count\n}\n',
  )
  try {
    const { status, output } = fast(relative(root, project))
    expect(output).toMatch(/a\.ts\(1,14\): error TS4094/)
    expect(status).toBe(1)
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
}, 120_000)

test('--files judges the named files alone, and says how many errors it hid', () => {
  const ignored = join(import.meta.dirname, '.tsbuild')
  mkdirSync(ignored, { recursive: true })
  const project = mkdtempSync(join(ignored, 'typed-files-'))
  const config = {
    extends: join(root, 'tsconfig.base.json'),
    compilerOptions: { noEmit: true, types: [] },
    include: ['*.ts'],
  }
  writeFileSync(join(project, 'tsconfig.json'), JSON.stringify(config))
  writeFileSync(join(project, 'theirs.ts'), "export const theirs: number = 'no'\n")
  writeFileSync(join(project, 'mine.ts'), 'export const mine: number = 1\n')
  const at = relative(root, project)
  try {
    const clean = fast(at, '--files', join(at, 'mine.ts'))
    expect(clean.output).not.toContain('TS2322')
    expect(clean.output).toMatch(/1 errors hidden/)
    expect(clean.status).toBe(0)
    const bad = fast(at, '--files', join(at, 'mine.ts'), join(at, 'theirs.ts'))
    expect(bad.output).toMatch(/theirs\.ts\(1,14\): error TS2322/)
    expect(bad.status).toBe(1)
    const unread = fast(at, '--files', join(at, 'gone.ts'))
    expect(unread.output).toMatch(/no named project reads .*gone\.ts/)
    expect(unread.status).toBe(2)
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
}, 180_000)

test('--files keeps an error that names no file, and takes paths alone', () => {
  const run = {
    status: 1,
    known: [],
    fresh: ['error TS5023: Unknown compiler option.', 'a.ts(1,1): error TS2322: no'],
    stale: [],
  }
  expect(narrowTo(run, new Set(['b.ts']))).toMatchObject({ status: 1, hidden: 1 })
  expect(narrowTo({ ...run, status: 2 }, new Set(['b.ts'])).status).toBe(2)
  for (const args of [
    ['p', '--files'],
    ['p', '--files', 'a.ts', '--dependents'],
    ['--files', 'a.ts'],
  ])
    expect(readArguments(args).problem).toMatch(/--files/)
})

test('a composite project that reads a file it neither lists nor references exits 1', () => {
  const ignored = join(import.meta.dirname, '.tsbuild')
  mkdirSync(ignored, { recursive: true })
  const base = mkdtempSync(join(ignored, 'typed-foreign-'))
  const project = join(base, 'app')
  for (const dir of ['app/src', 'app/beside', 'lib/src'])
    mkdirSync(join(base, dir), { recursive: true })
  const config = (dir: string, more: object) =>
    writeFileSync(
      join(base, dir, 'tsconfig.json'),
      JSON.stringify({
        extends: join(root, 'tsconfig.base.json'),
        compilerOptions: { types: [], composite: true, noEmit: true, rootDir: '.' },
        include: ['src/**/*.ts'],
        ...more,
      }),
    )
  config('app', { references: [{ path: '../lib' }] })
  config('lib', {})
  for (const file of ['app/beside/a.ts', 'lib/src/b.ts', 'c.ts'])
    writeFileSync(join(base, file), 'export const n = 1\n')
  const main = (from: string) =>
    writeFileSync(join(project, 'src/main.ts'), `export { n } from '${from}'\n`)
  try {
    main('../../lib/src/b.js')
    expect(fast(relative(root, project)).status).toBe(0)
    for (const [from, code] of [
      ['../beside/a.js', 'TS6307'],
      ['../../c.js', 'TS6059'],
    ] as const) {
      main(from)
      const { status, output } = fast(relative(root, project))
      expect(output).toContain(`error ${code}`)
      expect(status).toBe(1)
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}, 180_000)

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

test('an export typed by an arrow function of another project is let through, and by a type is not', () => {
  const base = mkdtempSync(join(tmpdir(), 'names-arrow-'))
  mkdirSync(join(base, 'app/node_modules/ui/src'), { recursive: true })
  writeFileSync(
    join(base, 'app/node_modules/ui/src/dialog.ts'),
    'export const close = (at: number) => at\nexport const opened = { at: 1 }\nexport interface Return {}\n',
  )
  mkdirSync(join(base, 'app/src'))
  writeFileSync(join(base, 'app/src/own.ts'), 'export const close = (at: number) => at\n')
  const unnamed = (name: string, from = 'dialog', code = 'TS2883') =>
    `app/src/a.ts(3,14): error ${code}: The inferred type of 'all' cannot be named without a reference to '${name}' from '../node_modules/ui/src/${from}'. This is likely not portable.`
  try {
    expect(namesArrow(unnamed('close'), base)).toBe(true)
    expect(namesArrow(unnamed('close', 'dialog.js'), base)).toBe(true)
    expect(namesArrow(unnamed('opened'), base)).toBe(false)
    expect(namesArrow(unnamed('Return'), base)).toBe(false)
    expect(namesArrow(unnamed('close', 'gone'), base)).toBe(false)
    expect(namesArrow(unnamed('close', 'dialog', 'TS4023'), base)).toBe(false)
    const own = unnamed('close').replace('../node_modules/ui/src/dialog', './own')
    expect(namesArrow(own, base)).toBe(false)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('a run counts what an arrow function names among the errors let through', () => {
  const said = `examples/cms/src/views/shell.ts(1,14): error TS2883: The inferred type of 'stateIs' cannot be named without a reference to 'stateIs' from '../../node_modules/foldkit-cms/src/views.js'. This is likely not portable.`
  expect(readRun({ project: 'examples/cms', status: 2, output: said }, [])).toMatchObject({
    status: 0,
    known: [said],
    fresh: [],
  })
})

test('a folder with no tsconfig exits 2 without running anything', () => {
  const { status, output } = fast('scripts/test/fixture')
  expect(output).toMatch(/has no tsconfig\.json/)
  expect(status).toBe(2)
}, 120_000)
