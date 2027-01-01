const edit = (name: string, find: string, replace: string, file = '../src/stateCopyClass.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-class-snapshot.test.ts'],
})

export default [
  edit(
    'hand the comparison fields to the class maker',
    'decodedBy(decode, { ...input })',
    'decodedBy(decode, input)',
  ),
  edit(
    'let the class maker rewrite a requested field',
    'preserves(next, fields, ownKeys(fields), error, declares)',
    'true',
  ),
  edit(
    'forget how a class field stores absence',
    "if (only.kind === 'record') return planIn(only.record)",
    "if (only.kind === 'record' && !only.instance) return planIn(only.record)",
    '../src/writeHoldsOf.ts',
  ),
  edit(
    'enumerate the caller’s class twice',
    'const own = shape.ownKeys(value)',
    'shape.ownKeys(value)\n  const own = shape.ownKeys(value)',
  ),
  edit(
    'trust a class its place does not declare',
    'if (form === undefined) return ancestor === undefined ? NOT_MINE : subclassOf(proto, ancestor)',
    'if (form === undefined) return value',
  ),
  edit(
    'refuse a declared subclass when its ancestor appears first',
    'if (each.proto === proto) form = each',
    'if (each.proto === proto && ancestor === undefined) form = each',
  ),
  edit(
    'rebuild the class from the live field instead of its copy',
    'put(input, key, part)',
    'put(input, key, descriptor.value)',
  ),
  edit(
    'flatten a class to a record on a field write',
    'return editRecord(base, key, nextChild)',
    'return { ...base, [key]: nextChild }',
    '../src/pathStore.ts',
  ),
]
