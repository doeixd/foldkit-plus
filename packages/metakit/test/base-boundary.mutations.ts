/**
 * Mutation specification for `test/base-boundary.test.ts` (rule 23, W3 step B2).
 *
 * The test reads `src` with `readFileSync`, which the mutation plugin never sees, so each
 * mutation edits the test's own read to append the offending line to one source file: it
 * proves the checker reports the line, not that the file holds it.
 */
const tests = ['packages/metakit/test/base-boundary.test.ts']
const find =
  'return [[file, ts.createSourceFile(file, read(file, srcDir), ts.ScriptTarget.Latest)] as const]'
const reading = (appended: string, target: string) =>
  `const text = read(file, srcDir) + (file === '${target}' ? ${JSON.stringify(appended)} : '')
    return [[file, ts.createSourceFile(file, text, ts.ScriptTarget.Latest)] as const]`

export default [
  {
    name: 'base boundary: the inventory lists a namespace member that is gone',
    edits: [
      {
        file: './base-boundary.test.ts',
        find: "const baseSections = base.split('\\n## ')[0]!",
        replace:
          "const baseSections = base.split('\\n## ')[0]! + '\\n| `Facts.gone` | namespace member | x |'",
      },
    ],
    tests,
  },
  {
    name: 'base boundary: a non-kernel module imports a name no kernel entry exports',
    edits: [
      {
        file: './base-boundary.test.ts',
        find,
        replace: reading("\nimport { admitted } from './ops/kind.js'\nvoid admitted\n", 'can.ts'),
      },
    ],
    tests,
  },
  {
    name: 'base boundary: a kernel module holds module state with no reason',
    edits: [
      {
        file: './base-boundary.test.ts',
        find,
        replace: reading('\nlet hidden = 0\nvoid hidden\n', 'ops/str.ts'),
      },
    ],
    tests,
  },
  {
    name: 'base boundary: a published entry re-exports from a readers.ts',
    edits: [
      {
        file: './base-boundary.test.ts',
        find,
        replace: reading("\nexport { ordered } from './abstract/readers.js'\n", 'policy.ts'),
      },
    ],
    tests,
  },
  {
    name: "base boundary: a reader's own entry imports its readers.ts",
    edits: [
      {
        file: './base-boundary.test.ts',
        find,
        replace: reading(
          "\nimport { ordered } from './abstract/readers.js'\nvoid ordered\n",
          'abstract.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: 'base boundary: a kernel module imports a readers.ts',
    edits: [
      {
        file: './base-boundary.test.ts',
        find,
        replace: reading(
          "\nimport { ordered } from '../abstract/readers.js'\nvoid ordered\n",
          'ops/str.ts',
        ),
      },
    ],
    tests,
  },
  {
    name: "base boundary: a module reaches past a reader's doors",
    edits: [
      {
        file: './base-boundary.test.ts',
        find,
        replace: reading("\nimport { refute } from './prove/solve.js'\nvoid refute\n", 'can.ts'),
      },
    ],
    tests,
  },
  {
    name: 'base boundary: a module writes to globalThis',
    edits: [
      {
        file: './base-boundary.test.ts',
        find,
        replace: reading('\n;(globalThis as any).leak = 1\n', 'can.ts'),
      },
    ],
    tests,
  },
]
