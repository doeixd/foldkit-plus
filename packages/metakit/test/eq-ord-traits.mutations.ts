/**
 * Mutations for `Eq.equivalence` and `Ord.order` (`packages/metakit/src/ops/traits.ts`):
 * `pnpm mutate packages/metakit/test/eq-ord-traits.mutations.ts`
 */
const tests = ['packages/metakit/test/eq-ord-traits.test.ts']

export default [
  {
    name: 'an equivalence compares by identity, not the kernel',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: 'same(readOrThrow(schema.ast, a), readOrThrow(schema.ast, b))',
        replace: 'Object.is(readOrThrow(schema.ast, a), readOrThrow(schema.ast, b))',
      },
    ],
    tests,
  },
  {
    name: 'an equivalence compares the values as they are stored',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: 'same(readOrThrow(schema.ast, a), readOrThrow(schema.ast, b))',
        replace: 'same(a ?? null, b ?? null)',
      },
    ],
    tests,
  },
  {
    name: 'an equivalence answers of a value a term refuses',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  if (Node.isRefusal(value)) throw new Error(`[metakit] Eq.equivalence: ${value.detail}`)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'compareText uses UTF-16 order instead of code-point order',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: 'byCodePoint(Node.wellFormed(a), Node.wellFormed(b))',
        replace: 'a < b ? -1 : a > b ? 1 : 0',
      },
    ],
    tests,
  },
  {
    name: 'compareText drops wellFormed normalization of lone surrogates',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: 'byCodePoint(Node.wellFormed(a), Node.wellFormed(b))',
        replace: 'byCodePoint(a, b)',
      },
    ],
    tests,
  },
  {
    name: 'byCodePoint drops prefix length comparison',
    edits: [
      {
        file: '../src/textOrder.ts',
        find: 'x === undefined ? -1 : y === undefined ? 1 :',
        replace: 'x === undefined || y === undefined ? 0 :',
      },
    ],
    tests,
  },
  {
    name: 'a tuple or a struct is ordered by its last part first',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '    for (const [at, compare] of parts) {',
        replace: '    for (const [at, compare] of [...parts].reverse()) {',
      },
    ],
    tests,
  },
  {
    name: 'compareBoolean inverts false/true order',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  if (a === b) return 0\n  return a ? 1 : -1',
        replace: '  if (a === b) return 0\n  return a ? -1 : 1',
      },
    ],
    tests,
  },
  {
    name: 'Eq.equivalence stops refusing non-finite Number',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: "    if (!isFiniteNumber(ast)) {\n      throw new Error(\n        '[metakit] Eq.equivalence: number schema admits NaN or non-finite values; use Schema.Finite or Schema.Int.',",
        replace:
          "    if (false && !isFiniteNumber(ast)) {\n      throw new Error(\n        '[metakit] Eq.equivalence: number schema admits NaN or non-finite values; use Schema.Finite or Schema.Int.',",
      },
    ],
    tests,
  },
  {
    name: 'Eq.equivalence stops refusing plain String (admits NUL)',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: "    if (!isText(ast)) {\n      throw new Error(\n        '[metakit] Eq.equivalence: string schema admits text holding a NUL character; use Text.schema.',",
        replace:
          "    if (false && !isText(ast)) {\n      throw new Error(\n        '[metakit] Eq.equivalence: string schema admits text holding a NUL character; use Text.schema.',",
      },
    ],
    tests,
  },
  {
    name: 'Eq.equivalence stops refusing NUL in string literal',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: "      if (hasNul(literal)) {\n        throw new Error(\n          '[metakit] Eq.equivalence: string literal holds a NUL character, which Eq.is refuses.',",
        replace:
          "      if (false && hasNul(literal)) {\n        throw new Error(\n          '[metakit] Eq.equivalence: string literal holds a NUL character, which Eq.is refuses.',",
      },
    ],
    tests,
  },
  {
    name: 'Eq.equivalence stops refusing Record index signatures',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '    if (ast.indexSignatures.length > 0) {',
        replace: '    if (false && ast.indexSignatures.length > 0) {',
      },
    ],
    tests,
  },
  {
    name: 'Eq.equivalence stops refusing non-Option Declaration (e.g. Date)',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: "    throw new Error(\n      '[metakit] Eq.equivalence: unsupported Declaration schema; only Option declarations are supported.',\n    )",
        replace: '    return',
      },
    ],
    tests,
  },
  {
    name: 'Ord.order stops refusing absent schemas (null / undefined / Option)',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  if (absenceOf(ast).declaresAbsence) {',
        replace: '  if (false && absenceOf(ast).declaresAbsence) {',
      },
    ],
    tests,
  },
  {
    name: 'Ord.order stops refusing non-finite Number',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: "    if (!isFiniteNumber(ast)) {\n      throw new Error(\n        '[metakit] Ord.order: number schema admits NaN or non-finite values; use Schema.Finite or Schema.Int.',",
        replace:
          "    if (false && !isFiniteNumber(ast)) {\n      throw new Error(\n        '[metakit] Ord.order: number schema admits NaN or non-finite values; use Schema.Finite or Schema.Int.',",
      },
    ],
    tests,
  },
  {
    name: 'Ord.order stops refusing plain String (admits NUL)',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: "    if (!isText(ast)) {\n      throw new Error(\n        '[metakit] Ord.order: string schema admits text holding a NUL character; use Text.schema.',",
        replace:
          "    if (false && !isText(ast)) {\n      throw new Error(\n        '[metakit] Ord.order: string schema admits text holding a NUL character; use Text.schema.',",
      },
    ],
    tests,
  },
  {
    name: 'Ord.order stops refusing mixed-kind unions',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '      } else if (kind !== memberKind) {',
        replace: '      } else if (false && kind !== memberKind) {',
      },
    ],
    tests,
  },
  {
    name: 'Ord.order admits a list of any length as a tuple',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  if (SchemaAST.isArrays(ast) && ast.rest.length === 0) {',
        replace: '  if (SchemaAST.isArrays(ast)) {',
      },
    ],
    tests,
  },
]
