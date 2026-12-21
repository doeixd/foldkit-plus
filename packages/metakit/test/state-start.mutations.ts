/**
 * Mutations proving row 291 can fail: the `State` stage's check skipped, a
 * start's refusal named as the transition's `Invalid`, and the lowered
 * `State` check removed.
 *
 * Run: `pnpm mutate packages/metakit/test/state-start.mutations.ts`
 */
const tests = [
  'packages/metakit/test/state-start.test.ts',
  'packages/metakit/test/machine-owner.test.ts',
]

export default [
  {
    name: 'can answers nothing of a guard it reads',
    edits: [
      {
        file: '../src/can.ts',
        find: `    ? judgeNode(
        transition.when.node,
        partial,
        checked.foreign,
        checked.rewritePolicy,
        undefined,
        walk,
      )`,
        replace: "    ? Verdict.Unknown('x', Option.none())",
      },
    ],
    tests,
  },
  {
    name: 'the State stage checks nothing of a start the caller built',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: "    return checkOwners(owed, undefined, next, 'State', (_, at) => Why.State({ at }))",
        replace: '    return Result.succeed(next)',
      },
    ],
    tests,
  },
  {
    name: "a refused start is named as the transition's Invalid",
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: '(_, at) => Why.State({ at })',
        replace: '(place, at) => Why.Invalid({ origin: Origin.Selection({ place }), at })',
      },
    ],
    tests,
  },
  {
    name: 'the lowered State stage checks nothing',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: "      if (stage === 'State') return { ok: false, why: { _tag: 'State', at } }\n",
        replace: "      if (stage === 'State') return { ok: true, state }\n",
      },
    ],
    tests,
  },
  {
    name: 'a Machine.each child is stepped from a row outside its Schema',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: '  const started = rowWritten.copy(row)\n  if (Result.isSuccess(started)) return { ok: true, row: started.success }',
        replace: '  return { ok: true, row }',
      },
    ],
    tests,
  },
  {
    name: 'a compiled Machine.each child is stepped from a row outside its Schema',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: '  const checked = started.ok ? written(owners, undefined, row, [], row, copying(), guide) : started',
        replace: '  const checked = written(owners, undefined, row, [], row, copying(), guide)',
      },
    ],
    tests,
  },
]
