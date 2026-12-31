const tests = ['packages/metakit/test/spec-placement.test.ts']
const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'score a missing key as supplied',
    'fields(stored.success).filter(name => !source.omitted?.has(name)).length',
    'fields(stored.success).length',
  ),
  edit(
    'give the rest an old row by index',
    'at < ast.elements.length &&',
    'ast.elements.length > 0 &&',
  ),
  edit(
    'discard stored undefined as if given',
    "form === 'given' &&\n      (each === undefined || omitted?.has(name))",
    '(each === undefined || omitted?.has(name))',
  ),
  edit(
    'count null as another member for a nonnull record',
    'bareMembers.filter(ast => !SchemaAST.isNull(ast) && !SchemaAST.isUndefined(ast))',
    'bareMembers',
  ),
  edit(
    'erase Some(null) on a whole copy',
    'if (Option.isNone(value) || value.value === null) return Result.succeed(value)',
    'if (Option.isNone(value) || value.value === null) return Result.succeed(Option.none())',
  ),
  edit(
    'check the whole record before all its fields have been placed',
    'inside.length + beside.length > 1 && !admits(ast, stored.success)',
    '!admits(ast, stored.success)',
  ),
  edit(
    'drop null when the declaration spells it but its filter refuses it',
    "return spelled ? 'yes' : 'no'",
    "return 'no'",
  ),
  edit(
    'emit a logical record even when declared',
    'if (destination === undefined) return [record]',
    'return [record]',
    './spec/step.ts',
  ),
  edit(
    'emit despite a failed check',
    'if (Option.isNone(failsAt(schema, stored))) return [stored]',
    'return [stored]',
    './spec/step.ts',
  ),
  edit(
    'lose omitted fields before placement',
    'constructed(record, args[0])',
    'record',
    './spec/evaluate.ts',
  ),
  edit('treat an indexed list row like a tuple position', 'at < ast.elements.length &&', ''),
  edit(
    'skip a nested null that cannot be placed',
    "if (typeof name === 'string') return Result.fail(field.failure)",
    "if (typeof name === 'string') continue",
  ),
  edit(
    'keep the first accepted member even if it loses keys',
    'if (count > kept)',
    'if (kept < 0)',
  ),
  edit(
    'apply a nonmatching record signature',
    'if (selected.success) declarations.push(signature.type)',
    'declarations.push(signature.type)',
  ),
]
