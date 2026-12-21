/** `#922` (H3) & `#924` (M5): `pnpm mutate packages/metakit/test/soundness-922-924.mutations.ts` */
const tests = ['packages/metakit/test/soundness-922-924.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    '#922 Abstract: hoist perWriteParents globally into hypotheses before write 0',
    '../src/abstract/stepCheck.ts',
    '    transition.when.node,\n    ...extra,',
    '    transition.when.node,\n    ...perWriteParents.flat(),\n    ...extra,',
  ),
  edit(
    '#922 Abstract: !reachedAll overwrites earlier write Unknown with vacuous True',
    '../src/abstract/stepCheck.ts',
    "  if (!reachedAll) {\n    return done(Verdict.isTrue(overall) ? provedVacuously('zone') : unlessDropped(state, overall))\n  }",
    "  if (!reachedAll) {\n    return done(provedVacuously('zone'))\n  }",
  ),
  {
    name: '#922 Prove: hoist all per-write preconditions globally into refute given',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '  let goals: ReadonlyArray<Node.Node>\n  try {\n    const perWritePre = writes.map(writePreconditions)\n    const reachAll = perWritePre.flat()',
        replace:
          '  let goals: ReadonlyArray<Node.Node>\n  let globalPre: ReadonlyArray<Node.Node> = []\n  try {\n    const perWritePre = writes.map(writePreconditions)\n    const reachAll = perWritePre.flat()\n    globalPre = reachAll',
      },
      {
        file: '../src/prove/transition.ts',
        find: '      [tr.when.node, ...keysDistinct(), ...rowsMeetTheirRules(writes, shape)],',
        replace:
          '      [tr.when.node, ...globalPre, ...keysDistinct(), ...rowsMeetTheirRules(writes, shape)],',
      },
    ],
    tests,
  },
  edit(
    '#922 Prove: skip earlyHoldGoals so write 0 Hold is guarded by later write preconditions',
    '../src/prove/transition.ts',
    '    goals = [...earlyHoldGoals, ...underPremises(reachAll, writtenGoals)]',
    '    goals = [...underPremises(reachAll, writtenGoals)]',
  ),
  edit(
    '#924 Replay: re-evaluate disabled emit fields unconditionally',
    '../src/abstract/replay.ts',
    "      : Why.$is('Invalid')(result.failure.why) &&\n          Option.exists(transition.stateSchema, bound => bound === schema) &&\n          !valueRefused",
    "      : Why.$is('Invalid')(result.failure.why) &&\n          Option.exists(transition.stateSchema, bound => bound === schema) &&\n          !valueRefused &&\n          !transition.emits.some(\n            emit =>\n              Option.exists(emit.when, n => Node.isRefusal(evalNode(n, env, state.foreign))) ||\n              emit.fields.some(([, n]) => Node.isRefusal(evalNode(n, env, state.foreign))),\n          )",
  ),
  edit(
    '#924 Replay: drop !valueRefused check so child Invalid in enabled emit is blamed on outer transition',
    '../src/abstract/replay.ts',
    '          Option.exists(transition.stateSchema, bound => bound === schema) &&\n          !valueRefused',
    '          Option.exists(transition.stateSchema, bound => bound === schema)',
  ),
]
