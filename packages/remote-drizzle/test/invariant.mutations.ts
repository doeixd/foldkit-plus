/**
 * Invariants in the Drizzle writer, state and transition, each step broken in
 * turn: `pnpm mutate packages/remote-drizzle/test/invariant.mutations.ts`
 * checks that a test fails for every one.
 */
const drizzle = '../src/index.ts'
const checks = '../src/checks.ts'
const tests = [
  'packages/remote-drizzle/test/invariant.test.ts',
  'packages/remote-drizzle/test/transition.test.ts',
]
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'the statement does not judge the row',
    drizzle,
    'yield* holdingInvariants(judged,',
    'yield* holdingInvariants([],',
  ),
  edit(
    'the statement judges the row before the write',
    drizzle,
    'if (Object.hasOwn(values, name)) next[name] = asColumn(column, values[name])',
    '{ void column; void name }',
  ),
  edit(
    'an increment is judged unmoved',
    drizzle,
    'const next: Record<string, SQL> = Object.assign(Object.create(null), moved)',
    'const next: Record<string, SQL> = Object.create(null)',
  ),
  edit(
    'a miss is never classified as invalid',
    drizzle,
    'if (Option.isSome(broken)) return yield* broken.value',
    '',
  ),
  edit('an invariant speaks before the precondition', drizzle, 'if (holdsWhen) {', 'if (true) {'),
  edit(
    'a miss judges the row without its amounts',
    drizzle,
    'proposedOf(judgedRow(row), { values: setIn(bound), increments, assignments })',
    'proposedOf(judgedRow(row), { values: setIn(bound), increments: {}, assignments })',
  ),
  edit(
    'a miss judges no transition',
    drizzle,
    'brokenIn(judged, retried ? { after } : { before, after })',
    'brokenIn(judged, { after })',
  ),
  {
    // The stored Schema's fields are the invariants' too: either list alone reads them.
    name: 'a miss reads no field an invariant reads',
    edits: [
      {
        file: drizzle,
        find: '...judged.flatMap(held => [...held.before, ...held.after]),',
        replace: '',
      },
      { file: drizzle, find: '...Object.keys(of.stored),', replace: '' },
    ],
    tests,
  },
  edit(
    'an insert is not judged',
    drizzle,
    'Option.match(refusalOf(failures), { onNone: () => Effect.void, onSome: Effect.fail }),',
    'Effect.void,',
  ),
  edit(
    'an invariant the database cannot run is found at the first write',
    drizzle,
    '    compilePredicates([held.predicate], binding, {}, invariantName(held))\n',
    '    void held\n',
  ),
  edit(
    'a binding keeps no invariant',
    '../src/bind.ts',
    'invariants: Domain.Entity.invariants(entity),',
    'invariants: [],',
  ),
  edit(
    'an insert may leave a field an invariant reads unset',
    '../../remote-server/src/index.ts',
    'if (kind.inserts) {',
    'if (false) {',
  ),
  edit(
    'a constraint passes a row its condition calls unknown',
    checks,
    'sql`(${condition}) is true`',
    'sql`(${condition})`',
  ),
  {
    ...edit(
      'a constraint holding a parameter is taken',
      checks,
      'if (query.params.length > 0)',
      'if (false)',
    ),
    survives:
      'Drizzle inlines every value the compiler passes it, so no test reaches the guard; it keeps a value Drizzle did not inline from becoming a silent `?` in a constraint',
  },
  edit(
    'a transition invariant becomes a constraint',
    checks,
    'if (Domain.Entity.readsBefore(held)) {',
    'if (false) {',
  ),
  edit(
    'a retry is answered with every field the miss read',
    drizzle,
    'Object.entries(row).filter(([key]) => answers.has(key))',
    'Object.entries(row)',
  ),
  {
    ...edit(
      'an invariant over a hidden member is named',
      '../../guard/src/serverMembers.ts',
      '[...held.before, ...held.after].some(key => valueRuled(ruled, named, key)),',
      'false,',
    ),
    tests: ['packages/guard/test/invariant.test.ts'],
  },
  {
    name: 'a retry of a write that landed is judged as a change',
    edits: [
      {
        file: '../src/index.ts',
        find: 'brokenIn(judged, retried ? { after } : { before, after })',
        replace: 'brokenIn(judged, { before, after })',
      },
    ],
    tests: ['packages/remote-drizzle/test/transition.test.ts'],
  },
]
