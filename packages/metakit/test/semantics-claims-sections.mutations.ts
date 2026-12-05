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
    'transitionRun.ts',
    'if (Option.isNone(held) && (value === null || value === Absent)) return Result.succeed(state)',
    'if (Option.isNone(held) && value === Absent) return Result.succeed(state)',
    [readers],
  ),
  edit(
    'a write to a field the held variant lacks goes through',
    'transitionRun.ts',
    'if (allowed.some(each => Object.is(each, variant))) continue',
    'continue',
    [readers, step],
  ),
  edit(
    'a tag written alone to another variant goes through',
    'transitionRun.ts',
    'if (Option.isSome(held) && !Object.is(held.value, value)) {',
    'if (false) {',
    [readers, step],
  ),
  // §2: the reader matrix.
  edit(
    'SQL lowers ord.lt as <=',
    'sqlOperators.ts',
    "'ord.lt': numberOrder('<'),",
    "'ord.lt': numberOrder('<='),",
    [readers],
  ),
  // §3: the versioning policy.
  edit(
    'a decoder accepts any codec version',
    'artifactDecode.ts',
    '(raw as { readonly codecVersion: unknown }).codecVersion !== CODEC_VERSION',
    'false',
    [readers],
  ),
  edit(
    'a registry takes conflicting registrations of one id@version',
    'artifactRegistry.ts',
    'if (!compatibleOps(existing, op)) {',
    'if (false) {',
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
    'the expression domain is version 4',
    'hash.ts',
    "expr: makeDomain('expr', 3),",
    "expr: makeDomain('expr', 4),",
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
    'transitionRun.ts',
    'if (answer !== true) {',
    'if (answer !== true && answer !== null) {',
    [step],
  ),
  edit(
    'the step refuses with the last refusal, not the first',
    'transitionRun.ts',
    'const refusal = refusals[0]',
    'const refusal = refusals[refusals.length - 1]',
    [step],
  ),
  edit(
    'an emit whose when is null fires',
    'transitionRun.ts',
    'if (fires !== true) continue',
    'if (fires === false) continue',
    [step],
  ),
  edit(
    'supplied values are not checked against their Schema',
    'transitionRun.ts',
    '!accepts(transition.suppliedSchema.value)(given)',
    'false',
    [step],
  ),
  // §7: the profile.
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
