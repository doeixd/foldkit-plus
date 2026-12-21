/**
 * The route language's printer, parser and definitions, broken in turn:
 * `pnpm mutate examples/metakit/test/routes.mutations.ts`.
 */
const tests = ['examples/metakit/test/routes.test.ts']

export default [
  {
    name: 'the printer joins search pairs with a semicolon',
    edits: [
      { file: '../src/routes/index.ts', find: "pairs.join('&')", replace: "pairs.join(';')" },
    ],
    tests,
  },
  {
    name: 'a plus in a search value is not read as a space',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: "(eq < 0 ? '' : pair.slice(eq + 1)).replaceAll('+', ' ')",
        replace: "(eq < 0 ? '' : pair.slice(eq + 1))",
      },
    ],
    tests,
  },
  {
    name: 'the escape leaves the characters of a URL structure alone',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'try: () => encodeURIComponent(text),',
        replace: 'try: () => encodeURI(text),',
      },
    ],
    tests,
  },
  {
    name: 'the parser keeps the empty segment a trailing slash leaves',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: "if (raw[raw.length - 1] === '') raw.pop()",
        replace: 'if (false) raw.pop()',
      },
    ],
    tests,
  },
  {
    name: 'the parser reads a dot segment as text',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: "if (text === '.' || text === '..') return yield* Result.fail('a path has no dot segment')",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the printer prints an empty parameter',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: "fields[p.key] === '' || fields[p.key] === '.' || fields[p.key] === '..'",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a scalar search key given twice takes the first',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'if (values.length > 1) return Result.fail(',
        replace: 'if (false) return Result.fail(',
      },
    ],
    tests,
  },
  {
    name: 'the printer reverses a repeated key',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'for (const each of values.success) {',
        replace: 'for (const each of [...values.success].reverse()) {',
      },
    ],
    tests,
  },
  {
    name: 'two routes may share a tag',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'if (new Set(tags).size !== tags.length)',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'two routes may share a fixed path',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'if (new Set(fixedPaths).size !== fixedPaths.length) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'parse drops its retraction claim on print',
    edits: [
      {
        file: '../src/routes/app.ts',
        find: 'claims: { retraction: { of: print } },',
        replace: 'claims: {},',
      },
    ],
    tests,
  },
  {
    name: 'UrlText admits a lone surrogate',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'Schema.makeFilter(text => wellFormed(text) && !hasNul(text), {',
        replace: 'Schema.makeFilter(text => !hasNul(text), {',
      },
    ],
    tests,
  },
  {
    name: 'UrlText admits a NUL character',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'Schema.makeFilter(text => wellFormed(text) && !hasNul(text), {',
        replace: 'Schema.makeFilter(text => wellFormed(text), {',
      },
    ],
    tests,
  },
  {
    name: 'wellFormed refuses a valid surrogate pair',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'if (!(next >= 0xdc00 && next <= 0xdfff)) return false',
        replace: 'return false',
      },
    ],
    tests,
  },
  {
    name: 'SegmentText admits dot segments',
    edits: [
      {
        file: '../src/routes/index.ts',
        find: 'Schema.makeFilter(text => !unwritable(text), {',
        replace: 'Schema.makeFilter(() => true, {',
      },
    ],
    tests,
  },
  {
    name: 'a read keeps the lone surrogate a state holds',
    edits: [
      {
        file: '../../../packages/metakit/src/ops/eval.ts',
        find: "typeof value === 'string'\n      ? wellFormed(value)\n      : value",
        replace: 'value',
      },
    ],
    tests,
  },
] satisfies ReadonlyArray<{
  readonly name: string
  readonly edits: ReadonlyArray<{
    readonly file: string
    readonly find: string
    readonly replace: string
  }>
  readonly tests: ReadonlyArray<string>
}>
