/**
 * Step 9's security requirements, each broken in turn:
 * `pnpm mutate packages/guard/test/step9.mutations.ts`.
 */
const condition = '../src/condition.ts'
const refused = '../src/surelyRefused.ts'
const may = '../src/may.ts'
const tests = [
  'packages/guard/test/step9.test.ts',
  'packages/guard/test/step9Differential.test.ts',
  'packages/guard/test/unaskableRule.test.ts',
  'packages/guard/test/internalFailure.test.ts',
  'packages/guard/test/surelyRefused.test.ts',
]

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: [...tests, 'packages/guard/test/mayPrediction.test.ts'],
})

export default [
  edit(
    'a rule given a principal’s unportable field is asked',
    condition,
    '      if (Option.isNone(problem)) return rule',
    '      if (Option.isNone(problem) || problem.value) return rule',
  ),
  edit(
    'a rule that cannot be asked is left out as if it held',
    condition,
    '      problems.push(problem.value)\n      return never',
    '      problems.push(problem.value)\n      return always',
  ),
  edit(
    'a rule the principal alone makes refuse is handed to the statement',
    condition,
    'Option.orElse(inputProblem(each, input), () => refusedAlone(each, input, operators)),',
    'inputProblem(each, input),',
  ),
  edit(
    'a refusal beside a part of the row is taken for that part alone',
    refused,
    "if (Node.$is('Call')(each))",
    "if (false && Node.$is('Call')(each))",
  ),
  edit(
    'a refusal asked of each row of a list is taken for the rule’s',
    refused,
    "    if (Node.$is('Call')(each))\n",
    "    if (Node.$is('Rows')(each)) pending.push(...Option.toArray(each.where))\n    if (Node.$is('Call')(each))\n",
  ),
  edit('a refused fallback is taken for the whole’s', refused, "  ['null.coalesce', 1],\n", ''),
  edit(
    'an id holding a NUL is read by a rule over the viewer',
    condition,
    'readingOfGuard(guard).viewers.has(entity) && Expr.isUnportable(id),',
    'readingOfGuard(guard).viewers.has(entity) && false,',
  ),
  edit(
    'a principal’s infinite number is ordered',
    '../../entity/src/expr/dependencies.ts',
    '? !Number.isFinite(value)',
    '? Number.isNaN(value)',
  ),
  edit(
    'a refused or null rule holds',
    condition,
    'Known: ({ value }) => (value === true ? always : never),',
    'Known: ({ value }) => (value !== false ? always : never),',
  ),
  edit(
    'a rule one row cannot judge holds',
    condition,
    '      Row: each => heldBy(settleStored(each, row, input, operators), never),',
    '      Row: each => heldBy(settleStored(each, row, input, operators), always),',
  ),
  edit(
    'a rule that does not hold refuses the rules beside it',
    condition,
    'or(conditions.map(each => judgedBy(each, rule))),',
    '{\n      const parts = conditions.map(each => judgedBy(each, rule))\n      return parts.includes(never) ? never : or(parts)\n    },',
  ),
  edit(
    'a rule joined to one that does not hold is kept',
    condition,
    'and(conditions.map(each => judgedBy(each, rule))),',
    'or(conditions.map(each => judgedBy(each, rule))),',
  ),
  edit(
    'the page is not told why a rule was refused',
    condition,
    'if (Node.isRefusal(value)) refusal = Option.orElseSome(refusal, () => value)',
    '',
  ),
  edit(
    'the page takes a rule it cannot judge to fail',
    condition,
    '        return heldBy(settled, each)\n',
    '        return heldBy(settled, never)\n',
  ),
  edit(
    'the page judges a rule over who asks without them',
    condition,
    '        if (readsPrincipal(each.guard)) return each\n',
    '',
  ),
  edit(
    'the page foresees what it decided of a partly decided answer',
    may,
    'return [...decided.values()].every(Option.isSome)',
    'return true',
  ),
  edit(
    'a malformed link throws',
    condition,
    "    return Settled.Known({ value: Node.illTyped(each.guard.name, 'a ref key', values) })",
    '    throw new Error(`${each.guard.name} holds no ref key`)',
  ),
  edit(
    'Policy.decide lets a visitor pass a rule over the principal',
    '../src/policyMembers.ts',
    '!(Option.isNone(principal) && readsPrincipal(rowGuard)) &&',
    '',
  ),
]
