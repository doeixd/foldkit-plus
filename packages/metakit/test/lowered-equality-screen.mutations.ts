/**
 * Mutation spec for the lowered equality screen (#819).
 * `pnpm mutate packages/metakit/test/lowered-equality-screen.mutations.ts`.
 */
const tests = ['packages/metakit/test/lowered-equality-screen.test.ts']

export default [
  {
    name: 'the record screen treats field names as values',
    edits: [
      {
        file: '../src/valueEquality.ts',
        find: 'const issue = screen(record[key])',
        replace: "const issue = (typeof key === 'string' && screen(key)) || screen(record[key])",
      },
    ],
    tests,
  },
  {
    name: 'a Match loses the symbols its subject declares',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'const value = comparingFields(shape, () => openedWhole(read(reads)))',
        replace: 'const value = openedWhole(read(reads))',
      },
    ],
    tests,
  },
  {
    name: 'a prepared Match leaves its subject unscreened for declared symbols',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'const target = matchSubject(walk => onFn(env, walk), reads)',
        replace: 'const target = onFn(env, reads)',
      },
    ],
    tests,
  },
  {
    name: 'a lowered Match skips the record screen',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: 'return screenRecord(value, part => nulRefusal(at, part, seen))',
        replace: 'return undefined',
      },
    ],
    tests,
  },
  {
    name: 'the NUL walk must descend into an Effect Option',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: '        return nulRefusal(at, option.held, seen)',
        replace: '        return undefined',
      },
    ],
    tests,
  },
  {
    name: 'the equality refusal must refuse an Effect Option no Schema declares',
    edits: [
      {
        file: '../src/loweredScreen.ts',
        find: "      : new Refusal('unsupported', at, UNDECLARED_OPTION)",
        replace: '      : undefined',
      },
    ],
    tests,
  },
]
