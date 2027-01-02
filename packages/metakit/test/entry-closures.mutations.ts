/** `pnpm mutate packages/metakit/test/entry-closures.mutations.ts` */
const tests = ['packages/metakit/test/entry-closures.test.ts']

export default [
  {
    name: 'the version of evaluation, which ./vite names, loads a module',
    edits: [
      {
        file: '../src/evaluationVersion.ts',
        find: 'export const EVALUATION_VERSION',
        replace: "import 'effect'\nexport const EVALUATION_VERSION",
      },
    ],
    tests,
  },
  {
    name: 'the observed fold reaches an unlisted sibling with the same prefix',
    edits: [
      {
        file: './entry-closures.test.ts',
        find: '    const closure = new Set([',
        replace:
          "    const closure = new Set([\n      ...(entry === './lowered/observed' ? ['loweredObservedExtra.ts'] : []),",
      },
    ],
    tests,
  },
  {
    name: 'the shared SQL test harness imports a type from the detached adapter library',
    edits: [
      {
        file: './support/sqlStress.ts',
        find: "import { PGlite } from '@electric-sql/pglite'",
        replace:
          "import type { SQL } from 'drizzle-orm'\nimport { PGlite } from '@electric-sql/pglite'",
      },
    ],
    tests,
  },
  {
    name: 'the detached adapter library stays in MetaKit’s dev dependencies',
    edits: [
      {
        file: '../package.json',
        find: '    "@electric-sql/pglite": "0.5.11",',
        replace: '    "@electric-sql/pglite": "0.5.11",\n    "drizzle-orm": "1.0.0-rc.5",',
      },
    ],
    tests,
  },
  {
    name: 'an entry reaches only what it imports itself',
    edits: [
      {
        file: './entry-closures.test.ts',
        find: 'if (!link.external) visit(link.path)',
        replace: 'if (!link.external && path === from) visit(link.path)',
      },
    ],
    tests,
  },
  {
    name: 'every entry is asked about the root’s closure',
    edits: [
      {
        file: './entry-closures.test.ts',
        find: '  visit(from)',
        replace: "  visit('src/index.ts')",
      },
    ],
    tests,
  },
]
