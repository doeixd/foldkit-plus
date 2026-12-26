/** `pnpm mutate packages/metakit/test/version-keys.mutations.ts` */
import { readFileSync } from 'node:fs'

const tests = ['packages/metakit/test/version-keys.test.ts']

// Read off the table itself: only a row's last record is compared, and records are appended.
const [, row = ''] = readFileSync(
  new URL('./version-keys.table.ts', import.meta.url),
  'utf8',
).split("id: 'evaluation',")
const recorded = row
  .split("id: '")[0]!
  .match(/[0-9a-f]{64}/g)
  ?.at(-1)
if (recorded === undefined) throw new Error('the evaluation row holds no record')

export default [
  {
    name: 'a key does not hold a module its files load, and nothing says why',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: '!held.has(file) && !below.has(file) && !Object.hasOwn(outside, file)',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a module is said to be outside a key that never loads it',
    edits: [
      {
        file: './version-keys.outside.ts',
        find: "    'historyBudget.ts',",
        replace: "    'historyBudget.ts',\n    'historyPretty.ts',",
      },
    ],
    tests,
  },
  {
    name: 'a reason names a key that does not hold the module',
    edits: [
      {
        file: './version-keys.outside.ts',
        find: "...under('hash-relation', ['relationHash.ts']),\n    ...bounds('artifactLimits.ts'",
        replace: "...under('hash-policy', ['relationHash.ts']),\n    ...bounds('artifactLimits.ts'",
      },
    ],
    tests,
  },
  {
    name: 'a closure changes and its recorded hash does not',
    edits: [
      {
        file: './version-keys.table.ts',
        find: recorded,
        replace: `${recorded.startsWith('0') ? '1' : '0'}${recorded.slice(1)}`,
      },
    ],
    tests,
  },
  {
    name: 'the evaluator`s version moves without a record',
    edits: [
      {
        file: '../src/evaluationVersion.ts',
        find: 'export const EVALUATION_VERSION = 57',
        replace: 'export const EVALUATION_VERSION = 58',
      },
    ],
    tests,
  },
  {
    name: "the prover's reader version moves without a record",
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: '  version: `${PACKAGE_VERSION}+prove@32`,',
        replace: '  version: `${PACKAGE_VERSION}+prove@33`,',
      },
    ],
    tests,
  },
  {
    name: 'a release moves and the version its readers hold does not',
    edits: [
      {
        file: '../src/packageVersion.ts',
        find: "export const PACKAGE_VERSION = '0.1.0'",
        replace: "export const PACKAGE_VERSION = '0.0.9'",
      },
    ],
    tests,
  },
  {
    name: "the solver's lowering pass moves without a record",
    edits: [
      {
        file: '../src/prove/lowerTypes.ts',
        find: "export const z3LowerPass: PassMeta = { id: 'metakit.z3.lower', version: 1 }",
        replace: "export const z3LowerPass: PassMeta = { id: 'metakit.z3.lower', version: 2 }",
      },
    ],
    tests,
  },
  {
    name: 'a version is deleted from the table',
    edits: [
      {
        file: './version-keys.table.ts',
        find: "sites: ['hash.ts#domain:kept'],",
        replace: 'sites: [],',
      },
    ],
    tests,
  },
  {
    name: 'a record repeats a version and needs no reason',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: 'record.version === key.history[at - 1]!.version && !record.unchanged',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a version a row rests on is hashed again in the row',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: 'for (const file of modulesOf(lower, all, imports)) own.delete(file)',
        replace: 'for (const file of modulesOf(lower, all, imports)) own.add(file)',
      },
    ],
    tests,
  },
  {
    name: 'a folder a row names holds only the modules its roots import',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: 'if (key.dirs?.some(dir => file.startsWith(dir))) own.add(file)',
        replace: 'if (false) own.add(file)',
      },
    ],
    tests,
  },
  {
    name: 'comments count as code',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: "if (part.startsWith('//')) return ''",
        replace: "if (false) return ''",
      },
    ],
    tests,
  },
  {
    name: 'a drift names every module, committed or not',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: '.filter(path => differing.has(path))',
        replace: '.filter(() => true)',
      },
    ],
    tests,
  },
  {
    name: 'the census reads the working tree where the index holds another content',
    edits: [
      {
        file: './support/versionKeys.ts',
        find: "texts.set(entry.file, out.subarray(end + 1, end + 1 + size).toString('utf8'))",
        replace:
          "texts.set(entry.file, globalThis.process.getBuiltinModule('node:fs').readFileSync(cwd + '/' + prefix + entry.file, 'utf8'))",
      },
    ],
    tests,
  },
]
