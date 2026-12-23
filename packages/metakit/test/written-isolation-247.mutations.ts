/** Row 247: mutations of each fix of the thirteenth soundness review, each killed by its probe's case. */
const tests = ['packages/metakit/test/written-isolation-247.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    "H-1: the lowered root's copy is not the state",
    'loweredWritten.ts',
    '    if (owned.length === 0) next = copy\n',
    '    if (owned.length === 0) continue\n',
  ),
  one(
    'H-2: a plain Option is opened wherever its shape is found',
    'loweredPlaces.ts',
    '    const held = each === 0 ? undefined : optionHeld(checks)',
    '    const held = each === 0 ? undefined : (optionHeld(checks) ?? [])',
  ),
  one(
    'H-2: a plain Option a check declares is never opened',
    'loweredPlaces.ts',
    '    const option = held === undefined ? undefined : copiedOption(current)',
    '    const option = undefined as ReturnType<typeof copiedOption>',
  ),
  one(
    "H-2: an earlier owner's declaration at the place is not read",
    'loweredPlaces.ts',
    '        checks = concat(checks, flat([owners[owner]![0]]))',
    '        checks = concat(checks, [])',
  ),
  one(
    'M-1: the stages after State read the state as given',
    'transitionStep.ts',
    '        env = { ...env, state: read }\n',
    '',
  ),
  one(
    'M-1: the compiled stages after State read the state as given',
    'compileLower.ts',
    "          J.run(J.assign('state', J.member(J.name('c'), 'state'))),\n",
    '',
  ),
  one(
    'M-1: a step that changes nothing hands back the copy, not the state it was given',
    'writtenStage.ts',
    '    if (same(candidate, before) && standsAsGiven(given)) return Result.succeed(given)',
    '    if (same(candidate, before) && standsAsGiven(given)) return Result.succeed(candidate)',
  ),
  one(
    'M-1: a compiled step that changes nothing hands back the copy',
    'loweredWritten.ts',
    '    return { ok: true, state: given }',
    '    return { ok: true, state }',
  ),
  one(
    'H-3: a transition takes its Schemas unfrozen',
    'schemaOwn.ts',
    'const { ast } = frozen({ ast: schema.ast })',
    'const { ast } = schema',
  ),
  one(
    "H-3: a node's checks array is not frozen",
    'schemaFreeze.ts',
    '  freeze(value)\n',
    '  if (!isArray(value)) freeze(value)\n',
  ),
  one(
    'H-3: a filter is not frozen',
    'schemaFreeze.ts',
    '  freeze(value)\n',
    '  if (!(value instanceof SchemaAST.Filter)) freeze(value)\n',
  ),
  one(
    "L-1: a declaration's representation read through the prototype chain",
    'pathSchemaLists.ts',
    "  const id = ownValue(ownValue(ann, 'representation'), 'id')",
    '  const id = (ann?.representation as { readonly id?: unknown } | undefined)?.id',
  ),
  one(
    "L-1: a check with no plain form parses with Effect's default options",
    'checkOf.ts',
    '  return Check.Tested({ test: value => Exit.isSuccess(parse(value)) })',
    '  void parse\n  return Check.Tested({ test: Schema.is(Schema.make(ast)) })',
  ),
  {
    name: "H-3: a key of a payload is taken for one of Effect's by its name",
    edits: [
      ['? DATA : PROGRAMS', '? PART : PROGRAMS'],
      [
        "key === 'constructorDefault' && proto === SchemaAST.Context.prototype",
        "key === 'constructorDefault'",
      ],
      [
        "key === 'annotations' && (isNode || includes(ANNOTATED, proto)) ? NOTES",
        "key === 'annotations' ? NOTES",
      ],
    ].map(([find, replace]) => ({
      file: '../src/schemaFreeze.ts',
      find: find!,
      replace: replace!,
    })),
    tests,
  },
  one(
    "H-3: a suspended node's body is not reached",
    'schemaFreeze.ts',
    "    if (SchemaAST.isSuspend(node)) walk(node.thunk(), PART, 'thunk', walked)\n",
    '',
  ),
]
