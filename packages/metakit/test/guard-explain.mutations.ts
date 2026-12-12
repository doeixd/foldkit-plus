/**
 * A guard explained: the parts of a term that decide its verdict, through
 * its connectives, its choices and a pinned row of a keyed list.
 * `pnpm mutate packages/metakit/test/guard-explain.mutations.ts`.
 */
const tests = ['packages/metakit/test/guard-explain.test.ts']
const explain = '../src/guardExplain.ts'
const readings = '../src/guardExplainReadings.ts'
const edit = (name: string, find: string, replace: string, file = explain) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'an open connective names every part, not the open ones',
    'if (Option.isNone(result)) return indices.filter(index => Option.isNone(values[index]!))',
    'if (Option.isNone(result)) return indices',
  ),
  edit(
    'a refused connective names every part, not the refused ones',
    'if (Node.isRefusal(held)) return where(Node.isRefusal)',
    'if (Node.isRefusal(held)) return indices',
  ),
  edit(
    'a decided connective names every part, not the deciding ones',
    'if (held === decisive || held === null) return where(each => each === held)',
    'if (held === decisive || held === null) return indices',
  ),
  edit(
    'a connective no part decides names none of its parts',
    'if (held === !decisive) return indices',
    'if (held === !decisive) return []',
  ),
  edit(
    'a negation is a part whole',
    "if (op.id === 'bool.not' && args.length === 1) return each(args, dependsOnNonInput, !failure)",
    "if (op.id === 'bool.not' && args.length === 1) return whole()",
  ),
  edit(
    'a choice names the literal arm it takes',
    "Node.$is('Lit')(taken)\n      ? each([chooser], dependsOnNonInput || hasNonInputRead(chooser, scope))\n      : each([taken], dependsOnNonInput || hasNonInputRead(chooser, scope))",
    'each([taken], dependsOnNonInput || hasNonInputRead(chooser, scope))',
  ),
  edit(
    'a false condition takes the arm it does not choose',
    'if (Option.contains(cond, false)) return arm(branch.otherwise, branch.cond)',
    'if (Option.contains(cond, false)) return arm(branch.then, branch.cond)',
  ),
  edit(
    'a pinned any is a part whole',
    "if (rows.fold.id !== 'any' || Option.isNone(rows.where)",
    'if (true || Option.isNone(rows.where)',
    readings,
  ),
  edit(
    "a pinned row is read whatever the fold's answer",
    'sameOutcome(settle(test, rowEnv), value)',
    'true',
  ),
  edit(
    'a bound read names no place',
    'Option.fromUndefinedOr(scope.get(path.bound))',
    'Option.fromUndefinedOr<Place>(undefined)',
    readings,
  ),
  edit(
    "a row's place names another key",
    'Dynamic.Key({ field: pin.field, value: Node.Lit({ value: publicKey }) })',
    'Dynamic.Key({ field: pin.field, value: Node.Lit({ value: null }) })',
    readings,
  ),
  edit(
    'a read gives no value',
    'value: Option.flatMap(roots, schemas =>\n          scrubOption(settle(path, env), pathAst(path, schemas, place)),\n        ),',
    'value: Option.none(),',
    readings,
  ),
]
