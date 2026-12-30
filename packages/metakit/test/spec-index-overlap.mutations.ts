const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-index-overlap.test.ts'],
})

export default [
  edit(
    'add an open storage alternative to a named field',
    'return specific.length ? specific : all',
    'return all',
  ),
  edit(
    'forget the key when the index parameter throws',
    'if (Result.isFailure(selected)) yield [name]',
    'if (Result.isFailure(selected)) continue',
  ),
  edit(
    'check each value before finishing key selection',
    'else if (selected.success) keys.push(name)',
    'else if (selected.success) yield [name, value[name], index.type]',
  ),
  edit(
    'treat a numeric property name as a bare string',
    'const selected = parse(keys, { [name]: true })',
    'if (SchemaAST.isNumber(parameter)) return Result.succeed(false)\n  const selected = parse(keys, { [name]: true })',
  ),
  edit(
    'locate a thrown check in input key order',
    'if (SchemaAST.isObjects(member) && isRecord(value))',
    'if (false)',
  ),
  edit(
    'require a declared absence for an unmatched direct write',
    'if (place.length === 0) return Result.succeed(Option.some(value))',
    '',
  ),
  edit(
    'keep an unmatched key on record replacement',
    'if (under.length === 0) continue\n    const each = value[name]',
    'const each = value[name]',
  ),
  edit(
    'flatten overlapping signatures into alternatives',
    'declarations.length > 1 ? [declarations] : declarations',
    'declarations',
  ),
  edit(
    'discard the named field of an open record',
    '...Option.toArray(fieldOf(struct, name)),',
    '',
  ),
  edit(
    'intersect all union members',
    'for (const choice of place)',
    'for (const choice of [place.flatMap(together)])',
  ),
  edit(
    'prefer a throwing filter over omission',
    "if (Cause.hasDies(parsed.cause)) return 'throws'",
    "if (Cause.hasDies(parsed.cause)) return 'yes'",
  ),
  edit(
    'discard the only form when a check throws',
    "if (Cause.hasDies(parsed.cause)) return 'throws'",
    "if (Cause.hasDies(parsed.cause)) return 'no'",
  ),
  edit(
    'report all filter defects at the root',
    'at: thrownAt(schema.ast, value)',
    'at: []',
    './spec/step.ts',
  ),
]
