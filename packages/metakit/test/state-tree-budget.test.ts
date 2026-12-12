/**
 * The type-check budget of a tree of machines that declare their states,
 * each in the `On` state of the next: the instantiations each level adds and
 * the ten-deep tree's total, the time to check it, and the declaration of
 * the exported ten-deep root (`fixtures/stateTree.ts`), which the root's
 * TypeScript 7 must print within a size ceiling. What keeps it flat: a
 * machine's type names its state once (`Machine.StatesMachine<Shape,
 * Specs>`), a child is its state in the shape, and a parent reads a child's
 * arm specs without comparing its arms.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript-6'
import { expect, test } from 'vitest'

// Measured on 2026-12-05 with typescript 6: 26,261 instantiations and 5,199 types to check
// the ten-deep file, in 0.5 to 0.7 s, and its root could not be exported (TS7056 from nine
// levels under typescript 6, from five under the root's typescript 7).
// 2026-12-05, evening (item 44, open point 1, and the types review's H2 and M1): the arms are
// typed from specs over the state, named once. Ten deep: 18,277 instantiations and 5,223 types
// in about 0.5 s; five deep: 9,602, so a level adds 1,735 (it added 3,280); the root's
// declaration under typescript 7 is 6,106 characters, about 600 a level (it was 7.1 kB at two
// levels and TS7056 from five). Ceilings about 10% above, and 4 s for the time, which other
// builds on the machine can stretch.
// 2026-12-06 (machine core review M3: Schema.optionalKey in Machine.states, on top of
// 252abe9aa's answers): `answers` brought the ten-deep tree to 19,691 instantiations
// (1,885/level, 5,368 types); checking `OptionalFieldKeys` in `StateValue` (needed so states
// without optional keys keep a flat non-intersected object type for `toEqualTypeOf`) and
// `RequiredFieldKeys` brings it to 25,664 instantiations (2,294/level, 7,144 types;
// declaration size unchanged). Ceilings ~10% above.
const ceiling = {
  instantiations: 28_200,
  perLevel: 2_520,
  types: 7_900,
  milliseconds: 4_000,
  declaration: 6_800,
}

const packageDir = join(import.meta.dirname, '..')
const fixturesDir = join(import.meta.dirname, 'fixtures')

/** A tree `depth` machines deep, the root exported, as `fixtures/stateTree.ts` writes ten. */
const tree = (depth: number): string =>
  [
    "import { Schema } from 'effect'",
    "import * as Machine from '../../src/machine.js'",
    ...Array.from(
      { length: depth },
      (_, level) => `${level === depth - 1 ? 'export ' : ''}const L${level} = Machine.make({
  states: Machine.states({ Off: {}, On: { ${level === 0 ? '' : `inner: L${level - 1}, `}n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open${level}: from(state.Off).to(state.On, () => ({ n: ${level} })),
    Close${level}: from(state.On).to(state.Off),
  }),
})`,
    ),
  ].join('\n')

const counted = (checker: ts.TypeChecker, name: string): number => {
  const read: unknown = Reflect.get(checker, name)
  return typeof read === 'function' ? Number(read.call(checker)) : Number.NaN
}

/** Check a tree `depth` deep, held in memory beside the fixtures, with typescript 6's API. */
const check = (depth: number) => {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(packageDir, 'tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined },
  )!
  const options = { ...config.options, noEmit: true, composite: false, incremental: false }
  const file = join(fixturesDir, `stateTree${depth}.generated.ts`)
  const host = ts.createCompilerHost(options)
  const text = tree(depth)
  const same = (name: string) => name.replaceAll('\\', '/') === file.replaceAll('\\', '/')
  const program = ts.createProgram({
    rootNames: [file],
    options,
    host: {
      ...host,
      fileExists: name => same(name) || host.fileExists(name),
      readFile: name => (same(name) ? text : host.readFile(name)),
      getSourceFile: (name, language, ...rest) =>
        same(name)
          ? ts.createSourceFile(name, text, language)
          : host.getSourceFile(name, language, ...rest),
    },
  })
  const source = program.getSourceFile(file)!
  const started = performance.now()
  const diagnostics = program.getSemanticDiagnostics(source)
  const milliseconds = performance.now() - started
  expect(diagnostics.map(each => ts.flattenDiagnosticMessageText(each.messageText, '\n'))).toEqual(
    [],
  )
  const checker = program.getTypeChecker()
  return {
    instantiations: counted(checker, 'getInstantiationCount'),
    types: counted(checker, 'getTypeCount'),
    milliseconds,
  }
}

test('each level of a tree of machines adds a bounded check cost', () => {
  const five = check(5)
  const ten = check(10)
  const perLevel = (ten.instantiations - five.instantiations) / 5
  const measured = { ten, five: five.instantiations, perLevel }
  expect(measured).toSatisfy(
    () =>
      ten.instantiations <= ceiling.instantiations &&
      ten.types <= ceiling.types &&
      ten.milliseconds <= ceiling.milliseconds &&
      perLevel <= ceiling.perLevel,
    JSON.stringify(measured),
  )
}, 60_000)

test("the ten-deep root's declaration prints under the root's typescript 7, within its size", () => {
  const out = mkdtempSync(join(tmpdir(), 'metakit-state-tree-'))
  try {
    const project = join(out, 'tsconfig.json')
    writeFileSync(
      project,
      JSON.stringify({
        extends: join(packageDir, 'tsconfig.json'),
        compilerOptions: {
          composite: false,
          incremental: false,
          noEmit: false,
          declaration: true,
          emitDeclarationOnly: true,
          declarationMap: false,
          rootDir: packageDir,
          outDir: join(out, 'out'),
          // The project sits in a temporary folder outside the workspace, where the package's
          // ambient `types` (node) cannot be resolved; the fixture's declaration needs none.
          types: [],
        },
        files: [join(fixturesDir, 'stateTree.ts')],
        include: [],
      }),
    )
    const tsc = join(
      createRequire(import.meta.url).resolve('typescript/package.json'),
      '..',
      'bin',
      'tsc',
    )
    let printed = ''
    try {
      printed = execFileSync(process.execPath, [tsc, '-p', project], { encoding: 'utf8' })
    } catch (failed) {
      printed = String(Reflect.get(Object(failed), 'stdout'))
    }
    // No TS7056 (an inferred type too long to serialize), and no other error.
    expect(printed.split('\n').filter(line => line.includes('error TS'))).toEqual([])
    const declaration = readFileSync(join(out, 'out', 'test', 'fixtures', 'stateTree.d.ts'), 'utf8')
    expect(declaration).toContain('export declare const L9')
    expect(declaration.length).toBeLessThanOrEqual(ceiling.declaration)
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}, 60_000)
