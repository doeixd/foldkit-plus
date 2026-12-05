/**
 * Mutations for `Eq.equivalence` and `Ord.order` (`packages/metakit/src/ops/traits.ts`):
 * `pnpm mutate packages/metakit/test/eq-ord-traits.mutations.ts`
 */
const tests = ['packages/metakit/test/eq-ord-traits.test.ts']

export default [
  {
    name: 'sameValue drops textIdentity normalization of lone surrogates',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  const left = Node.textIdentity(a === undefined ? null : a)\n  const right = Node.textIdentity(b === undefined ? null : b)',
        replace:
          '  const left = a === undefined ? null : a\n  const right = b === undefined ? null : b',
      },
    ],
    tests,
  },
  {
    name: 'sameValue drops undefined-to-null normalization',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  const left = Node.textIdentity(a === undefined ? null : a)',
        replace: '  const left = Node.textIdentity(a)',
      },
    ],
    tests,
  },
  {
    name: 'sameValue fails to equate -0 and 0',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  return Object.is(left, right) || (left === 0 && right === 0) || Equal.equals(left, right)',
        replace: '  return Object.is(left, right)',
      },
    ],
    tests,
  },
  {
    name: 'compareText uses UTF-16 order instead of code-point order',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  byCodePoint(Node.wellFormed(a), Node.wellFormed(b))',
        replace: '  a < b ? -1 : a > b ? 1 : 0',
      },
    ],
    tests,
  },
  {
    name: 'compareText drops wellFormed normalization of lone surrogates',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  byCodePoint(Node.wellFormed(a), Node.wellFormed(b))',
        replace: '  byCodePoint(a, b)',
      },
    ],
    tests,
  },
  {
    name: 'byCodePoint drops prefix length comparison',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '  if (left.length < right.length) return -1\n  if (left.length > right.length) return 1\n  return 0',
        replace: '  return 0',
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
        find: "      if (literal.includes('\\u0000')) {\n        throw new Error(\n          '[metakit] Eq.equivalence: string literal holds a NUL character, which Eq.is refuses.',",
        replace:
          "      if (false && literal.includes('\\u0000')) {\n        throw new Error(\n          '[metakit] Eq.equivalence: string literal holds a NUL character, which Eq.is refuses.',",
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
        find: '  if (absenceOf(ast).mayBeAbsent) {',
        replace: '  if (false && absenceOf(ast).mayBeAbsent) {',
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
  {
    name: 'Ord.order admits an optional field',
    edits: [
      {
        file: '../src/ops/traits.ts',
        find: '        if (prop.type.context?.isOptional === true) {',
        replace: '        if (false) {',
      },
    ],
    tests,
  },
]
