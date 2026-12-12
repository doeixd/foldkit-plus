const pairs = '../src/pairs.ts'
const writes = '../src/transitionWrites.ts'
const outcome = '../src/pairsOutcome.ts'
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/pairs-soundness.test.ts'],
})

export default [
  edit(
    'H17: discard the environment root in the static reader',
    writes,
    'if (segments.length === 0) return [segments]',
    'if (segments.length === 0) return []',
  ),
  edit(
    'H17: drop the environment root when a footprint moves to the state',
    '../src/footprint.ts',
    'if (place.length === 0) return [place]',
    'if (place.length === 0) return []',
  ),
  edit(
    'H18: compare stored values as JSON',
    outcome,
    'if (Object.is(x, y)) return true',
    'if (JSON.stringify(x) === JSON.stringify(y)) return true',
  ),
  edit(
    'H18: decide nested literal equality after losing the sign of zero',
    writes,
    '([x, y]) => sameValue(x, y)',
    '([x, y]) => JSON.stringify(x) === JSON.stringify(y)',
  ),
  edit('H19: display absent fields as undefined', outcome, "'<missing>'", 'show(undefined)'),
  edit(
    'H20: walk without the caller’s implementations',
    pairs,
    '...walking(pair), foreign: options.foreign',
    '...walking(pair)',
  ),
  edit(
    'H21: let a separator inside a tag join two pairs',
    '../src/temporalObligations.ts',
    "tag.replaceAll('~', '~0').replaceAll('/', '~1')",
    'tag',
  ),
  edit(
    'H21: key both transitions by the first contract',
    '../src/pairsEvidence.ts',
    'const other = yield* contract(second)',
    'const other = fingerprint',
  ),
  edit(
    'H21: omit the evaluator from the evidence',
    '../src/proofKey.ts',
    'assumptions: { ...subject.assumptions, evaluation: EVALUATION_VERSION },',
    'assumptions: subject.assumptions,',
  ),
]
