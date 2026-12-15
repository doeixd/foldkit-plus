/**
 * W12 item 21's change plans, broken in turn:
 * `pnpm mutate packages/metakit/test/item21.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/item21.test.ts',
  'packages/metakit/test/item3-soundness.test.ts',
]

const edit = (name: string, find: string, replace: string, file = '../src/changePlan.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    "a decider's unknown is read as preserved",
    '        known.decided = Verdict.isTrue(verdict)',
    '        known.decided = !Verdict.isFalse(verdict)',
  ),
  edit(
    "a decider's proof drops the Schemas it assumed",
    '              by: Unchanged.Decided({ evidence: verdict.evidence }),\n              receipt: step.schemas,',
    '              by: Unchanged.Decided({ evidence: verdict.evidence }),\n              receipt: emptyReceipt,',
  ),
  edit(
    'a guard the decider finds nothing passes is admitted',
    '      if (Verdict.isTrue(verdict))\n        found',
    '      if (false)\n        found',
    '../src/changeStep.ts',
  ),
  edit(
    'a guard the facts show false is admitted',
    'facts.find(source => Verdict.isFalse(source.decide(guard)))',
    'facts.find(() => false)',
    '../src/changeStep.ts',
  ),
  edit(
    'a part held by several values is not asked about apart',
    'children.every(child => batch.shared.has(Node.key(child)) || Option.isSome(shown(child)))',
    'children.every(child => Option.isSome(shown(child)))',
  ),
  edit(
    "a part's proof is not kept for the next value",
    '        if (known.decided !== undefined) return known.decided',
    '',
  ),
  edit(
    'the budget of questions is never spent',
    '  if (budget.questions !== undefined && questions >= budget.questions)',
    '  if (false)',
    '../src/changeStep.ts',
  ),
  edit(
    "a custom operation's arguments decide its answer",
    '    Call: ({ op, args }) => (Node.isForeign(op) ? [] : args),',
    '    Call: ({ args }) => args,',
    '../src/changeRules.ts',
  ),
  edit(
    'every part counts as reached',
    '      known.reached ??= !disjoint(writes, readsAt(node), apartOptions)',
    '      known.reached ??= true',
  ),
  edit(
    'a shift is trusted with no part shown in the safe range',
    '            rangedBy([...subterms(before), ...subterms(after), ...subterms(by)]),',
    '            Option.some(emptyReceipt),',
  ),
  edit(
    'a key of a transfer need not be held',
    '  if (!keys.every(key => shown.conjuncts.some(c => holds(c, segments, keyField, key))))',
    '  if (false)',
    '../src/changeRows.ts',
  ),
  edit(
    'the keys of a transfer need not be apart',
    '      if (source === undefined) return Option.none()',
    '      if (source === undefined) continue',
    '../src/changeRows.ts',
  ),
  edit(
    "a transfer's rows need not keep their form",
    '  if (Option.isNone(forms) || !sameForm(forms.value[0], forms.value[1])) return Option.none()',
    '  if (Option.isNone(forms)) return Option.none()',
    '../src/changeRows.ts',
  ),
  edit(
    'every key compared with another is equal to it',
    '      if (a !== undefined && b !== undefined) return Node.Lit({ value: a === b })',
    '      if (a !== undefined && b !== undefined) return Node.Lit({ value: true })',
    '../src/changeRows.ts',
  ),
  edit(
    "a product's change reads the old left side",
    '        const right = isZero(db) ? undefined : call(mulOp, isZero(da) ? a! : after(a!), db)',
    '        const right = isZero(db) ? undefined : call(mulOp, a!, db)',
    '../src/changeShift.ts',
  ),
  edit(
    'a kept answer is served for another state Schema',
    'Schema.Struct(Object.fromEntries(slicesOf(question).map(',
    'Schema.Struct(Object.fromEntries(slicesOf(question).slice(1).map(',
    '../src/prove/change.ts',
  ),
]
