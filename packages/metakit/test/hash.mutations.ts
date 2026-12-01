/**
 * The hashing module and its callers broken in turn:
 * `pnpm mutate packages/metakit/test/hash.mutations.ts` checks that a test
 * fails for every one.
 */
const tests = ['packages/metakit/test/hash.test.ts']

export default [
  {
    name: 'the domain tag is not hashed',
    edits: [
      {
        file: '../src/hash.ts',
        find: 'canonical([domain.tag, payload])',
        replace: 'canonical(payload)',
      },
    ],
    tests,
  },
  {
    name: 'keys sort by locale, not code units',
    edits: [
      {
        file: '../src/hash.ts',
        find: '.sort(byCodeUnits)',
        replace: '.sort((a, b) => a.localeCompare(b))',
      },
    ],
    tests,
  },
  {
    name: 'keys keep insertion order',
    edits: [
      {
        file: '../src/hash.ts',
        find: 'Object.keys(record).sort(byCodeUnits)',
        replace: 'Object.keys(record)',
      },
    ],
    tests,
  },
  {
    name: '-0 is written as 0',
    edits: [
      {
        file: '../src/hash.ts',
        find: "    if (Object.is(value, -0)) return leaf(at, 'the number -0')\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a key holding undefined is refused rather than left out',
    edits: [
      {
        file: '../src/hash.ts',
        find: '      if (field === undefined) continue\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'prepare swallows every hashing error as no fingerprint',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: "Effect.catchTag('Unhashable', () =>",
        replace: 'Effect.catch(() =>',
      },
    ],
    tests,
  },
  {
    name: 'the index swallows every hashing error as no fingerprint',
    edits: [
      {
        file: '../src/toolingAnalysis.ts',
        find: "Effect.catchTag('Unhashable', () => Effect.succeed(Option.none<A>()))",
        replace: 'Effect.catch(() => Effect.succeed(Option.none<A>()))',
      },
    ],
    tests,
  },
  {
    name: 'an opaque node is an error, not a reason',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: "Opaque: ({ detail }) => new Unhashable({ reason: 'opaque', detail }),",
        replace: 'Opaque: () => error,',
      },
    ],
    tests,
  },
  {
    name: 'a non-portable literal is called opaque',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: "Lit: ({ detail }) => new Unhashable({ reason: 'leaf', detail }),",
        replace: "Lit: ({ detail }) => new Unhashable({ reason: 'opaque', detail }),",
      },
    ],
    tests,
  },
  {
    name: 'an evidence key is hashed as an expression',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: 'digest(domains.evidence, {',
        replace: 'digest(domains.expr, {',
      },
    ],
    tests,
  },
  {
    name: 'a transition is hashed as an expression',
    edits: [
      {
        file: '../src/toolingAnalysis.ts',
        find: 'Artifact.Hash.digest(Artifact.Hash.domains.transition, {',
        replace: 'Artifact.Hash.digest(Artifact.Hash.domains.expr, {',
      },
    ],
    tests,
  },
]
