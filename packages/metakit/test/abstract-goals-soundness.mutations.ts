const tests = ['packages/metakit/test/abstract-goals-soundness.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'container equality reports only the first unresolved check',
    '../src/abstract/entail.ts',
    "refusesNaN.has(call.op.id) && mayHoldNaN() ? 'NUL text or NaN' : 'NUL text'",
    "'NUL text'",
  ),
  edit(
    'H1: notNaN treats finite upper bound alone as excluding NaN',
    '../src/abstract/values.ts',
    'return Number.isFinite(iv.lo)',
    'return Number.isFinite(iv.lo) || Number.isFinite(iv.hi)',
  ),
  edit(
    'H1: rulesUnder assumes built-in upper-only numeric bounds on non-finite Schema.Number',
    '../src/abstract/stepCheck.ts',
    'return takeNanUpperRule(prefixed, nanUppers) ? [] : [prefixed]',
    'return [prefixed]',
  ),
  edit(
    'H2: monotoneForeignTerm skips total requirement on non-singleton intervals',
    '../src/abstract/rowOf.ts',
    'if (intervals.some(iv => iv.lo !== iv.hi) && !isTotal) return false',
    'if (false && intervals.some(iv => iv.lo !== iv.hi) && !isTotal) return false',
  ),
  edit(
    'H3: isDistinctSetExpr accepts unsorted distinct array literals for Sets.of',
    '../src/abstract/afterWrites.ts',
    'if (order >= 0) return false',
    'if (order === 0) return false',
  ),
  edit(
    'H4: collectFields ignores Unknown/Any/Void when computing nullable',
    '../src/abstract/fields.ts',
    'const nullable = under || noValue || optional',
    'const nullable = under || absence.declaresAbsence || optional',
  ),
  edit(
    'M1: rulesUnder drops only projected-read unread checks instead of all non-Kind unread checks',
    '../src/abstract/stepCheck.ts',
    '.filter(check => !isKindUnread(check))',
    '.filter(Expr.isProjectedRead)',
  ),
  edit(
    'M1: checkTransitionGaps leaves Opaque unread markers in postGoals',
    '../src/abstract/stepCheck.ts',
    "      preInvariants\n        .filter(inv => !Node.$is('Opaque')(inv))\n        .map(inv => afterWritesRead(inv, stateSchema.ast, writes)),",
    '      preInvariants.map(inv => afterWritesRead(inv, stateSchema.ast, writes)),',
  ),
]
