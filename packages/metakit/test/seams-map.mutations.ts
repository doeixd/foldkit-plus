/**
 * Mutation spec for the seam map's test (W12 item 73 (b)).
 * `pnpm mutate packages/metakit/test/seams-map.mutations.ts`.
 * The test reads `src` and `docs/seams.md` as text, so each change is made to
 * the test's own copy of them, after `readSources()`: a module the test never
 * loads cannot be mutated.
 */
const tests = ['packages/metakit/test/seams-map.test.ts']
const sourcesAnchor = 'const texts = readSources()'
const docAnchor = "const doc = readFileSync(new URL('docs/seams.md', packageDir), 'utf8')"

/** Replace `find` in the test's copy of `file`, failing the run if it is not there. */
const edit = (file: string, find: string, replace: string): string =>
  `${sourcesAnchor}\n{ const before = texts.get(${JSON.stringify(file)})!; const after = before.replace(${JSON.stringify(find)}, ${JSON.stringify(replace)}); if (after === before) throw new Error('mutation anchor missing'); texts.set(${JSON.stringify(file)}, after) }`

const plant = (file: string, text: string): string =>
  `${sourcesAnchor}\ntexts.set(${JSON.stringify(file)}, texts.get(${JSON.stringify(file)})! + ${JSON.stringify(`\n${text}\n`)})`

export default [
  {
    name: 'a reader that drops its import of the kernel export is caught (named import)',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: edit(
          'compileLower.ts',
          "import { StepOrder, WriteOrder } from './writeStepOrder.js'",
          "import { WriteOrder } from './writeStepOrder.js'",
        ),
      },
    ],
    tests,
  },
  {
    name: 'a reader that drops its import of the kernel export is caught (through a re-export)',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: edit('sqlStatements.ts', 'import { absenceOf, admission,', 'import { admission,'),
      },
    ],
    tests,
  },
  {
    name: 'a reader that drops its import of the kernel export is caught (namespace member)',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: edit('prove/transition.ts', 'Transition.run(', 'Transition.step('),
      },
    ],
    tests,
  },
  {
    name: 'a second list of the stages, planted in another module, is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant('plain.ts', "export const stages = ['Input', 'Supplied', 'State'] as const"),
      },
    ],
    tests,
  },
  {
    name: 'a second marker for a key left out, planted in another module, is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant('plain.ts', "export const Gone: unique symbol = Symbol('metakit/leftOut')"),
      },
    ],
    tests,
  },
  {
    name: 'a second domain check, planted in a prover module, is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: plant(
          'prove/refute.ts',
          'export const inDomain = (schema: any) => Schema.is(schema)',
        ),
      },
    ],
    tests,
  },
  {
    name: 'an own copy that names no issue is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: docAnchor,
        replace: `${docAnchor}.replace('and \`historySchema.ts\`, #890', 'and \`historySchema.ts\`')`,
      },
    ],
    tests,
  },
  {
    name: 'an own copy cell whose copy is gone is caught',
    edits: [
      {
        file: './seams-map.test.ts',
        find: sourcesAnchor,
        replace: edit(
          'prove/witness.ts',
          'Schema.is(schema)(at(env, under))',
          'Schema.is(Schema.make(schema.ast))(at(env, under))',
        ),
      },
    ],
    tests,
  },
]
