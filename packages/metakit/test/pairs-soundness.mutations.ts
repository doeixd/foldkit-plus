const pairs = '../src/pairs.ts'
const writes = '../src/transitionWrites.ts'
const outcome = '../src/pairsOutcome.ts'
const stored = '../src/storedSame.ts'
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/pairs-soundness.test.ts'],
})

export default [
  edit(
    "commutes: any node of the writer's Schema is taken as the other arm's check",
    '../src/transitionCommutes.ts',
    '    Option.exists(astAt(checker, at), theirs => mine === theirs),',
    '    true,',
  ),
  {
    name: "commutes: arms built apart never share a field's check",
    edits: [
      {
        file: '../src/transitionCommutes.ts',
        find: '    Option.exists(astAt(checker, at), theirs => mine === theirs),',
        replace: '    false,',
      },
    ],
    tests: ['packages/entity/test/writeTransition.test.ts'],
  },
  edit(
    "commutes: a write is not held to the other arm's own state Schema",
    '../src/transitionCommutes.ts',
    '  if (!sameOwners(x, y)) {',
    '  if (false) {',
  ),
  edit(
    'a stored map is compared by Effect equality, which equates the signs of zero',
    stored,
    '  if (x instanceof Map || y instanceof Map) {',
    '  if (false) {',
  ),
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
    stored,
    'if (Object.is(x, y)) return true',
    'if (JSON.stringify(x) === JSON.stringify(y)) return true',
  ),
  edit(
    'H18: decide nested literal equality after losing the sign of zero',
    writes,
    '([x, y]) => sameStored(x, y)',
    '([x, y]) => JSON.stringify(x) === JSON.stringify(y)',
  ),
  edit('H19: display absent fields as undefined', outcome, "'<missing>'", 'show(undefined)'),
  edit(
    'H20: walk without the caller’s implementations',
    pairs,
    '...walking(pair), foreign: readerOptions?.foreign',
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
  edit(
    'H1: omit non-overlapping pairs even when commutes is Unknown',
    pairs,
    'if (!overlapping.has(name) && Verdict.isTrue(verdict)) return []',
    'if (!overlapping.has(name)) return []',
  ),
  edit(
    'H2: same-operation drops the total claim requirement',
    writes,
    "return opA === opB && claimed(opA, ['commutative', 'associative', 'total'], options)",
    "return opA === opB && claimed(opA, ['commutative', 'associative'], options)",
  ),
  edit(
    'H3: checksAcross ignores outer Declaration checks on held lists',
    '../src/transitionCommutesSchema.ts',
    'onSome: list => nonKeyedCheck(ast.checks) || nonKeyedCheck(list.checks),',
    'onSome: list => nonKeyedCheck(list.checks),',
  ),
  edit(
    'H4: unwrapped drops checks attached to Option wrappers',
    '../src/transitionCommutesSchema.ts',
    '    if ((node.checks ?? []).length > 0) return node\n',
    '',
  ),
  edit(
    'H5a: checkedAcross gates strictly nested refusable writes on checkedWithin',
    '../src/transitionCommutes.ts',
    'if (refusable && (deep.at.length > shallow.at.length || checkedWithin(raw))) {',
    'if (refusable && checkedWithin(raw)) {',
  ),
  edit(
    'H5b: fieldWriteSteady ignores Sets.of fields',
    writes,
    'if (Option.isNone(compiled) || !containsKeyedOrSet(compiled.value.plan)) return true',
    "if (Option.isNone(compiled) || !containsKeyedOrSet(compiled.value.plan) || HoldPlan.$is('Set')(compiled.value.plan)) return true",
  ),
  edit(
    'L1: same-operation compares foreignName instead of descriptor identity',
    writes,
    "return opA === opB && claimed(opA, ['commutative', 'associative', 'total'], options)",
    "return Node.foreignName(opA) === Node.foreignName(opB) && claimed(opA, ['commutative', 'associative', 'total'], options)",
  ),
]
