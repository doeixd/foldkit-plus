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
    '(body, at) => openedWhole(evalRead(body, at, foreign, reads))),',
    "(body, at) => evalAs('state', body, at, foreign, reads)),",
  ),
  mutation(
    'the key of a node leaves out what it gives',
    'nodeKey.ts',
    '${identityOf(run)}:${gives.kind}:${name}',
    '${identityOf(run)}:${name}',
  ),
  mutation(
    'a stored state is read as a term by whatever operator holds it',
    'ops/eval.ts',
    "  if (node.gives.kind === 'state') return storedState(node)\n",
    "  if (node.gives.kind === 'state') return toLogicalValue(node.run(env, foreign, (body, at) => evalRead(body, at, foreign, reads)), 'opaque')\n",
  ),
  ...(['residualize', 'judge'] as const).map(reader => ({
    name: `${reader} runs a node that gives a stored state`,
    edits: [
      {
        file: `../src/ops/${reader}.ts`,
        find: "opaque.gives.kind === 'term' &&",
        replace: '',
      },
      {
        file: `../src/ops/${reader}.ts`,
        find: `runOpaque(opaque, env, foreign, ${reader === 'judge' ? 'walk' : 'reads'})`,
        replace: `runOpaque({ ...opaque, gives: Node.termResult }, env, foreign, ${reader === 'judge' ? 'walk' : 'reads'})`,
      },
    ],
    tests,
  })),
  mutation(
    'a step takes a write as a term',
    'transitionStep.ts',
    'valueOf(write.value.node, writeTakes(write))',
    'valueOf(write.value.node)',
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
    'runRowField(rows, field, node, elements[index], envOf(index), run)',
    'run(node, envOf(index))',
  ),
  mutation(
    'a row of Machine.each takes the field it sets as a term',
    'machineEachFold.ts',
    'runRowField(rows, field, valueNode, element, rowEnv, run)',
    'run(valueNode, rowEnv)',
  ),
  mutation(
    'the print of a node leaves out what it gives',
    'exprShow.ts',
    "gives.kind === 'state' ? 'stored state' : 'opaque'",
    "'opaque'",
  ),
  {
    name: 'a node put under a place gives a term',
    edits: [
      {
        file: '../src/nodePaths.ts',
        find: "import { Option } from 'effect'",
        replace: "import { Option } from 'effect'\nimport { termResult } from './node.js'",
      },
      {
        file: '../src/nodePaths.ts',
        find: '        gives,\n        reads: Option.map(reads, list => list.map(s =>',
        replace:
          '        gives: termResult,\n        reads: Option.map(reads, list => list.map(s =>',
      },
    ],
    tests,
  },
  mutation(
    'Transition.opaque reads what its body left as a term',
    'transitionOpaque.ts',
    'readAt(target, next(step as Env))',
    'Path.get(Path.make(target, Option.some(config.state.ast)), next(step as Env))',
  ),
]
