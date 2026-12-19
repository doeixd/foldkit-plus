/**
 * Mutation spec for `Journal.verify` checkpoint alignment after redacted/tainted skips:
 * `pnpm mutate packages/metakit/test/journal-verify-redacted-checkpoint.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-verify-redacted-checkpoint.test.ts']

export default [
  {
    name: 'skip folding partial segment state after redacted/tainted entries',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `          if (skipped.redacted > 0 || skipped.tainted > 0) {`,
        replace: `          if (false && (skipped.redacted > 0 || skipped.tainted > 0)) {`,
      },
    ],
    tests,
  },
  {
    name: 'only fold on skipped.redacted and miss skipped.tainted',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `          if (skipped.redacted > 0 || skipped.tainted > 0) {`,
        replace: `          if (skipped.redacted > 0) {`,
      },
    ],
    tests,
  },
  {
    name: 'skip normalizeRedactedMarkers in foldRecordedState',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `          state = normalizeRedactedMarkers(
            applyObserved(state, writes, { plan: obsPlan }),
            stateAst,
          )`,
        replace: `          state = applyObserved(state, writes, { plan: obsPlan })`,
      },
    ],
    tests,
  },
  {
    name: 'skip WholeCheck validation in foldRecordedState',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `        if (Result.isFailure(wholeCheck(state))) return Option.none()`,
        replace: `        if (false && Result.isFailure(wholeCheck(state))) return Option.none()`,
      },
    ],
    tests,
  },
  {
    name: 'skip isValidWritePlace check in foldRecordedState',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `        if (!writes.every(w => isValidWritePlace(stateAst, w))) return Option.none()`,
        replace: `        if (false && !writes.every(w => isValidWritePlace(stateAst, w))) return Option.none()`,
      },
    ],
    tests,
  },
  {
    name: 'skip CheckpointStateMismatch check after redacted step',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `              if (prevWire !== startWire || !sameInMemoryRedacted(normPrev, normStart)) {`,
        replace: `              if (false && (prevWire !== startWire || !sameInMemoryRedacted(normPrev, normStart))) {`,
      },
    ],
    tests,
  },
]
