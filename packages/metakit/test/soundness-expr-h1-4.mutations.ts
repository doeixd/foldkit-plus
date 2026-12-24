const tests = ['packages/metakit/test/soundness-expr-h1-4.test.ts']

export default [
  {
    name: 'H1: partialRows skips readHeld on find without value',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: `      const normalized =
        (rows.fold.id === 'find' || rows.fold.id === 'the') &&
        Option.isNone(rows.value) &&
        !Node.isRefusal(combined)
          ? readHeld(combined)
          : combined
      return reader.value(normalized)`,
        replace: '      return reader.value(combined)',
      },
    ],
    tests,
  },
  {
    name: 'H2: lookupPartial uses normalizeRead instead of readHeld for non-raw reads',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: `  return raw || isWhole(current, ast, new Set(), reads)
    ? Option.some(raw ? normalizeRead(current) : readValue(current))
    : Option.none()`,
        replace:
          '  return raw || isWhole(current, ast, new Set(), reads) ? Option.some(normalizeRead(current)) : Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'H3: partialRows bakes source when Related slot is Absent',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: "  if (Elements.$is('Absent')(held.value)) return kept(true)",
        replace: "  if (Elements.$is('Absent')(held.value)) return kept()",
      },
    ],
    tests,
  },
  {
    name: 'H3: partialRows bakes outer List rows when body contains nested Related',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: '  const keptOpen = (lowerBound?: number): T =>\n    kept(Node.rowsBody(rows).some(containsRelated), lowerBound)',
        replace: '  const keptOpen = (lowerBound?: number): T => kept(false, lowerBound)',
      },
    ],
    tests,
  },
  {
    name: 'H4: residualizeNode skips -0 normalization on Lit',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: `      Lit: lit =>
        lit.value === undefined
          ? Node.Lit({ value: null })
          : Object.is(lit.value, -0)
            ? Node.Lit({ value: 0 })
            : lit,`,
        replace: '      Lit: lit => (lit.value === undefined ? Node.Lit({ value: null }) : lit),',
      },
    ],
    tests,
  },
  {
    name: 'H4: settleNode skips normalizeRead on Lit',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: '      Lit: ({ value }) => (value === undefined ? null : normalizeRead(value)),',
        replace: '      Lit: ({ value }) => (value === undefined ? null : value),',
      },
    ],
    tests,
  },
]
