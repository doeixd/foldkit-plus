/**
 * Planted offences and stale-row checks for `test/read-once-boundary.test.ts`
 * (`census:read-once-boundary`, Rule 35).
 *
 * The test reads `src` with `readFileSync`, which Vite's mutation plugin never
 * sees, so each mutation edits `readSource` in the test itself to inject an
 * offence into a clean module (or repair a listed one so its row goes stale).
 *
 * Run: `pnpm mutate packages/metakit/test/read-once-boundary.mutations.ts`
 */
const tests = ['packages/metakit/test/read-once-boundary.test.ts']
const find = 'const readSource = (file: string): string => read(file, srcDir)'

const appending = (target: string, appended: string) =>
  `const readSource = (file: string): string => read(file, srcDir) + (file === '${target}' ? ${JSON.stringify(appended)} : '')`

const replacing = (target: string, before: string, after: string) =>
  `const readSource = (file: string): string => file === '${target}' ? read(file, srcDir).replace(${JSON.stringify(before)}, ${JSON.stringify(after)}) : read(file, srcDir)`

export default [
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
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: replacing(
          'can.ts',
          'canWith(transition, partial, checkReaderOptions(options))',
          '((options as { readonly tag?: string } | undefined)?.tag, (options as { readonly tag?: string } | undefined)?.tag, canWith(transition, partial, checkReaderOptions(options)))',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: public function reads an option field inside a loop',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: replacing(
          'can.ts',
          'const checked = checkReaderOptions(options)',
          'const checked = checkReaderOptions(options)\n  for (const _i of [0, 1]) { void (options as { readonly tag?: string } | undefined)?.tag }',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: public function walks caller state in a loop without one snapshot (reading() removed from affordances)',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: replacing('can.ts', 'const walk = reading(true)', 'const walk = undefined'),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: public function walks caller partial twice without one snapshot',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: replacing(
          'can.ts',
          'canWith(transition, partial, checkReaderOptions(options))',
          '(canWith(transition, partial, checkReaderOptions(options)), canWith(transition, partial, checkReaderOptions(options)))',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: stale row in raw option reads table fails when offence is removed',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: replacing(
          'footprintApart.ts',
          'const res = apartPlace(w, r, options?.facts)',
          'const res = apartPlace(w, r, undefined)',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: stale row in double option reads table fails when offence is removed',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: replacing(
          'conformanceValues.ts',
          'options?.maxDiscards === undefined\n      ? { seed, count, size }\n      : { seed, count, size, maxDiscards: options.maxDiscards }',
          '(() => { const maxDiscards = options?.maxDiscards; return maxDiscards === undefined ? { seed, count, size } : { seed, count, size, maxDiscards } })()',
        ),
      },
    ],
    tests,
  },
  {
    name: 'read-once boundary: stale row in double caller walks table fails when offence is removed',
    edits: [
      {
        file: './read-once-boundary.test.ts',
        find,
        replace: replacing(
          'loweredObservedTable.ts',
          'const keys = keysOf(field, rows, row => selectedKey(selector, row))',
          'const snap = copyRead(rows, copying()) as ReadonlyArray<Row>\n  const keys = keysOf(field, snap, row => selectedKey(selector, row))',
        ),
      },
    ],
    tests,
  },
]
