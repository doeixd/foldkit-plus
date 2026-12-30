const tests = ['packages/metakit/test/equality-callers.test.ts']

export default [
  ...['const { sameAnswer: compare } = referee', "const compare = referee['sameAnswer']"].map(
    binding => ({
      name: 'a host takes another comparison from a namespace with ' + binding,
      edits: [
        {
          file: '../src/hostBatch.ts',
          find: "import { sameAnswer } from './ops/sameAnswer.js'",
          replace:
            "import { sameAnswer } from './ops/sameAnswer.js'\nimport * as referee from './ops/sameAnswer.js'\n" +
            binding,
        },
        {
          file: '../src/hostBatch.ts',
          find: 'sameStored(state, actual.state)',
          replace: 'compare(state, actual.state)',
        },
      ],
      tests,
    }),
  ),
  {
    name: 'a host compares raw states through an alias of the referee',
    edits: [
      {
        file: '../src/hostBatch.ts',
        find: "import { sameAnswer } from './ops/sameAnswer.js'",
        replace: "import { sameAnswer, sameAnswer as compare } from './ops/sameAnswer.js'",
      },
      {
        file: '../src/hostBatch.ts',
        find: 'sameStored(state, actual.state)',
        replace: 'compare(state, actual.state)',
      },
    ],
    tests,
  },
  {
    name: 'a choice compares the original stored input too',
    edits: [
      {
        file: '../src/placeChoice.ts',
        find: '!same(read, also)',
        replace: '!same(read, also) || !same(read, first.shown)',
      },
    ],
    tests,
  },
]
