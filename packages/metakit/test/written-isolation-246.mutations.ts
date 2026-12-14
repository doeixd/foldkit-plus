/** Row 246: mutations of each fix of the twelfth soundness review, each killed by its probe's case. */
const tests = ['packages/metakit/test/written-isolation-246.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    'M-1: a check of the Schema that throws throws out of the check',
    'wholeCheck.ts',
    '  if (failed === undefined) return threw(Cause.squash(exit.cause))',
    '  if (failed === undefined) throw Cause.squash(exit.cause)',
  ),
  one(
    'M-1: reading the state as given that throws throws out of the step',
    'transitionStep.ts',
    '    if (notAState !== undefined) return Result.fail(notAState)\n',
    '',
  ),
  one(
    'M-1: every throw a step meets is refused, a broken contract too',
    'transitionStep.ts',
    '    if (notAState !== undefined) return Result.fail(notAState)\n    throw thrown\n',
    '    if (notAState !== undefined) return Result.fail(notAState)\n    return Result.fail(new Refused({ why: Why.Unavailable({ stage: "Written", at: [] }) }))\n',
  ),
  one(
    "M-1: naming a refused place runs a field's getter",
    'storedPlace.ts',
    '      append(at, Segment.Field({ name }))\n      current = priorAt(current, name)',
    '      append(at, Segment.Field({ name }))\n      current = (current as Record<string, unknown>)[name]',
  ),
  one(
    "the parse's options inherit from Object.prototype",
    'wholeCheck.ts',
    'const parseOptions: SchemaAST.ParseOptions = freeze(create(null))',
    'const parseOptions: SchemaAST.ParseOptions = freeze({})',
  ),
  one(
    "a class's constructor descriptor read through the prototype chain",
    'wholeCheckForms.ts',
    "  priorAt(ast.annotations, '~constructor') !== undefined &&",
    "  ast.annotations?.['~constructor'] !== undefined &&",
  ),
  one(
    "a declaration's representation read through the prototype chain",
    'wholeCheckForms.ts',
    "  priorAt(priorAt(ast.annotations, 'representation'), 'id')",
    '  (ast.annotations?.representation as { readonly id?: unknown } | undefined)?.id',
  ),
  {
    ...one(
      "a BigDecimal's representation read through the prototype chain",
      'stateCopyDecimal.ts',
      "  if (representationOf(node) !== 'effect/schema/BigDecimal') return Taught.NotDecimal()",
      "  if ((node.annotations?.representation as { readonly id?: unknown } | undefined)?.id !== 'effect/schema/BigDecimal') return Taught.NotDecimal()",
    ),
    survives:
      "equivalent in every verdict: a BigDecimal's copy is taught only for a value on a BigDecimal's prototype, and a declaration an inherited key taught as one is not a BigDecimal Effect's parse admits",
  },
]
