const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/ops/rec.ts', find, replace }],
  tests: ['packages/metakit/test/rec-symbol-fields.test.ts'],
})

export default [
  change('a copy can ignore symbol and indexed fields', '!fieldsComplete(info.ast)', 'false'),
  change('a projection needs the entire record', '      inspectRecord,', '      copySource,'),
  change('a required symbol can be left out', 'if (optional) continue', 'continue'),
  change('a supplied symbol is invisible', 'ownKeys(fields)', 'Object.keys(fields)'),
  change('a class instance can supply fields', '!isPlainObject(fields)', 'false'),
  change('a field accessor counts as a data field', " || !hasOwn(field, 'value')", ''),
  change(
    'the environment comes from a second reading of changes',
    '...Object.values(changes)',
    '...Object.values(fields)',
  ),
]
