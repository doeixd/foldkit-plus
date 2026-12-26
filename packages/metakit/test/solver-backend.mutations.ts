const refute = '../src/prove/refute.ts'
const mutation = (name: string, find: string, replace: string, file = '../src/prove/solve.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/solver-backend.test.ts'],
})

const copies = ['packages/metakit/test/prove-copies.test.ts']

export default [
  {
    name: 'another copy’s backend is trusted as tier z3 by the name it gives itself',
    edits: [
      {
        file: refute,
        find: "backend === z3Backend ? 'z3' : 'solver'",
        replace: "backend.name === 'z3' ? 'z3' : 'solver'",
      },
    ],
    tests: copies,
  },
  {
    name: 'Z3 is loaded and initialized again for every solve',
    edits: [
      {
        file: '../src/prove/z3Instance.ts',
        find: 'if (Option.isSome(loadedZ3.current)) return loadedZ3.current.value',
        replace: '',
      },
    ],
    tests: copies,
  },
  mutation(
    'the prover ignores the injected solver backend',
    'const backend = yield* Solver\n    const { wholeSlots, assumedNodes } = partitionFacts(options?.facts)\n    const startedAt',
    'const backend = z3Backend\n    const { wholeSlots, assumedNodes } = partitionFacts(options?.facts)\n    const startedAt',
    refute,
  ),
  mutation(
    'a solver assignment skips validation and replay',
    'valid(slices, env) &&\n            given.every(rule => holdsOf(rule, env)) &&\n            reproduces(env) &&\n            assumedNodes.every(rule => holdsOf(rule, env))',
    'true',
    refute,
  ),
  {
    name: 'a cold Z3 worker receives only one interrupt',
    edits: [
      {
        file: '../src/prove/z3Instance.ts',
        find: 'retry = setInterval(interrupt, INTERRUPT_EVERY_MS)',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/z3-interrupt.test.ts'],
  },
  {
    name: 'nullish transition inputs become empty objects during replay',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "const input = at(env, ['input']) as Input",
        replace: "const input = (at(env, ['input']) ?? {}) as Input",
      },
    ],
    tests: ['packages/metakit/test/prove-review.test.ts'],
  },
  {
    name: 'the solver can invent a non-null value for a null-only input',
    edits: [
      {
        file: '../src/prove/lowerContext.ts',
        find: 'const made = shape.absences.get(name)?.always === true ? z3.Bool.val(true) : z3.Bool.const(name)',
        replace: 'const made = z3.Bool.const(name)',
      },
    ],
    tests: ['packages/metakit/test/prove-review.test.ts'],
  },
]
