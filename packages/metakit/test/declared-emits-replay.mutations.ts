const tests = ['packages/metakit/test/declared-emits-replay.test.ts']
const skips = (reader: string, file: string, find: string) => ({
  name: reader + ' ignores emitted records on replay',
  edits: [{ file, find, replace: 'if (false) {' }],
  tests,
})

export default [
  skips('history', '../src/historyVerify.ts', 'if (Option.isSome(expected)) {'),
  skips('journal', '../src/journalVerify.ts', "if (fidelity === 'full') {"),
  {
    name: 'replay treats every change of emitted value as an old spelling',
    edits: [
      {
        file: '../src/historyWitness.ts',
        find: 'if (filled === held) return unlike(found.value)',
        replace:
          "if (filled === held) return Option.some({ _tag: 'SpelledOtherwise', arm: place.arm, detail: spelledOtherwise(place) })",
      },
    ],
    tests,
  },
]
