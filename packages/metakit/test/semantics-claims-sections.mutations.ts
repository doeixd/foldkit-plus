// One or more mutations for each section of `docs/semantics.md` the three
// `semantics-claims-*.test.ts` files cover (§1 to §4 have `semantics-claims.mutations.ts` too).
const readers = 'packages/metakit/test/semantics-claims-readers.test.ts'
const hashes = 'packages/metakit/test/semantics-claims-hashes.test.ts'
const step = 'packages/metakit/test/semantics-claims-step.test.ts'

const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file: '../src/' + file, find, replace }], tests })

export default [
  // §1: the verdict, writing absence, writing under a union.
  edit(
    'the judge drops the refusal from the witness of a False',
    'ops/judge.ts',
    "Node.isRefusal(value) ? value : Node.illTyped('transition guard', 'a boolean', value),\n    ),\n  )\n}",
    "Node.isRefusal(value) ? undefined as never : Node.illTyped('transition guard', 'a boolean', value),\n    ),\n  )\n}",
    [readers],
  ),
  edit(
    'null written onto an absent key is stored as a null key',
    'writeHoldRun.ts',
    'return finishHold(kept, before)',
    'return kept',
    // An optional field's own hold plan says so first: a record's key, which has none, is that file's.
    ['packages/metakit/test/each-absence.test.ts'],
  ),
  edit(
    'a write to a field the held variant lacks goes through',
    'writeStepChecks.ts',
    'if (some(allowed, tag => matchesTag(tag, variant))) continue',
    'continue',
    [readers, step],
  ),
  edit(
    'a tag written alone to another variant goes through',
    'writeStepChecks.ts',
    'if (Option.isSome(held) && !matchesTag(held.value, value)) {',
    'if (false) {',
    [readers, step],
  ),
  // §2: the reader matrix.
  edit(
    'evaluation visits every Match arm before choosing one',
    'ops/eval.ts',
    '      const taken = matchArm(node,',
    '      for (const [, arm] of node.cases) evalRead(arm, env, foreign, reads)\n      const taken = matchArm(node,',
    [readers],
  ),
  edit(
    'the prover takes the other branch of a Match',
    'prove/lowerNode.ts',
    'choose(takesArm, arm, acc)',
    'choose(takesArm, acc, arm)',
    [readers],
  ),
  edit(
    'SQL lowers ord.lt as <=',
    'sqlOperators.ts',
    "'ord.lt': numberOrder('<'),",
    "'ord.lt': numberOrder('<='),",
    [readers],
  ),
  edit(
    'the prover reports an unrelated path for an unbounded fold',
    'prove/lowerLists.ts',
    'over "${name}", whose Schema sets no greatest length',
    'over "v.${name}", whose Schema sets no greatest length',
    [readers],
  ),
  edit(
    'the prover refuses even a bounded list fold',
    'prove/lowerLists.ts',
    'if (info?.positions === undefined) {',
    'if (true) {',
    [readers],
  ),
  edit(
    'the prover trusts a monotone foreign call as the identity',
    'prove/lowerNode.ts',
    'throw unsupported(`the foreign operation ${op.id}@${op.version}`, node)',
    'if (op.claims?.monotone) return lower(args[0]!)\n          throw unsupported(`the foreign operation ${op.id}@${op.version}`, node)',
    [readers],
  ),
  // §3: the versioning policy.
  edit(
    'the field list drops every field given no value',
    'recordFields.ts',
    '[...given, ...leftOut.map(name => [name] as const)]',
    '[...given]',
    [readers],
  ),
  edit(
    'the decoder refuses a call exactly at its depth limit',
    'artifactEntry.ts',
    'if (height > deepest)',
    'if (height >= deepest)',
    [readers],
  ),
  edit(
    'the decoder admits one node beyond its limit',
    'artifactEntry.ts',
    'return size > limits.maxNodes',
    'return size > limits.maxNodes + 1',
    [readers],
  ),
  edit(
    'the wire Schema admits negative zero as a finite literal',
    'artifactSchema.ts',
    '!Object.is(value, -0)',
    'true',
    [readers],
  ),
  edit(
    'a decoder accepts any codec version',
    'artifactDecode.ts',
    '    if (versionErr !== undefined) return yield* versionErr',
    '    void versionErr',
    [readers],
  ),
  edit(
    'a registry takes conflicting registrations of one id@version',
    'artifactRegistry.ts',
    '          generic === undefined ||\n',
    '          false ||\n',
    [readers],
  ),
  edit(
    'the default decode depth limit is 4096',
    'artifactLimits.ts',
    'maxDepth: 64,',
    'maxDepth: 4096,',
    [readers, step],
  ),
  // §5: content hashes.
  edit(
    "a node's child is hashed as its index, not its hash",
    'artifactEntry.ts',
    'mapChildren(entry, index => hashes[index]!),',
    'mapChildren(entry, index => index),',
    [hashes],
  ),
  edit(
    'entries are told apart by object, so separate builds of one subterm are two entries',
    'artifactTable.ts',
    '        const known = byKey.get(key)',
    '        const known: number | undefined = undefined',
    [hashes],
  ),
  edit(
    'an open subterm is one entry whatever its distance to the fold it reads',
    'artifactTable.ts',
    "  if (free.size === 0) return ''",
    "  if (free.size >= 0) return ''",
    [hashes],
  ),
  edit(
    'the expression domain is version 4',
    'hash.ts',
    "expr: makeDomain('expr', 4),",
    "expr: makeDomain('expr', 5),",
    [hashes],
  ),
  edit(
    'canonical JSON refuses a key holding undefined instead of leaving it out',
    'hash.ts',
    'if (field === undefined) continue\n',
    '',
    [hashes],
  ),
  edit(
    'canonical JSON writes -0',
    'hash.ts',
    "if (Object.is(value, -0)) return leaf(at, 'the number -0')",
    '',
    [hashes],
  ),
  // §6: a step.
  edit(
    'a guard that answers null lets the step go on',
    'transitionStep.ts',
    '  if (answer === true) return undefined',
    '  if (answer === true || answer === null) return undefined',
    [step],
  ),
  edit(
    'the step refuses with the last refusal, not the first',
    'transitionStep.ts',
    'const refusal = refusals[0]',
    'const refusal = refusals[refusals.length - 1]',
    [step],
  ),
  edit(
    'an emit whose when is null fires',
    'transitionStep.ts',
    'if (fires !== true) continue',
    'if (fires === false) continue',
    [step],
  ),
  edit(
    'supplied values are not checked against their Schema',
    'transitionStep.ts',
    'admission(transition, stage, env[part], frame)\n        if (Result.isFailure(admitted))',
    'admission(transition, stage, env[part], frame)\n        if (Result.isFailure(admitted) && stage !== "Supplied")',
    [step],
  ),
  // §7: the profile.
  edit(
    'a host answers null when no case matches a text slot',
    'conformanceVectors.ts',
    '? { refused: answer.reason }',
    '? { value: null }',
    [step],
  ),
  edit(
    'a text slot loses its set of literals',
    'bundleSlots.ts',
    "return Result.succeed({ path: segments, kind: 'text', nullable, literals })",
    "return Result.succeed({ path: segments, kind: 'text', nullable })",
    [step],
  ),
  edit(
    'a host takes an integer slot value past the safe range',
    'conformanceVectors.ts',
    'return Number.isSafeInteger(value)',
    "return typeof value === 'number'",
    [step],
  ),
  edit(
    'the profile drops str.upperAscii',
    'languageReadiness.ts',
    "    'str.upperAscii',\n  ],",
    '  ],',
    [step],
  ),
]
