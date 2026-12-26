/**
 * `@doeixd/metakit/pairs` and the evidence and report of `@doeixd/metakit/temporal`, each broken in turn:
 *   `pnpm mutate packages/metakit/test/pairs.mutations.ts`
 *
 * The two that declare a way of writing commutative are the hazard the plan
 * names, "a pair decided True wrongly": the walk run over a decided pair turns
 * red. The first is caught by the notebook of `pairs.test.ts`, the second by
 * the todo app's own walks.
 */
const pairs = '../src/pairs.ts'
const report = '../src/temporalReport.ts'
const discharge = '../src/temporalDischarge.ts'
const properties = '../src/ops/ways.ts'
const tests = ['packages/metakit/test/pairs.test.ts']
const evidenceTests = ['packages/metakit/test/temporal-evidence.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'evidence keeps the caller obligation objects as they were given',
    report,
    '    owed: account.owed.map(({ kind, detail, name, over, eitherOrder }) => ({\n      kind,\n      detail,\n      name,\n      over: [...over],\n      ...(eitherOrder === undefined ? {} : { eitherOrder }),\n    })),',
    '    owed: account.owed,',
  ),
  mutation(
    'a refused step is named by its Message alone, not its supplied values',
    pairs,
    '        refused.push(step)',
    '        refused.push({ ...step, supplied: undefined })',
  ),
  mutation(
    'append is declared commutative, so two appends are decided and the walk of the decision is red',
    properties,
    'append: { commutes: {} },',
    "append: { commutes: { append: 'always' } },",
  ),
  {
    name: 'insert is declared commutative, so the todo app decides its inserts and a walk turns red',
    edits: [
      {
        file: properties,
        find: "insert: { commutes: {}, idempotent: 'always' },",
        replace: "insert: { commutes: { insert: 'always' }, idempotent: 'always' },",
      },
    ],
    tests: ['examples/todo-app/test/pairs.test.ts'],
  },
  mutation(
    'the walk drops supplied values when dispatching a step',
    pairs,
    'supplied: step.supplied,',
    'supplied: {},',
  ),
  mutation(
    'the walk never reports a difference',
    pairs,
    'if (difference.length > 0) {',
    'if (false) {',
  ),
  mutation(
    'the records emitted are not compared',
    pairs,
    'return { state: at, emitted, refused }',
    'return { state: at, emitted: [], refused }',
  ),
  mutation(
    'a refusal is not told by which Message was refused',
    pairs,
    'refused.push(step)',
    "refused.push('')",
  ),
  mutation(
    'a generated Message is never drawn toward the rows of the state',
    pairs,
    'if (pick.length === 0 || next() > 0.75) continue',
    'continue',
  ),
  mutation(
    'every run of a walk uses the first seed',
    pairs,
    'const seed = firstSeed + run',
    'const seed = firstSeed',
  ),
  mutation(
    'a replacement the Schema refuses is kept',
    pairs,
    'if (accepts(candidate)) current = candidate',
    'current = candidate',
  ),
  mutation(
    'a pair that does not decide is left out of the obligations',
    pairs,
    'Verdict.isTrue(pair.verdict)\n      ? []',
    'false\n      ? []',
  ),
  mutation(
    'the report is ok while a decision is refuted',
    report,
    'ok: open.length === 0 && refuted.length === 0,',
    'ok: open.length === 0,',
  ),
  mutation(
    'the report is ok while an obligation is open',
    report,
    'ok: open.length === 0 && refuted.length === 0,',
    'ok: refuted.length === 0,',
  ),
  mutation(
    'a walk that found the order matters does not discharge its obligation',
    discharge,
    "WalkResult.$is('Held')(result) || answer !== undefined",
    "WalkResult.$is('Held')(result)",
  ),
  {
    ...mutation(
      'a walk that broke discharges its obligation',
      discharge,
      "WalkResult.$is('Held')(result) || answer !== undefined",
      'true',
    ),
    survives:
      'equivalent: `report` and `undischarged` ask `broke` first, which keeps open every ordinary walk that broke, so `closes` never sees one',
  },
  mutation(
    'an obligation is declared where its declaring code is not named',
    report,
    'where: scope.where ?? callerOf(),',
    "where: scope.where ?? 'unknown',",
  ),
  {
    name: 'a discharge of an obligation not owed is taken',
    edits: [
      { file: report, find: 'if (found === undefined) {', replace: 'if (found === null) {' },
      { file: report, find: 'found.push(discharge)', replace: 'found?.push(discharge)' },
    ],
    tests,
  },
  {
    name: 'a name listed twice in one account is accepted',
    edits: [
      {
        file: report,
        find: 'if (listed.has(name)) {',
        replace: 'if (listed.has(name) && listed.size < 0) {',
      },
    ],
    tests,
  },
  {
    name: 'the report merges two owners’ obligations of one name',
    edits: [
      {
        file: report,
        find: 'const key = `${owner}\\u0000${name}`',
        replace: 'const key = name',
      },
    ],
    tests: evidenceTests,
  },
  {
    name: 'one owner and name given twice is accepted, the later replacing the first',
    edits: [
      {
        file: report,
        find: 'if (before !== undefined) {',
        replace: 'if (before !== undefined && before === owner) {',
      },
    ],
    tests: evidenceTests,
  },
  {
    name: 'the report reads open obligations kept from an earlier report',
    edits: [
      {
        file: report,
        find: '  const open: Array<OpenObligation> = []\n  const discharged',
        replace: '  const discharged',
      },
      {
        file: report,
        find: 'export const report = (',
        replace: 'const open: Array<OpenObligation> = []\nexport const report = (',
      },
    ],
    tests: evidenceTests,
  },
  mutation(
    'a decided pair a walk broke is not refuted',
    report,
    "Walked: ({ result }) => WalkResult.$is('Broken')(result),",
    "Walked: ({ result }) => WalkResult.$is('Held')(result),",
  ),
  {
    name: 'a pair whose walk sampled no state is closed as "the order matters"',
    edits: [
      {
        file: pairs,
        find: "...(Temporal.WalkResult.$is('Broken')(result)",
        replace: "...(!Temporal.WalkResult.$is('Held')(result)",
      },
      {
        file: discharge,
        find: ": WalkResult.$is('Held')(result) || answer !== undefined",
        replace: ': answer !== undefined',
      },
    ],
    tests: ['packages/metakit/test/pairs.unsampled.test.ts'],
  },
]
