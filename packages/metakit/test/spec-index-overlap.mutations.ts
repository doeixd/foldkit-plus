const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-index-overlap.test.ts'],
})

export default [
  edit(
    'forget the key when the index parameter throws',
    'else if (Cause.hasDies(selected.cause)) yield [name, name, index.parameter]',
    '',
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
