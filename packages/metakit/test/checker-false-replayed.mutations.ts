/** #786: public checker refutations require an admitted replay. */
const tests = ['packages/metakit/test/checker-false-replayed.test.ts']
const file = '../src/abstract/replay.ts'

export default [
  {
    name: 'publish universal False without replay',
    edits: [
      {
        file,
        find: '    if (replay()) return verdict',
        replace: '    return verdict',
      },
    ],
    tests,
  },
  {
    name: 'accept a guard refusal as a preservation counterexample',
    edits: [
      {
        file,
        find: '    stepWith(\n      (node, env) => evalNode(node, env, state.foreign),\n      checked,',
        replace:
          '    const result = stepWith(\n      (node, env) => evalNode(node, env, state.foreign),\n      checked,',
      },
      {
        file,
        find: '    return invalidOutput',
        replace:
          "    return invalidOutput || (Result.isFailure(result) && Why.$is('Guard')(result.failure.why))",
      },
    ],
    tests,
  },
  {
    name: 'replay an invariant without checking the candidate against the Schema',
    edits: [
      {
        file,
        find: 'value => admitted(value) && evalNode(goal, value, state.foreign) === false',
        replace: 'value => evalNode(goal, value, state.foreign) === false',
      },
    ],
    tests,
  },
  {
    name: 'accept a refused step as a goal counterexample',
    edits: [
      {
        file,
        find: '      Result.isSuccess(result) &&\n      evalNode(goal,',
        replace: '      Result.isFailure(result) ||\n      evalNode(goal,',
      },
    ],
    tests,
  },
  {
    name: 'replay a goal without its assumptions',
    edits: [
      {
        file,
        find: '    if (!assume.every(node => evalNode(node, env, state.foreign) === true)) return false',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'replay a goal with the pre-state as next',
    edits: [
      {
        file,
        find: 'next: result.success.state',
        replace: 'next: env.state',
      },
    ],
    tests,
  },
  {
    name: 'give up without searching a small integer interval',
    edits: [
      {
        file,
        find: '    for (let offset = 1; offset < hi - lo; offset++) points.push(lo + offset)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'omit Some candidates',
    edits: [
      {
        file,
        find: 'choices.push(Option.none(), ...values.slice(0, limit - 1).map(Option.some))',
        replace: 'choices.push(Option.none())',
      },
    ],
    tests,
  },
  {
    name: 'omit None candidates',
    edits: [
      {
        file,
        find: 'choices.push(Option.none(), ...values.slice(0, limit - 1).map(Option.some))',
        replace: 'choices.push(...values.slice(0, limit - 1).map(Option.some))',
      },
    ],
    tests,
  },
]
