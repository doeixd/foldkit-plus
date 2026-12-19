const tests = ['packages/metakit/test/dogfood-wave2-fixes.test.ts']

export default [
  {
    name: 'stateCopyForms: skip dateTimeAt dispatch',
    edits: [
      {
        file: '../src/stateCopyForms.ts',
        find: `    if (proto !== null && priorAt(proto, dateTimeId) !== undefined)
      return dateTimeAt(nodes, value, proto, state)`,
        replace: `    if (false && proto !== null && priorAt(proto, dateTimeId) !== undefined)
      return dateTimeAt(nodes, value, proto, state)`,
      },
    ],
    tests,
  },
  {
    name: 'stateCopyDecimal: skip DateTimeUtc representation match in learn',
    edits: [
      {
        file: '../src/stateCopyDecimal.ts',
        find: `  if (rep === 'effect/schema/DateTimeUtc')`,
        replace: `  if (false && rep === 'effect/schema/DateTimeUtc')`,
      },
    ],
    tests,
  },
  {
    name: 'stateCopyDecimal: accept extra own keys on DateTime.Utc',
    edits: [
      {
        file: '../src/stateCopyDecimal.ts',
        find: `  const other = find(ownKeys(value), key => !includes(dateTimeKeys, key))
  if (other !== undefined) return new Stop<Segment>([Segment.Key({ key: other })], undefined)`,
        replace: `  const other = find(ownKeys(value), key => !includes(dateTimeKeys, key))
  if (false && other !== undefined) return new Stop<Segment>([Segment.Key({ key: other })], undefined)`,
      },
    ],
    tests,
  },
]
