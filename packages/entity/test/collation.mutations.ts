/**
 * Declared collation, broken in turn, in the IR, the reference evaluator, the
 * placement verdict and the Drizzle compiler:
 * `pnpm mutate packages/entity/test/collation.mutations.ts`.
 */
const tests = [
  'packages/entity/test/collation.test.ts',
  'packages/entity/test/expr.test.ts',
  'packages/remote-drizzle/test/compile.test.ts',
  'packages/remote-drizzle/test/conformance.test.ts',
  'packages/remote/test/matching.test.ts',
]
const operand = '../src/expr/operand.ts'
const order = '../src/expr/order.ts'
const query = '../src/expr/query.ts'
const evaluate = '../src/rowOrder.ts'
const cursor = '../../remote-drizzle/src/cursor.ts'
const compile = '../../remote-drizzle/src/compile.ts'

export default [
  {
    name: 'an id has no collation',
    edits: [
      {
        file: operand,
        find: "field.key === 'id' ? Option.some(Collation.binary) : Option.none(),",
        replace: 'Option.none(),',
      },
    ],
    tests,
  },
  {
    name: 'a term cannot override its field',
    edits: [
      {
        file: order,
        find: 'Option.orElse(Option.map(Option.fromUndefinedOr(options.collation), checked), () => carried)',
        replace: 'Option.orElse(Option.none<Collation>(), () => carried)',
      },
    ],
    tests,
  },
  {
    name: 'asciiFold folds nothing',
    edits: [
      {
        file: evaluate,
        find: "const fold = Option.exists(collation, declared => declared._tag === 'AsciiFold')",
        replace: 'const fold = false',
      },
    ],
    tests,
  },
  {
    name: 'text compares by UTF-16 code unit',
    edits: [
      {
        file: evaluate,
        find: ': Str.byCodePoint(left, right)',
        replace: ': left < right ? -1 : left > right ? 1 : 0',
      },
    ],
    tests,
  },
  {
    name: 'the evaluator orders by a locale it does not have',
    edits: [
      {
        file: evaluate,
        find: "if (Option.exists(term.collation, declared => declared._tag === 'Locale')) {",
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'text with no collation counts as placeable',
    edits: [
      {
        file: '../src/uncollated.ts',
        find: '!ordersIntrinsically(Schema.toEncoded(field.schema).ast)',
        replace: '!true',
      },
    ],
    tests,
  },
  {
    name: 'a locale collation counts as placeable',
    edits: [
      {
        file: query,
        find: 'Locale: ({ locale }) =>\n                      Option.some(',
        replace:
          'Locale: ({ locale }) =>\n                      Option.none<string>() ?? Option.some(',
      },
    ],
    tests,
  },
  {
    name: 'a body with no order counts as placeable',
    edits: [{ file: query, find: 'if (self.orderBy.length === 0) {', replace: 'if (false) {' }],
    tests,
  },
  {
    name: 'binary is not said on Postgres',
    edits: [
      {
        file: cursor,
        find: '? Option.some({ key: sql`${text} collate "C"`, value: plain })',
        replace: '? Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a uuid id is given a collation it cannot take',
    edits: [
      {
        file: cursor,
        find: ': collates\n            ? Option.some({ key: sql`${text} collate "C"`',
        replace: ': true\n            ? Option.some({ key: sql`${text} collate "C"`',
      },
    ],
    tests,
  },
  {
    name: 'a folded cursor value is compared unfolded on Postgres',
    edits: [
      {
        file: cursor,
        find: 'value: (value: unknown) => sql`lower(${plain(value)} collate "C")`,',
        replace: 'value: plain,',
      },
    ],
    tests,
  },
  {
    name: 'asciiFold is not said on SQLite',
    edits: [
      {
        file: cursor,
        find: '? Option.some({ key: sql`${read} collate nocase`, value: plain })',
        replace: '? Option.some({ key: sql`${read}`, value: plain })',
      },
    ],
    tests,
  },
  {
    name: 'SQLite is asked for a locale',
    edits: [
      {
        file: compile,
        find: "if (each._tag === 'Locale' && !isPostgresColumn(column)) {",
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a null among numbers makes them text',
    edits: [
      {
        file: '../src/uncollated.ts',
        find: 'ast.types.every(member => SchemaAST.isNull(member) || ordersIntrinsically(member)))',
        replace: 'ast.types.every(ordersIntrinsically))',
      },
    ],
    tests,
  },
]
