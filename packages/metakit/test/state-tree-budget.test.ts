/**
 * The type-check budget of a tree of machines ten states deep
 * (`fixtures/stateTree.ts`): the checker's instantiation and type counts and
 * the time to check that file, each held under a ceiling, and the exported
 * root's declaration, which must print. The rule that keeps
 * it flat: a machine and its transitions are typed against its own states,
 * and only the member that places a child names the child's type.
 */
import { join } from 'node:path'
import ts from 'typescript-6'
import { expect, test } from 'vitest'

// Measured on 2026-12-05 with typescript 6: 26,261 instantiations and 5,199 types to check
// the file, in 0.5 to 0.7 s (the same tree five deep: 9,858 and 3,338). Ceilings about 10%
// above the counts, and 4 s for the time, which other builds on the machine can stretch.
// 2026-12-05, evening (item 44, open point 1): the arms are typed by the states' shape, each
// child as its state, so the root's declaration prints (86,596 characters, growing with the
// square of the depth; it failed with TS7056 from nine levels). Checking costs 29,300
// instantiations and 5,401 types in about 0.5 s: 10% and 4% more than before for this file,
// 1.7% more instantiations for the whole program it loads. Ceilings 10% above again.
const ceiling = { instantiations: 32_000, types: 6_000, milliseconds: 4_000 }

const counted = (checker: ts.TypeChecker, name: string): number => {
  const read: unknown = Reflect.get(checker, name)
  return typeof read === 'function' ? Number(read.call(checker)) : Number.NaN
}

test('a tree of machines ten states deep checks within its budget', () => {
  const config = ts.getParsedCommandLineOfConfigFile(
    join(import.meta.dirname, '..', 'tsconfig.json'),
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined },
  )!
  const file = join(import.meta.dirname, 'fixtures', 'stateTree.ts')
  const program = ts.createProgram({
    rootNames: [file],
    options: { ...config.options, noEmit: true, composite: false, incremental: false },
  })
  const source = program.getSourceFile(file)!
  const started = performance.now()
  const diagnostics = program.getSemanticDiagnostics(source)
  const milliseconds = performance.now() - started
  expect(diagnostics.map(each => ts.flattenDiagnosticMessageText(each.messageText, '\n'))).toEqual(
    [],
  )
  const checker = program.getTypeChecker()
  const instantiations = counted(checker, 'getInstantiationCount')
  const types = counted(checker, 'getTypeCount')
  // The exported root's declaration prints: no TS7056 (an inferred type too long to serialize).
  const declared = ts.createProgram({
    rootNames: [file],
    options: {
      ...config.options,
      noEmit: false,
      declaration: true,
      emitDeclarationOnly: true,
      composite: false,
      incremental: false,
    },
  })
  const declaredSource = declared.getSourceFile(file)
  let declaration = ''
  const emitted = declared.emit(
    declaredSource,
    (name, text) => {
      if (name.endsWith('stateTree.d.ts')) declaration = text
    },
    undefined,
    true,
  )
  expect(
    [...declared.getDeclarationDiagnostics(declaredSource), ...emitted.diagnostics].map(
      each => `TS${each.code}: ${ts.flattenDiagnosticMessageText(each.messageText, '\n')}`,
    ),
  ).toEqual([])
  expect(declaration).toContain('export declare const L9')
  expect({ instantiations, types, milliseconds }).toSatisfy(
    () =>
      instantiations <= ceiling.instantiations &&
      types <= ceiling.types &&
      milliseconds <= ceiling.milliseconds,
    JSON.stringify({ instantiations, types, milliseconds: Math.round(milliseconds) }),
  )
}, 60_000)
