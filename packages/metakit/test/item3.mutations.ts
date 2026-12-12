/**
 * W12 item 3's change plans, broken in turn:
 * `pnpm mutate packages/metakit/test/item3.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/item3.test.ts',
  'packages/metakit/test/item3-soundness.test.ts',
  'packages/metakit/test/properties.test.ts',
]

const edit = (name: string, find: string, replace: string, file = '../src/changePlan.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'every pair is kept by its footprints',
    '    if (disjoint(writes, reads))\n      return keep(',
    '    if (true)\n      return keep(',
  ),
  edit(
    'a reordering preserves what reads more than which rows there are',
    '            isMembership(place, write.target.length),',
    '            true,',
  ),
  edit(
    'every write is a reordering',
    "node.op.id !== 'arr.move') return false",
    "node.op.id === 'arr.move') return true",
    '../src/changeRules.ts',
  ),
  edit(
    'a bare read of a written field is put through the write',
    "      if (Node.$is('Path')(node)) return Option.none()\n      const at = readsAt(node)",
    '      const at = readsAt(node)',
  ),
  edit(
    'a write of a part of what the value reads is put in place of nothing',
    '              text(segmentsOf(place)) === text(write.target),',
    '              true,',
  ),
  {
    name: 'a linear form is trusted with no part shown in the safe range',
    edits: [
      {
        file: '../src/changeRules.ts',
        find: '        proves(facts, call(gteOp, part, lit(-MAX))),',
        replace: '        Option.some(emptyReceipt),',
      },
      {
        file: '../src/changeRules.ts',
        find: '        proves(facts, call(lteOp, part, lit(MAX))),',
        replace: '        Option.some(emptyReceipt),',
      },
    ],
    tests,
  },
  edit(
    'a linear form over finite reals is trusted',
    '            !sameForm(was, is) || !integral(before) || !integral(after)',
    '            !sameForm(was, is)',
  ),
  edit(
    'a threshold keeps the answer it moves away from',
    '      stable: moves === order[at],',
    '      stable: moves !== order[at],',
    '../src/changeRules.ts',
  ),
  edit(
    'the sign of the amount is not shown',
    '    Option.map(proves(facts, call(gteOp, amount, lit(0))), receipt => ({',
    '    Option.map(Option.some(emptyReceipt), receipt => ({',
    '../src/changeRules.ts',
  ),
  edit(
    "a threshold's other side may be written too",
    '  if (at < 0 || !unwritten(node.args[1 - at]!)) return Option.none()',
    '  if (at < 0) return Option.none()',
    '../src/changeRules.ts',
  ),
  edit(
    'the amount need not sit where the identity does',
    '  if (amountAt < 0 || !fits || towards === undefined) return Option.none()',
    '  if (amountAt < 0 || towards === undefined) return Option.none()',
    '../src/changeRules.ts',
  ),
  edit(
    'a total of finite reals is kept from its row changes',
    '      return Option.exists(node.value, integral) ? unwind(node.over.list, own) : Option.none()',
    '      return unwind(node.over.list, own)',
    '../src/changeRules.ts',
  ),
  edit(
    'a delta takes writes beside its list',
    '  if (!startsWith(write.target, list)) return false',
    '',
    '../src/changeRules.ts',
  ),
  edit(
    'a delta follows a list with no key',
    '      declaredKeyOfList(list) !== undefined',
    '      true',
    '../src/changeRules.ts',
  ),
  edit(
    'the decider is asked about finite reals',
    '          ({ before, after }) => exact(before) && exact(after),',
    '          () => true,',
  ),
  edit(
    "a decider's unknown is read as preserved",
    '        known.decided = Verdict.isTrue(verdict)',
    '        known.decided = !Verdict.isFalse(verdict)',
  ),
  edit(
    'next keeps a value kept while stable whatever it held',
    '      return step.held === plan.stable ? step.held : step.evaluate()',
    '      return step.held',
    '../src/change.ts',
  ),
  edit(
    'next keeps a value the plan says to evaluate',
    "    case 'Evaluate':\n      return step.evaluate()",
    "    case 'Evaluate':\n      return step.held",
    '../src/change.ts',
  ),
  edit(
    'next evaluates instead of moving a value by its rows',
    '          return step.rows === undefined ? step.evaluate() : step.rows(plan.change.list)',
    '          return step.evaluate()',
    '../src/change.ts',
  ),
  edit(
    'the guard of an admitted step is not told to the facts',
    '        conjuncts.reduce((told, conjunct) => told.narrow?.(conjunct, true) ?? told, source),',
    '        source,',
    '../src/changeStep.ts',
  ),
  edit(
    'the receipt drops the Schemas it assumed',
    '  assumptions: Array.from(new Set(receipts.flatMap(r => r.assumptions))),',
    '  assumptions: [],',
    '../src/changeRules.ts',
  ),
  edit(
    'a difference is read as a sum',
    '      return left && right && added(left, right, -1)',
    '      return left && right && added(left, right, 1)',
    '../src/changeLinear.ts',
  ),
  edit(
    'a product of two reads is linear',
    '      if (left !== undefined && left.terms.size === 0 && right !== undefined)',
    '      if (left !== undefined && right !== undefined)',
    '../src/changeLinear.ts',
  ),
  edit(
    'two forms are one whatever their coefficients',
    '      coefficient === b.terms[at]![1] && Path.format(read) === Path.format(b.terms[at]![0]),',
    '      Path.format(read) === Path.format(b.terms[at]![0]),',
    '../src/changeLinear.ts',
  ),
  edit(
    'a fold that gives back a row reads only which rows there are',
    '  if (!readsElement) for (const list of lists) out(givesRows ? list : membershipOf(list))',
    '  if (!readsElement) for (const list of lists) out(membershipOf(list))',
    '../src/footprintWalk.ts',
  ),
  edit(
    'a count reads the whole list',
    '      if (!Node.isForeign(op) && measuresList.has(op.id) && args.length === 1) {',
    '      if (false) {',
    '../src/footprintWalk.ts',
  ),
  edit(
    'a write of a whole row misses how many rows there are',
    "  if (typeof field !== 'string' || field === EVERY) return false",
    '  if (field === EVERY) return false',
    '../src/footprint.ts',
  ),
  edit(
    'a larger left side may turn `a >= b` false',
    "export const gteOp = /* @__PURE__ */ orderOp('ord.gte', (a, b) => a >= b, above)",
    "export const gteOp = /* @__PURE__ */ orderOp('ord.gte', (a, b) => a >= b, below)",
    '../src/ops/ord.ts',
  ),
  edit(
    'the law check orders a boolean answer true below false',
    "            direction === 'up' ? Number(a) <= Number(b) : Number(a) >= Number(b),",
    "            direction === 'up' ? Number(a) >= Number(b) : Number(a) <= Number(b),",
    '../src/propertyChecks.ts',
  ),
  // A keeper asks a row term again only of the rows a change names.
  edit(
    'a fold whose row terms read what the step writes outside the row is updated by rows',
    '    if (Option.exists(source, ({ rowTerms }) => rowTerms.some(term => !unwritten(term))))',
    '    if (false)',
  ),
  edit(
    "a `keep`'s test is not one of the fold's row terms",
    '      return unwind(list.over.list, [...rowTerms, ...Option.toArray(list.where)])',
    '      return unwind(list.over.list, rowTerms)',
    '../src/changeRules.ts',
  ),
  edit(
    "the fold's own test and value are not its row terms",
    '  const own = [...Option.toArray(node.where), ...Option.toArray(node.value)]',
    '  const own: ReadonlyArray<Node.Node> = []',
    '../src/changeRules.ts',
  ),
  // A least or greatest kept from an expression is given as evaluating gives it.
  edit(
    'a kept least or greatest is always an Option',
    '  spec.nullable === true ? value : Option.fromNullOr(value)',
    '  Option.fromNullOr(value)',
    '../src/keptFolds.ts',
  ),
]
