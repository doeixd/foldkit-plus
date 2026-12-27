/**
 * Rule 26 (W12 item 41 part b): every module has a role, no value or shared
 * module imports a reader or an entry outside the debt list, an entry
 * declares nothing, and an edge that goes leaves the list.
 *   `pnpm mutate packages/metakit/test/values-readers.mutations.ts`
 *
 * `import-graph.test.ts` reads `src` with `readFileSync`, which the mutation
 * plugin never sees, so each mutation edits the test's own read of one source
 * file (as `operator-facts.mutations.ts` does), or the list of roles.
 */
import { readFileSync } from 'node:fs'
import { inSource } from './support/inSource.js'

const spec = 'values-readers.mutations.ts'
const tests = ['packages/metakit/test/import-graph.test.ts']
const find = 'isModule(file) ? [[file, read(file, srcDir)] as const] : []'
const reading = (edit: string, target: string) =>
  `isModule(file) ? [[file, file === '${target}' ? ${edit} : read(file, srcDir)] as const] : []`
const appending = (appended: string, target: string) =>
  reading(`read(file, srcDir) + ${JSON.stringify(appended)}`, inSource(spec, target))

// Read off the debt list itself, so the mutation takes out an edge that is listed today.
const listed = /const debt\b[^]*?'([^']+) → ([^']+)':/.exec(
  readFileSync(new URL('./support/valuesAndReaders.ts', import.meta.url), 'utf8'),
)
if (listed === null) throw new Error('the debt list is empty: remove the mutation of a listed edge')
const [, from = '', to = ''] = listed
const edge = `from './${to.replace('.ts', '.js')}'`

export default [
  {
    name: 'a module is read up to its first import, not its last',
    edits: [
      {
        file: './support/importGraph.ts',
        find: 'end = found.index + found[0].length',
        replace: 'end ||= found.index + found[0].length',
      },
    ],
    tests,
  },
  {
    name: 'a transition’s shape hashes',
    edits: [
      {
        file: './support/importGraph.ts',
        find,
        replace: appending("\nimport { sha256Hex } from './hashSha256.js'\n", 'transitionShape.ts'),
      },
    ],
    tests,
  },
  {
    name: 'a shared helper hashes',
    edits: [
      {
        file: './support/importGraph.ts',
        find,
        replace: appending("\nimport { sha256Hex } from './hashSha256.js'\n", 'pathSegments.ts'),
      },
    ],
    tests,
  },
  {
    name: 'a shared helper imports an entry',
    edits: [
      {
        file: './support/importGraph.ts',
        find,
        replace: appending("\nimport { define } from './operation.js'\n", 'member.ts'),
      },
    ],
    tests,
  },
  {
    name: 'the root entry declares a value',
    edits: [
      {
        file: './support/importGraph.ts',
        find,
        replace: appending('\nexport const answer = 42\n', 'index.ts'),
      },
    ],
    tests,
  },
  {
    name: 'a listed edge goes and stays listed',
    edits: [
      {
        file: './support/importGraph.ts',
        find,
        replace: reading(
          `read(file, srcDir).replace(${JSON.stringify(edge)}, "from './portable.js'")`,
          inSource(spec, from, edge),
        ),
      },
    ],
    tests,
  },
  {
    name: 'a module has no role',
    edits: [
      {
        file: './support/valuesAndReaders.ts',
        find: "  'portable.ts': 'shared',\n",
        replace: '',
      },
    ],
    tests,
  },
]
