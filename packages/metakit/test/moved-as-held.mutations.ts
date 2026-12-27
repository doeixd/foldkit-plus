const reading = '../src/placeReading.ts'
const choice = '../src/storeChoice.ts'
const placed = '../src/loweredPlaced.ts'
const moved = [
  'packages/metakit/test/page-union-choice.test.ts',
  'packages/metakit/test/place-answers.test.ts',
  'packages/metakit/test/carried-as-held.test.ts',
]

export default [
  {
    name: 'a value moved between places that hold it alike is read and held again',
    edits: [
      {
        file: reading,
        find: 'movesAsHeld(mine, place) ?',
        replace: 'false ?',
      },
    ],
    tests: moved,
  },
  {
    name: 'a moved value keeps the text no term reads',
    edits: [
      {
        file: reading,
        find: 'const held = withTextRead(stored, this.#shape, readNumber, this.#guide)',
        replace: 'const held = stored',
      },
    ],
    tests: moved,
  },
  {
    name: 'a page reads and holds again a value moved between places that hold it alike',
    edits: [
      {
        file: placed,
        find: "if (asItIs === undefined || typeof value !== 'object' || value === null) return undefined",
        replace: 'if (value !== undefined) return undefined',
      },
    ],
    tests: moved,
  },
  {
    name: 'what is inside a value no Schema describes is refused as if a Schema left it out',
    edits: [
      {
        file: '../src/logicalGuide.ts',
        find: "from.at === 'undecided' || entryOf(from)?.whole === true",
        replace: "from.at === 'undecided'",
      },
    ],
    tests: ['packages/metakit/test/one-reading.test.ts'],
  },
  {
    name: 'a page stops at the first alternative that cannot store a value',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'if (isRefusal(error)) return error\n    throw error',
        replace: 'throw error',
      },
    ],
    tests: moved,
  },
  {
    name: 'of two alternatives that each leave something else out the first stores the value',
    edits: [
      {
        file: choice,
        find: 'if (near.length === 0 && some(readAs, read => !same(read, readAs[0]))) return refuseApart()',
        replace: '',
      },
    ],
    tests: moved,
  },
  {
    name: 'a value no term reads is refused by the member that takes it',
    edits: [
      {
        file: choice,
        find: 'return some(alternatives, ({ admits }) => admits(value)) ? value : meant',
        replace: 'return meant',
      },
    ],
    tests: moved,
  },
  {
    name: 'a held record that leaves a field out is stored by another alternative',
    edits: [
      {
        file: choice,
        find: 'hasOwn(meant, key) ? isReadOf(read[key], meant[key], same) : read[key] === null',
        replace: 'hasOwn(meant, key) && isReadOf(read[key], meant[key], same)',
      },
    ],
    tests: moved,
  },
  {
    name: 'a choice is remembered for a value its owner can change',
    edits: [
      {
        file: '../src/stateCopyMarks.ts',
        find: 'if (!made.has(value)) return ask()\n    const before = known.get(value)',
        replace: 'const before = known.get(value)',
      },
    ],
    tests: ['packages/metakit/test/carried-as-held.test.ts'],
  },
  {
    name: 'a row an edit puts in a list is stored as it was read',
    edits: [{ file: '../src/ops/eval.ts', find: ': edit && putsRow(op)', replace: ': false' }],
    tests: ['packages/metakit/test/writes-take-given.test.ts'],
  },
  {
    name: 'a declared read is named by which Schema it is, not by what it reads',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: 'askPlaceReaders().readTextOf(ast)',
        replace: '`#${identityOf(ast)}`',
      },
    ],
    tests: ['packages/metakit/test/one-reading.test.ts'],
  },
  {
    name: 'a declared read is not named by its Schema',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: '&& Option.isSome(ast) ? readOf(ast.value)',
        replace: '&& Option.isSome(ast) ? String()',
      },
    ],
    tests: ['packages/metakit/test/one-reading.test.ts'],
  },
]
