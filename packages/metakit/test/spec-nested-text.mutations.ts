const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-nested-text.test.ts'],
})

export default [
  edit('overwrite a colliding key', "if (seen.has(name)) return Result.fail('colliding keys')", ''),
  edit(
    'normalize unread siblings',
    'Result.flatMap(opened(place, held), value =>\n    name === undefined\n      ? normalize(',
    'Result.flatMap(Result.flatMap(opened(place, held), normalize), value =>\n    name === undefined\n      ? normalize(',
  ),
  edit('leave keys raw', 'const name = formedText(key)', 'const name = key'),
  edit('split valid surrogate pairs', String.raw`\p{Surrogate}/gu`, String.raw`[\ud800-\udfff]/g`),
  edit(
    'skip nested Option payloads',
    'if (Option.isNone(value)) return Result.succeed(value)',
    'return Result.succeed(value)',
  ),
  edit('discard nested Some', 'Object.is(part, held) ? value : Option.some(part)', 'part'),
  edit(
    'rebuild unchanged Some',
    'Object.is(part, held) ? value : Option.some(part)',
    'Option.some(part)',
  ),
  edit(
    'skip whole arrays',
    'Result.map(Result.all(value.map(normalize)), parts => unlessSame(value, parts))',
    'Result.succeed(value)',
  ),
  edit(
    'misclassify a collision',
    "Refused.named('unsupported', 'path')",
    "Refused.unstated('collision')",
    './spec/evaluate.ts',
  ),
]
