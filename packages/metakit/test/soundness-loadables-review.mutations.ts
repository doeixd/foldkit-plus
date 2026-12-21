/**
 * Mutation spec for Outside Reader Review #4 — Artifact Loadables (H1, H2, M1, M2, L1):
 * `pnpm mutate packages/metakit/test/soundness-loadables-review.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-loadables-review.test.ts']
const bundle = '../src/bundle.ts'
const bundleDecode = '../src/bundleDecode.ts'
const bundleLoadable = '../src/bundleLoadable.ts'
const load = '../src/interpreterLoad.ts'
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
        find: '    const options = yield* snapshotBundleOptions(rawOptions)',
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
        find: '    const { profile, env } = yield* snapshotBundleOptions(rawOptions)',
        replace: '    const { profile, env } = rawOptions',
      },
    ],
    tests,
  },
  {
    name: 'M1: Interpreter.load retains mutable check references on keeps',
    edits: [
      {
        file: load,
        find: '            Object.freeze({ at: Object.freeze([...entry.at]), check: cloneCheck(entry.check) }),',
        replace:
          '            Object.freeze({ at: Object.freeze([...entry.at]), check: entry.check }),',
      },
    ],
    tests,
  },
  {
    name: 'M1: Interpreter.load retains mutable check references on accepts',
    edits: [
      {
        file: load,
        find: '  const accepts: Accepts = Object.freeze({\n    input: cloneCheck(rawAccepts.input),\n    supplied: cloneCheck(rawAccepts.supplied),\n  })',
        replace:
          '  const accepts: Accepts = Object.freeze({\n    input: rawAccepts.input,\n    supplied: rawAccepts.supplied,\n  })',
      },
    ],
    tests,
  },
  {
    name: 'M1: Interpreter.load retains mutable segments on Path nodes',
    edits: [
      {
        file: load,
        find: '        segments: Object.freeze([...segments]),',
        replace: '        segments,',
      },
    ],
    tests,
  },
  {
    name: 'M2: bundle encoder sealed skips checkBundleMetadataLimits',
    edits: [
      {
        file: bundle,
        find: '    yield* checkBundleMetadataLimits(bundle, profile.limits)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'L1: boundJson skips shared object memoization (re-reads getters on aliases)',
    edits: [
      {
        file: wire,
        find: '    const cached = memo.get(at)\n    if (cached !== undefined) {',
        replace: '    const cached = undefined\n    if (cached !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'L1: boundJson skips active cycle detection',
    edits: [
      {
        file: wire,
        find: '    if (active.has(at)) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'L1: boundJson skips cached subtree cost accounting on shared DAGs',
    edits: [
      {
        file: wire,
        find: '      visited += cached.cost - 1',
        replace: '      visited += 0',
      },
    ],
    tests,
  },
]
