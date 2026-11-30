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
    'solver.add(z3.Or(...problem.goals.map(goal => z3.Not(holds(lower(goal))))))',
    'solver.add(z3.Or(...problem.goals.map(goal => holds(lower(goal)))))',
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
    "if (info.sort !== 'struct') flat[name] = value.value",
    "if (info.sort !== 'struct') flat[name] = null",
  ),
  edit(
    'a conjunction is True for Tier 3 where its left side is',
    'abstract/support',
    '    False: no => no,\n    True: () => right,',
    '    False: no => no,\n    True: yes => yes,',
  ),
]
