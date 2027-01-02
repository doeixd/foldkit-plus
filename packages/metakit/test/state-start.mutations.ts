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
        nodeOf(transition.when),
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
        find: "    return checkOwners(owed, undefined, next, 'State', (_, at) => Why.State({ at }), copies)",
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
        find: "    if (stage === 'State') return { ok: false, why: { _tag: 'State', at } }\n",
        replace: "    if (stage === 'State') return { ok: true, state: copy }\n",
      },
    ],
    tests,
  },
  {
    name: 'a Machine.each child is stepped from a row outside its Schema',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: '  const started = admission.written.copy(row)\n  if (Result.isSuccess(started)) return { ok: true, row: started.success }',
        replace:
          '  const started = admission.written.copy(row)\n  if (admission !== undefined) return { ok: true, row }',
      },
    ],
    tests,
  },
  {
    name: 'a compiled Machine.each child is stepped from a row outside its Schema',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: '  if (!started.ok) throw rowRefusal(started.why, base, list, keyField, row)\n  return started.state',
        replace: '  return started.ok ? started.state : row',
      },
    ],
    tests,
  },
]
