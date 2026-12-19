/**
 * Holes in `Prove.invariant` the generated goals must find:
 * `pnpm mutate packages/metakit/test/prove-invariant-conformance.mutations.ts`
 */
const tests = ['packages/metakit/test/prove-invariant-conformance.test.ts']

const edit = (name: string, module: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + module + '.ts', find, replace }],
  tests,
})

export default [
  edit(
    'the solver searches for a state where the goal holds, not one where it fails',
    'prove/solve',
    'solver.add(z3.Or(...goals.map(goal => z3.Not(holds(goal)))))',
    'solver.add(z3.Or(...goals.map(goal => holds(goal))))',
  ),
  edit(
    'a goal that is null holds for the solver',
    'prove/lowerContext',
    'const holds = (term: Term): ZBool => z3.And(decided(term), bool(term))',
    'const holds = (term: Term): ZBool => z3.And(z3.Not(term.refused), bool(term))',
  ),
  edit(
    'an Option key is never none for the solver',
    'prove/shape',
    'const mayBeAbsent = admitsNull || optional || admitsUndefined || isOption',
    'const mayBeAbsent = admitsNull || optional || admitsUndefined',
  ),
  edit(
    'a conditional is null only where its then branch is',
    'prove/lowerTerms',
    'isNull: z3.If(cond, a.isNull, b.isNull),',
    'isNull: z3.If(cond, a.isNull, a.isNull),',
  ),
  edit(
    'a list the Schema holds is always empty',
    'prove/lowerOpsSets',
    ": measure('arrCount', node!).eq(0),",
    ": measure('arrCount', node!).ge(0),",
  ),
  edit(
    'a witness names null for each field it read',
    'prove/witness',
    'flat[name] = read(info.segments)',
    'flat[name] = null',
  ),
  edit(
    "row 78's boundedFold: every position of a bounded list is held, whatever its count",
    'prove/lowerLists',
    'held: count.gt(index),',
    'held: z3.Bool.val(true),',
  ),
  edit(
    "row 78's boundedFold: a test that is null does not fail every",
    'prove/lowerLists',
    'onSome: t => z3.And(held, z3.Not(t.refused), z3.Not(holds(t))),',
    'onSome: t => z3.And(held, z3.Not(t.refused), z3.Not(t.isNull), z3.Not(ctx.bool(t))),',
  ),
  edit(
    'a conjunction is True for Tier 3 where its left side is',
    'abstract/support',
    '    False: no => no,\n    True: () => right,',
    '    False: no => no,\n    True: yes => yes,',
  ),
  {
    name: 'boundary: the sweep skips the plain Option forms, which the zero count names',
    edits: [
      {
        file: 'support/proverBoundaryCases.ts',
        find: '    optionExtraKey,\n    plainOption,\n',
        replace: '    optionExtraKey,\n',
      },
    ],
    tests,
  },
]
