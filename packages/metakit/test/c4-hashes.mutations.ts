/**
 * W4 step C4's executable and contract hashes, broken in turn:
 * `pnpm mutate packages/metakit/test/c4-hashes.mutations.ts` checks that a
 * test fails for every one.
 */
const tests = ['packages/metakit/test/c4-hashes.test.ts']
const transitionHash = '../src/transitionHash.ts'
const definitionHash = '../src/definitionHash.ts'

export default [
  {
    name: "a transition's executable hash covers ensures",
    edits: [
      {
        file: transitionHash,
        find: 'const parts = transitionParts({ ...transition, ensures: Option.none() })',
        replace: 'const parts = transitionParts(transition)',
      },
      {
        file: transitionHash,
        find: '  return { when, writes, emits, ...accepts }',
        replace: '  return { when, writes, emits, ...accepts, ensures: hashes.slice(next) }',
      },
    ],
    tests,
  },
  {
    name: "a transition's contract hash leaves out ensures",
    edits: [
      {
        file: transitionHash,
        find: 'hashed(domains.transitionContract, { executable, ...parts })',
        replace: 'hashed(domains.transitionContract, { executable, ...parts, ensures: null })',
      },
    ],
    tests,
  },
  {
    name: "a transition's contract hash leaves out the input Schema",
    edits: [
      {
        file: transitionHash,
        find: "input: schemaPayload(transition.inputSchema, 'input'),",
        replace: 'input: Effect.succeed(null),',
      },
    ],
    tests,
  },
  {
    name: "a function's parameters keep their declaration order",
    edits: [
      {
        file: definitionHash,
        find: 'params: Object.entries(fn.params).sort(([a], [b]) => byCodeUnits(a, b)),',
        replace: 'params: Object.entries(fn.params),',
      },
    ],
    tests,
  },
  {
    name: "a function's contract hash leaves out ensures",
    edits: [
      {
        file: definitionHash,
        find: 'claims => hashed(domains.fnContract, { executable, ...claims }),',
        replace: 'claims => hashed(domains.fnContract, { executable }),',
      },
    ],
    tests,
  },
  {
    name: "an operation's contract hash leaves out its claims",
    edits: [
      { file: definitionHash, find: 'claims: claimsPayload(op.claims),', replace: 'claims: null,' },
    ],
    tests,
  },
  {
    name: "a machine's executable hash leaves out the tags",
    edits: [
      {
        file: definitionHash,
        find: 'Effect.map(transitionFingerprint(transition), hash => [tag, hash] as const),',
        replace: "Effect.map(transitionFingerprint(transition), hash => ['', hash] as const),",
      },
    ],
    tests,
  },
  {
    name: "a machine's contract holds its arms' executable hashes",
    edits: [
      {
        file: definitionHash,
        find: 'return [tag, contract.hash] as const',
        replace: 'return [tag, own] as const',
      },
    ],
    tests,
  },
  {
    name: "a machine's contract leaves out the start",
    edits: [
      {
        file: definitionHash,
        find: 'start: yield* startPayload(machine),',
        replace: 'start: null,',
      },
    ],
    tests,
  },
  {
    name: 'a transition bundle carries ensures',
    edits: [
      {
        file: '../src/bundle.ts',
        find: 'transitionParts({ ...terms, ensures: Option.none() }).map(part => ({ ...part, root }))',
        replace: 'transitionParts(terms).map(part => ({ ...part, root }))',
      },
    ],
    tests,
  },
  {
    name: "a transition's executable hash leaves out the input its step refuses on (item 38 (f))",
    edits: [
      {
        file: transitionHash,
        find: "      input: yield* schemaPayload(transition.inputSchema, 'input'),",
        replace: '      input: null,',
      },
    ],
    tests,
  },
]
