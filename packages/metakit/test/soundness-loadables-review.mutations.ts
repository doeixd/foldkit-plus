/**
 * Mutation spec for Outside Reader Review #4 — Artifact Loadables (H1, H2, M1, M2, L1):
 * `pnpm mutate packages/metakit/test/soundness-loadables-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-loadables-review.test.ts']
const bundle = '../src/bundle.ts'
const bundleDecode = '../src/bundleDecode.ts'
const bundleLoadable = '../src/bundleLoadable.ts'
const listedChecks = '../src/listedChecks.ts'
const transitionHash = '../src/transitionHash.ts'
const wire = '../src/artifactWire.ts'

export default [
  {
    name: 'H1: transitionHash omits recorded admission obligations from executable hash',
    edits: [
      {
        file: transitionHash,
        find: '    if (Option.isNone(rec.state)) return { ...base, recorded }',
        replace: '    return base',
      },
    ],
    tests,
  },
  {
    name: 'H1: encodeTransitionBundle ignores recordedAdmissionRefusals',
    edits: [
      {
        file: bundle,
        find: '    const recordedRefusals = recordedAdmissionRefusals(transition)\n    if (recordedRefusals.length > 0) {',
        replace:
          '    const recordedRefusals: ReadonlyArray<Refusal> = []\n    if (recordedRefusals.length > 0) {',
      },
    ],
    tests,
  },
  {
    name: 'H2: decodeLoadable skips snapshotBundleOptions (rereads caller env)',
    edits: [
      {
        file: bundleLoadable,
        find: '    const options = yield* captured',
        replace: '    const options = rawOptions',
      },
    ],
    tests,
  },
  {
    name: 'H2: decodeBundle skips snapshotBundleOptions (throwing env getter escapes)',
    edits: [
      {
        file: bundleDecode,
        find: 'snapshotBundleOptions(rawOptions)',
        replace: 'Effect.succeed(rawOptions)',
      },
    ],
    tests,
  },
  ...(
    [
      [bundle, 'snapshotBundleOptions(options)'],
      [bundle, 'snapshotProfile(options)'],
      [bundleLoadable, 'encodeProfiledTransition(transition, options)'],
    ] as const
  ).map(([file, read]) => ({
    name: 'H2: delay ' + read,
    edits: [
      {
        file,
        find: 'const captured = ' + read,
        replace: 'const captured = Effect.suspend(() => ' + read + ')',
      },
    ],
    tests,
  })),
  ...(
    [
      [
        'trust a profile iterator',
        'profileNames(rawProfile.operators)',
        '[...rawProfile.operators]',
      ],
      [
        'take an inherited profile',
        "!isPlainObject(options) || !Object.hasOwn(options, 'profile')",
        'false',
      ],
      ['coerce a class to an environment', '!isPlainObject(rawEnv)', 'false'],
    ] as const
  ).map(([name, find, replace]) => ({
    name: 'H2: ' + name,
    edits: [{ file: bundle, find, replace }],
    tests,
  })),
  {
    name: 'M1: Interpreter.load retains mutable check references on keeps',
    edits: [
      {
        file: listedChecks,
        find: "      check: readCheck(check, ['keeps', index, 'check']),\n",
        replace: '      check,\n',
      },
    ],
    tests,
  },
  {
    name: 'M1: Interpreter.load retains mutable check references on accepts',
    edits: [
      {
        file: listedChecks,
        find: '(check, index) => readCheck(check as WrittenOrTested, [...at, index])',
        replace: 'check => check as Check',
      },
    ],
    tests,
  },
  {
    name: 'M1: Interpreter.load retains mutable segments on Path nodes',
    edits: [
      {
        file: '../src/nodeTree.ts',
        find: '  segments,\n  ast: /* @__PURE__ */ option(ast),',
        replace: '  segments: part => part,\n  ast: /* @__PURE__ */ option(ast),',
      },
    ],
    tests,
  },
  {
    name: 'M2: the encoder does not check the bundle it wrote',
    edits: [
      {
        file: '../src/bundle.ts',
        find: '    yield* checkBundle(bundle, profile.limits)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'L1: takeWire reads an object again where it is met again',
    edits: [
      {
        file: '../src/wireTake.ts',
        find: 'const before = known.get(value)',
        replace: 'const before = undefined as Copied | undefined',
      },
    ],
    tests,
  },
  {
    name: 'L1: takeWire does not notice a value that holds itself',
    edits: [
      {
        file: '../src/wireTake.ts',
        find: "    if (active.has(value)) refuse({ kind: 'cyclic' })\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'L1: takeWire counts an object met again as one value',
    edits: [
      {
        file: '../src/wireTake.ts',
        find: '      count(before.values - 1)\n',
        replace: '',
      },
    ],
    tests,
  },
]
