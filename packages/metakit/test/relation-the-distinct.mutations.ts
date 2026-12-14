/**
 * Mutations for kernel folds `the` and `countDistinct` (eval, SQL, Kept, judge)
 * and partial-row `lowerBound` soundness in `ops/laws.ts`.
 * `pnpm mutate packages/metakit/test/relation-the-distinct.mutations.ts`
 */
const tests = ['packages/metakit/test/relation-the-distinct.test.ts']

export default [
  {
    name: 'theFold refuses ambiguous on >1 matching rows instead of picking the first',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: `  if (passing.length > 1) {
    return new Node.Refusal({
      reason: 'ambiguous',
      at: at(rows),
      detail: 'expected at most one matching row, found more than one',
    })
  }`,
        replace: `  if (passing.length > 100) return null`,
      },
    ],
    tests,
  },
  {
    name: 'canonicalDistinctKey refuses non-finite numbers and NUL-byte strings',
    edits: [
      {
        file: '../src/ops/rows.ts',
        find: `  if (typeof value === 'string') {
    return Node.holdsNul([value]) ? Node.unportable(where) : \`s:\${Node.wellFormed(value)}\`
  }`,
        replace: `  if (typeof value === 'string') {
    return \`s:\${Node.wellFormed(value)}\`
  }`,
      },
    ],
    tests,
  },
  {
    name: 'sqlRefusal rowsRefusal checks count > 1 for the so absorbing operators refuse ambiguity',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: `  if (rows.fold.id === 'the') {
    const tooMany = q\`(\${rowsPiece({
      ...related.success,
      fold: 'count',
      where: Option.isNone(rows.where) ? Option.none() : Option.some(test.success),
      value: Option.none(),
    })} > 1)\`
    return Option.some(body.length === 0 ? tooMany : q\`(\${body} OR \${tooMany})\`)
  }`,
        replace: `  if (rows.fold.id === 'the') return Option.some(body)`,
      },
    ],
    tests,
  },
  {
    name: 'sqlRefusal eachRefusal screens NUL bytes on SQLite for countDistinct',
    edits: [
      {
        file: '../src/sqlRefusal.ts',
        find: `  const needNul = checkNul && ctx.dialect === 'sqlite' && mayHoldNul(node)`,
        replace: `  const needNul = false`,
      },
    ],
    tests,
  },
  {
    name: 'sqlLowering lowerRows refuses non-scalar value for the and countDistinct',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: `    const kind = operandKind(rows.value.value)
    if (kind === 'unknown') {
      return unsupported(
        \`rows.\${related.fold} over related rows requires a scalar value, got \${kind}\`,
        rows.value.value,
      )
    }`,
        replace: `    const kind = operandKind(rows.value.value)
    void kind`,
      },
    ],
    tests,
  },
  {
    name: 'keptTheDistinct theOutcome refuses ambiguous when more than one row matches',
    edits: [
      {
        file: '../src/keptTheDistinct.ts',
        find: `  if (state.matches.size > 1) {
    return keptRefused(
      new Node.Refusal({
        reason: 'ambiguous',
        at: 'rows.the',
        detail: 'expected at most one matching row, found more than one',
      }),
    )
  }`,
        replace: `  if (state.matches.size > 100) return keptValue(null)`,
      },
    ],
    tests,
  },
  {
    name: 'keptTheDistinct stepCountDistinctOne retracts refcount on row removal',
    edits: [
      {
        file: '../src/keptTheDistinct.ts',
        find: `    Removed: ({ key }) => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
      retract(key)
    },`,
        replace: `    Removed: ({ key }) => {
      if (sync.oldOrd === undefined) return
      refusals = removeAuxKey(refusals, key)
    },`,
      },
    ],
    tests,
  },
  {
    name: 'partialRows refuses ambiguous on the even when whole is false',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: `    if (passingCount > 1) {
      return reader.value(
        new Node.Refusal({
          reason: 'ambiguous',
          at: 'rows.the',
          detail: 'expected at most one matching row, found more than one',
        }),
      )
    }`,
        replace: `    if (passingCount > 100) return keptOpen()`,
      },
    ],
    tests,
  },
  {
    name: 'ops/laws lowerBound requires cannotRefuse on all four comparisons',
    edits: [
      {
        file: '../src/ops/laws.ts',
        find: `          !Number.isFinite(k.value) ||
          !view.cannotRefuse(bounded)`,
        replace: `          !Number.isFinite(k.value)`,
      },
    ],
    tests,
  },
  {
    name: 'ops/laws lowerBound settles ord.lt as false when lb >= k',
    edits: [
      {
        file: '../src/ops/laws.ts',
        find: `        if (eff === 'ord.lt' && b >= c) return Option.some({ value: false })`,
        replace: `        if (eff === 'ord.lt' && b > c + 100) return Option.some({ value: false })`,
      },
    ],
    tests,
  },
]
