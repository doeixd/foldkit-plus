/** Each thing that keeps a stored state apart from a term, taken away in turn. */
const tests = ['packages/metakit/test/stored-state.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a function that gives a term is answered a stored state',
    'ops/eval.ts',
    '(body, at) => evalRead(body, at, foreign, reads)),',
    "(body, at) => evalAs('state', body, at, foreign, reads)),",
  ),
  mutation(
    'the key of a node leaves out what it gives',
    'nodeKey.ts',
    '${identityOf(run)}:${gives}:${name}',
    '${identityOf(run)}:${name}',
  ),
  mutation(
    'a stored state is read as a term by whatever operator holds it',
    'ops/eval.ts',
    "      if (node.gives === 'state') return storedState(node)\n",
    '',
  ),
  mutation(
    'residualize runs a node that gives a stored state',
    'ops/residualize.ts',
    "opaque.gives === 'term' &&",
    '',
  ),
  mutation(
    'judge runs a node that gives a stored state',
    'ops/judge.ts',
    "opaque.gives === 'term' &&",
    '',
  ),
  mutation(
    'a step takes a write as a term',
    'transitionStep.ts',
    "valueOf(writes[at]!.value.node, 'state')",
    'valueOf(writes[at]!.value.node)',
  ),
  mutation(
    'a guard may give a stored state',
    'transitionStep.ts',
    'evaluate(when.node, env)',
    "evaluate(when.node, env, 'state')",
  ),
  mutation(
    'a patch takes the field it sets as a term',
    'ops/rows.ts',
    "envOf(index), 'state')",
    'envOf(index))',
  ),
  mutation(
    'a row of Machine.each takes the field it sets as a term',
    'machineEachFold.ts',
    "run(valueNode, rowEnv, 'state')",
    'run(valueNode, rowEnv)',
  ),
  mutation(
    'the print of a node leaves out what it gives',
    'exprShow.ts',
    "gives === 'state' ? 'stored state' : 'opaque'",
    "'opaque'",
  ),
  mutation(
    'a node put under a place gives a term',
    'nodePaths.ts',
    '        gives,\n        reads: Option.map(reads, list => list.map(s =>',
    "        gives: 'term',\n        reads: Option.map(reads, list => list.map(s =>",
  ),
  mutation(
    'Transition.opaque reads what its body left as a term',
    'transitionOpaque.ts',
    'readAt(target, next(step as Env))',
    'Path.get(Path.make(target, Option.some(config.state.ast)), next(step as Env))',
  ),
]
