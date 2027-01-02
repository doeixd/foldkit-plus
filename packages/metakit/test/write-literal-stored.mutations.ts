/** `pnpm mutate packages/metakit/test/write-literal-stored.mutations.ts` (#915 follow-up) */
const tests = ['packages/metakit/test/write-literal-stored.test.ts']

/** `file` asks `takesExactly` (the literal as written) where it asked `storesExactly`. */
const asWritten = (file: string, importLine: string, find: string) => ({
  file,
  edits: [
    {
      file,
      find: importLine,
      replace: importLine.replace('storesExactly', 'storesExactly, takesExactly'),
    },
    { file, find, replace: find.replace('storesExactly', 'takesExactly') },
  ],
})

export default [
  {
    name: 'a reader asks the literal as written, not as the writer stores it',
    edits: [
      {
        file: '../src/storesExactly.ts',
        find: 'writeHolds.hold(written, NothingStood)',
        replace: 'written',
      },
    ],
    tests,
  },
  {
    name: 'the step check asks a value written whole as written',
    edits: asWritten(
      '../src/abstract/stepCheck.ts',
      "import { storesExactly } from '../storesExactly.js'",
      "return storesExactly(held, each) ? proved('concrete') : refuted()",
    ).edits,
    tests,
  },
  {
    name: "the checker asks a field's literal as written",
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: "      if (storesExactly(info.ast, literal)) return proved('concrete')",
        replace: "      if (takesExactly(info.ast, literal)) return proved('concrete')",
      },
    ],
    tests,
  },
  {
    name: "the prover asks a field's literal as written",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: 'if (info.held === undefined) return [lit(storesExactly(info.ast, field.value))]',
        replace: 'if (info.held === undefined) return [lit(takesExactly(info.ast, field.value))]',
      },
    ],
    tests,
  },
  {
    name: 'the prover asks a value written whole as written',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: 'const takesWhole = isStored ? storesExactly : takesExactly',
        replace: 'const takesWhole = takesExactly',
      },
    ],
    tests,
  },
  {
    name: "the prover asks a patch's field as written",
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: ': storesExactly(declared, written))]',
        replace: ': takesExactly(declared, written))]',
      },
    ],
    tests,
  },
]
