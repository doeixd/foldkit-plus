/**
 * Mutations for `rec.get` / `Rec.get` (`packages/metakit/src/ops/recGet.ts`):
 * every semantic branch must be killed by `rec-get.test.ts`.
 */
const tests = ['packages/metakit/test/rec-get.test.ts']

export default [
  {
    name: 'Rec.getOpdrops plain-object check',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: "if (!isPlainObject(record)) return Node.illTyped('rec.get', 'a record', openedWhole(record))",
        replace:
          "if (record === null) return Node.illTyped('rec.get', 'a record', openedWhole(record))",
      },
    ],
    tests,
  },
  {
    name: 'Rec.getOpdrops string check on fieldName',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `if (typeof fieldName !== 'string') return Node.illTyped('rec.get', 'a field name', fieldName)`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'Rec.getOpreads inherited prototype properties instead of own enumerable lookup',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `    const lookedUp = readOwnEnumerableField(record, fieldName, 'rec.get')\n    if (!lookedUp.ok) return lookedUp.refusal\n    const raw: unknown = lookedUp.value`,
        replace: `    const raw: unknown = (record as Record<string, unknown>)[fieldName] ?? null`,
      },
    ],
    tests,
  },
  {
    name: 'Rec.get leaves a declared Some wrapped',
    edits: [
      {
        file: '../src/placeReading.ts',
        find: '? enterPlace(option.held, insideOption(guide), shape)',
        replace: '? stored',
      },
    ],
    tests,
  },
  {
    name: 'Rec.getOpskips undefined-to-null normalization',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: `  if (value === undefined) return null`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'Rec.getOpskips -0-to-0 normalization',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: `  if (value === undefined) return null\n  if (Object.is(value, -0)) return 0`,
        replace: `  if (value === undefined) return null`,
      },
    ],
    tests,
  },
  {
    name: 'Rec.get skips RecordSchemaKey propagation for nested structs',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `if (Option.isSome(schema) && Object.hasOwn(schema.value.fields, fieldName)) {`,
        replace: `if (false && Option.isSome(schema) && Object.hasOwn(schema.value.fields, fieldName)) {`,
      },
    ],
    tests,
  },
  {
    name: 'Rec.get passes Option.none() instead of struct AST to declaredFieldOf',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `Option.map(schema, struct => struct.ast),`,
        replace: `Option.none(),`,
      },
    ],
    tests,
  },
]
