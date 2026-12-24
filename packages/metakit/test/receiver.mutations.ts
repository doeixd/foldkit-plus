const tests = ['packages/metakit/test/receiver.test.ts']
export default [
  {
    name: 'a receiver leaves its input in term form',
    edits: [
      {
        file: '../src/receiver.ts',
        find: 'const stored = plan.value(input)',
        replace: 'const stored = input',
      },
    ],
    tests,
  },
  {
    name: 'a receiver trusts the mutable pre-hold input',
    edits: [
      {
        file: '../src/receiver.ts',
        find: 'const input = snapshot(ast, value, prior)',
        replace: 'const input = value',
      },
    ],
    tests,
  },
  {
    name: 'a receiver discards shared descriptor reads',
    edits: [
      {
        file: '../src/receiver.ts',
        find: 'const reads = prior?.reads',
        replace: 'const reads = undefined',
      },
    ],
    tests,
  },
  {
    name: 'a receiver fails to snapshot rebuilt storage',
    edits: [
      {
        file: '../src/receiver.ts',
        find: '? stored : snapshot(ast, stored)',
        replace: '? stored : stored',
      },
    ],
    tests,
  },
  {
    name: 'a receiver lets a hand-built selector run',
    edits: [
      {
        file: '../src/receiverPolicy.ts',
        find: 'keyedDeclarations.get(member.run) === undefined',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a receiver drops the recursive body',
    edits: [
      {
        file: '../src/receiverPolicy.ts',
        find: 'context.set(current, body.value)',
        replace: 'context.set(current, undefined)',
      },
    ],
    tests,
  },
  {
    name: 'a recursive marker escapes in a writer descriptor',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'Recur: receiverOnly,\n    Union: ({ members }): HoldPlanDescriptor',
        replace: 'Recur: () => ({}),\n    Union: ({ members }): HoldPlanDescriptor',
      },
    ],
    tests,
  },
  {
    name: 'a receiver admits a checked record key',
    edits: [
      {
        file: '../src/receiverPolicy.ts',
        find: 'if (isPlainStringIndex(index)) continue',
        replace: 'if (SchemaAST.isString(key)) continue',
      },
    ],
    tests,
  },
  {
    name: 'a receiver closes open records',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: "context !== 'held' && typeof context === 'string'",
        replace: "context !== 'held'",
      },
    ],
    tests,
  },
  {
    name: 'a receiver snapshot lends function values on a warm read',
    edits: [
      {
        file: '../src/copyWalk.ts',
        find: "state.reads === undefined || state.apart ? new Stop([], 'a function')",
        replace: "state.reads === undefined ? new Stop([], 'a function')",
      },
    ],
    tests,
  },
  {
    name: 'a receiver forgets the shared Option shape',
    edits: [
      {
        file: '../src/stateCopyForms.ts',
        find: "ownExactly(value, ['value'], state.reads?.shape)",
        replace: "ownExactly(value, ['value'])",
      },
    ],
    tests,
  },
  {
    name: 'a keyed receiver skips the registered origin',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: 'const keyed = keyedInfoOf(ast)',
        replace: 'const keyed = undefined',
      },
    ],
    tests,
  },
]
