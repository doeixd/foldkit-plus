/**
 * A live stream's key holds the request's input on its own, and tells lists
 * apart: `pnpm mutate packages/remote/test/liveKeyDepth.mutations.ts`.
 */
const tests = ['packages/remote/test/liveKeyDepth.test.ts']
const line = '({ input, ...rest }) => `${stableStringify(rest)}\\u0000${stableStringify(input)}`'

export default [
  {
    name: 'the stream key wraps the request around the input again',
    edits: [
      {
        file: '../src/liveState.ts',
        find: line,
        replace: 'query => stableStringify(query)',
      },
    ],
    tests,
  },
  {
    name: 'the stream key leaves the input out',
    edits: [
      {
        file: '../src/liveState.ts',
        find: line,
        replace: '({ input, ...rest }) => stableStringify(rest)',
      },
    ],
    tests,
  },
]
