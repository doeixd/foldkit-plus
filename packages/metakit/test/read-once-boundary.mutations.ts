/**
 * Planted offences and stale-row checks for `test/read-once-boundary.test.ts`
 * (`census:read-once-boundary`, Rule 35).
 *
 * The test reads `src` as text. An offence is put in, or a listed one repaired
 * so its row goes stale, by an edit of the module itself; one that is only
 * added is added by the test's `readSource`, since it stands in for no text.
 *
 * Run: `pnpm mutate packages/metakit/test/read-once-boundary.mutations.ts`
 */
import { inSource } from './support/inSource.js'

const spec = 'read-once-boundary.mutations.ts'
const tests = ['packages/metakit/test/read-once-boundary.test.ts']
const find = 'const readSource = (file: string): string => read(file, srcDir)'

const appending = (target: string, appended: string) =>
  `const readSource = (file: string): string => read(file, srcDir) + (file === '${inSource(spec, target)}' ? ${JSON.stringify(appended)} : '')`

const replacing = (target: string, find: string, replace: string) => ({
  file: `../src/${target}`,
  find,
  replace,
})

export default [
  {
    name: 'read-once boundary: a named export exposes every sibling in a barrel',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find: "wanted === '*' || wanted === name",
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: raw read of options.foreign outside shared readers',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: appending(
          'can.ts',
          '\nexport const plantedRawForeign = (options?: { readonly foreign?: unknown }) => options?.foreign\n',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: raw read of options.rewritePolicy outside shared readers',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: appending(
          'can.ts',
          '\nexport const plantedRawPolicy = (options?: { readonly rewritePolicy?: unknown }) => options?.rewritePolicy\n',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: raw read of options.facts outside shared readers',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: appending(
          'can.ts',
          '\nexport const plantedRawFacts = (options?: { readonly facts?: unknown }) => options?.facts\n',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: destructuring foreign from raw options outside shared readers',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: appending(
          'can.ts',
          '\nexport const plantedDestruct = (options?: { readonly foreign?: unknown }) => { const { foreign } = options ?? {}; return foreign }\n',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: public function reads same option field twice on one path',
    edits: [
      replacing(
        'can.ts',
        'canWith(ownTransition(transition), partial, checkReaderOptions(options))',
        '((options as { readonly tag?: string } | undefined)?.tag, (options as { readonly tag?: string } | undefined)?.tag, canWith(ownTransition(transition), partial, checkReaderOptions(options)))',
      ),
    ],
    tests,
  },
  {
    name: 'read-once boundary: public function reads an option field inside a loop',
    edits: [
      replacing(
        'can.ts',
        'const checked = checkReaderOptions(options)\n  // Built on the first message',
        'const checked = checkReaderOptions(options)\n  for (const _i of [0, 1]) { void (options as { readonly tag?: string } | undefined)?.tag }\n  // Built on the first message',
      ),
    ],
    tests,
  },
  {
    name: 'read-once boundary: public function walks caller state in a loop without one snapshot (reading() removed from affordances)',
    edits: [replacing('can.ts', 'const walk = reading(true)', 'const walk = undefined')],
    tests,
  },
  {
    name: 'read-once boundary: public function walks caller partial twice without one snapshot',
    edits: [
      replacing(
        'can.ts',
        'canWith(ownTransition(transition), partial, checkReaderOptions(options))',
        '(canWith(ownTransition(transition), partial, checkReaderOptions(options)), canWith(ownTransition(transition), partial, checkReaderOptions(options)))',
      ),
    ],
    tests,
  },
  {
    name: 'read-once boundary: stale row in raw option reads table fails when offence is removed',
    edits: [
      replacing(
        'footprintApart.ts',
        'const res = apartPlace(w, r, options?.facts)',
        'const res = apartPlace(w, r, undefined)',
      ),
    ],
    tests,
  },
  {
    name: 'read-once boundary: stale row in double option reads table fails when offence is removed',
    edits: [
      replacing(
        'conformanceValues.ts',
        'options?.maxDiscards === undefined\n      ? { seed, count, size }\n      : { seed, count, size, maxDiscards: options.maxDiscards }',
        '(() => { const maxDiscards = options?.maxDiscards; return maxDiscards === undefined ? { seed, count, size } : { seed, count, size, maxDiscards } })()',
      ),
    ],
    tests,
  },
  {
    name: 'read-once boundary: stale row in double caller walks table fails when offence is removed',
    edits: [
      replacing(
        'artifactEvidence.ts',
        "import type { SchemaFingerprint } from './schemaInterface.js'",
        "import { copyRead, copying } from './readOnce.js'\nimport type { SchemaFingerprint } from './schemaInterface.js'",
      ),
      replacing(
        'artifactEvidence.ts',
        '  const identities =\n    input.foreignIdentities === undefined',
        '  const snap = copyRead(input, copying())\n  const identities =\n    snap.foreignIdentities === undefined',
      ),
    ],
    tests,
  },
]
