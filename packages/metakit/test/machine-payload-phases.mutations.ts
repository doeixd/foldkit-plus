/**
 * A struct or variant written whole (`Transition.replace`, `rec.make`) and
 * phases that carry their fields (W5 step 5.3): one mutation per reader's
 * handling, each reverting it.
 * `pnpm mutate packages/metakit/test/machine-payload-phases.mutations.ts`.
 */
const replace = 'packages/metakit/test/transition-replace.test.ts'
const phases = 'packages/metakit/test/machine-payload-phases.test.ts'
const dialog = 'examples/metakit/test/dialogVariants.test.ts'
const sweep = 'packages/metakit/test/transition-conformance.test.ts'

const edit = (
  name: string,
  file: string,
  find: string,
  replaceWith: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file, find, replace: replaceWith }], tests })

export default [
  edit(
    'evaluation: a refused field does not refuse the record',
    '../src/ops/rec.ts',
    '    if (refused !== undefined) return refused\n',
    '',
    [replace],
  ),
  edit(
    'evaluation: a malformed field list is read, and throws',
    '../src/ops/rec.ts',
    'if (!isFieldList(fields) ||',
    'if (!Array.isArray(fields) ||',
    ['packages/metakit/test/lean-judge.differential.test.ts'],
  ),
  edit(
    'evaluation: a field held as an Option is held bare',
    '../src/ops/rec.ts',
    'option ? Option.fromNullOr(value) : value',
    'value',
    [replace],
  ),
  edit(
    'wayOf: a record is a set',
    '../src/transitionWay.ts',
    '  if (Option.isSome(record)) return Way.replace({ fields: record.value })\n',
    '',
    [replace],
  ),
  edit(
    'the codec: the record form is refused for its argument count',
    '../src/artifactWire.ts',
    'fields.value.length === args.length - coreArity[op.id]',
    'false',
    [replace],
  ),
  edit(
    'afterWrites: a field the record lacks reads as its value',
    '../src/abstract/afterWrites.ts',
    'return under.length === 0 ? field[1] : project(field[1], under, unfollowable)',
    'return Node.Lit({ value: null })',
    [replace],
  ),
  edit(
    'the checker: a record is not held to its member',
    '../src/abstract/stepCheck.ts',
    'verdict = kleeneAnd(verdict, state.fits(field, present))',
    "verdict = kleeneAnd(verdict, proved('zone'))",
    [replace],
  ),
  edit(
    'the checker: a branch not taken refutes the conditional',
    '../src/abstract/stepCheck.ts',
    ": unless('a branch of the value written whole may not fit, if it is taken', then, otherwise)",
    ': kleeneAnd(then, otherwise)',
    [replace],
  ),
  {
    name: 'the prover: a conditional is held to its first branch alone',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: 'const body = Node.If({ cond, then, otherwise })',
        replace: 'const body = then',
        all: true,
      },
    ],
    tests: [sweep],
  },
  edit(
    'the prover: a check no goal says is passed over',
    '../src/prove/transition.ts',
    'if (!fieldUnread.every(saidUnread) || !fitsScalarType(info.ast, field, shape)) {',
    'if (false) {',
    [replace],
  ),
  edit(
    'SQL: a record is lowered as one value',
    '../src/sqlStatements.ts',
    'const columns = wholeColumns(state, write.target)',
    'const columns = Option.none<ReadonlyArray<ReadonlyArray<string>>>()',
    [replace, dialog],
  ),
  edit(
    "SQL: another variant's column keeps its value",
    '../src/sqlStatements.ts',
    '? Result.succeed(Node.Lit({ value: null }))',
    "? Result.succeed(Node.Path({ segments: ['state', ...target, ...rest], ast: Option.none() }))",
    [replace, dialog],
  ),
  edit(
    'phases: the edges name the field, not its tag',
    '../src/machinePhases.ts',
    '      phases: all,\n      path,\n',
    '      phases: all,\n      path: field,\n',
    [phases, dialog],
  ),
  edit(
    'phases: entering a variant needs no fields',
    '../src/machinePhases.ts',
    'if (carries && bare && !stays) {',
    'if (false) {',
    [phases],
  ),
  edit(
    'phases: two variants with one tag are taken',
    '../src/unionDiscriminant.ts',
    'if (Option.isNone(literal) || seenTags.has(literal.value)) return Option.none()',
    'if (Option.isNone(literal)) return Option.none()',
    [phases],
  ),
  edit(
    'phases: a transition from another phase without with writes no phase',
    '../src/machinePhases.ts',
    'leaving.every(ref => ref === outcome.to) && Option.isNone(outcome.with)',
    'Option.isNone(outcome.with)',
    [phases, dialog],
  ),
  edit(
    'within: the rule holds in every phase',
    '../src/machinePhases.ts',
    'negate(Node.Call({ op: isOp, args: [tag, Node.Lit({ value: ref.name })] })),',
    'Node.Lit({ value: false }),',
    [phases, dialog],
  ),
]
