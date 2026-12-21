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
  edit(
    '#922 Prove: hoist all per-write preconditions globally into earlyStages given',
    '../src/prove/transition.ts',
    'ask(stage.pre, stage.goals, spentMs + (Date.now() - startedAt))',
    'ask(reachAll, stage.goals, spentMs + (Date.now() - startedAt))',
  ),
  edit(
    '#922 Prove: skip earlyStages so write 0 Hold is checked only after later write preconditions',
    '../src/prove/transition.ts',
    '  if (earlyStages.length === 0) {',
    '  if (earlyStages.length >= 0) {',
  ),
  edit(
    '#922 Prove: nonNullGoal ignores mayBeNull and emits not(isNull(value)) on non-null overflowable terms (#111)',
    '../src/prove/transition.ts',
    'const nonNullGoal = (value: Node.Node, shape: Shape): ReadonlyArray<Node.Node> =>\n  writtenFits(nullRefusedProbe, value, shape)',
    'const nonNullGoal = (value: Node.Node, _shape: Shape): ReadonlyArray<Node.Node> => [\n  call(notOp, call(isNullOp, value)),\n]',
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
