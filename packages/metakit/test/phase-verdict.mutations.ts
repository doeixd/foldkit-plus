/**
 * A `from` transition's phase decides before its conditions: the judge, the
 * step and `Machine.affordances` answer from the phase alone.
 * `pnpm mutate packages/metakit/test/phase-verdict.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/phase-verdict.test.ts',
  'packages/metakit/test/machine-phases.test.ts',
]
const phases = '../src/machinePhases.ts'

export default [
  {
    name: 'the conditions are asked beside the phase, not under it',
    edits: [
      {
        file: phases,
        find: 'Node.If({ cond: fromGuard, then: asked, otherwise: Node.Lit({ value: false }) })',
        replace: 'negate(Node.Call({ op: orOp, args: [negate(fromGuard), negate(asked)] }))',
      },
    ],
    tests,
  },
  {
    name: 'outside its phases the guard holds',
    edits: [
      {
        file: phases,
        find: 'otherwise: Node.Lit({ value: false }) })',
        replace: 'otherwise: Node.Lit({ value: true }) })',
      },
    ],
    tests,
  },
]
