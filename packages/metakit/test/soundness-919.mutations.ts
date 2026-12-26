/**
 * Issue #919 (P9 / H5, rule 42): mutations proving that structural copy stops
 * at the `State` stage (both root/carried copy stops and unbound-spine stops,
 * in reference `writtenStage.ts` and lowered `loweredWritten.ts`) cannot regress
 * to reporting `Why.Invalid({ origin: Selection })`.
 *
 * Run: `pnpm mutate packages/metakit/test/soundness-919.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-919.test.ts']

export default [
  {
    name: 'writtenStage.ts spine stop reports Invalid(Selection) instead of State',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: 'new Refused({ why: Why.State({ at: walked.at }) })',
        replace:
          'new Refused({ why: Why.Invalid({ origin: Origin.Selection({ place: storedPlace(next, owner.at) }), at: walked.at }) })',
      },
    ],
    tests,
  },
  {
    name: 'writtenStage.ts copy stop reports Invalid(Selection) instead of State',
    edits: [
      {
        file: '../src/writtenStage.ts',
        find: '                ? Why.State({ at })',
        replace:
          '                ? Why.Invalid({ origin: Origin.Selection({ place: storedPlace(next, owner.at) }), at })',
      },
    ],
    tests,
  },
  {
    name: 'loweredWritten.ts copied spine stop reports Invalid(Selection) instead of State',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: "                ? { _tag: 'State', at: spine.at }",
        replace:
          "                ? { _tag: 'Invalid', origin: { _tag: 'Selection', place: storedPlace(next, owned) }, at: spine.at }",
      },
    ],
    tests,
  },
  {
    name: 'loweredWritten.ts copied copy stop reports Invalid(Selection) instead of State',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: "          ? { _tag: 'State', at }",
        replace: "          ? { _tag: 'Invalid', origin: { _tag: 'Selection', place }, at }",
      },
    ],
    tests,
  },
]
