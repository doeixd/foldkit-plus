/**
 * Mutations for `rec.get` / `Rec.get` (`packages/metakit/src/ops/recGet.ts`):
 * every semantic branch must be killed by `rec-get.test.ts`.
 */
const tests = ['packages/metakit/test/rec-get.test.ts']

export default [
  {
    name: 'recGetOp drops plain-object check',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `if (!isPlainObject(record)) return Node.illTyped('rec.get', 'a record', record)`,
        replace: `if (record === null) return Node.illTyped('rec.get', 'a record', record)`,
      },
    ],
    tests,
  },
  {
    name: 'recGetOp drops string check on fieldName',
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
    name: 'recGetOp reads inherited prototype properties instead of Object.hasOwn',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `const raw: unknown = Object.hasOwn(record, fieldName) ? record[fieldName] : null`,
        replace: `const raw: unknown = (record as Record<string, unknown>)[fieldName] ?? null`,
      },
    ],
    tests,
  },
  {
    name: 'recGetOp skips Path.readable Option unwrapping',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `const value = Path.readable(raw)`,
        replace: `const value = raw`,
      },
    ],
    tests,
  },
  {
    name: 'recGetOp skips undefined-to-null normalization',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `if (value === undefined) return null`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'recGetOp skips -0-to-0 normalization',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: `return Object.is(value, -0) ? 0 : value`,
        replace: `return value`,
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
