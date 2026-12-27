/**
 * Declared writes on a Drizzle table, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/writer.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/writer.test.ts']
const server = '../../remote-server/src/index.ts'
const drizzle = '../src/index.ts'

export default [
  {
    name: 'the keys the client named are not what is written',
    edits: [
      {
        file: server,
        find: 'yield* fitting(Write.bind(write, given, keys))',
        replace: 'yield* fitting(Write.bind(write, given))',
      },
    ],
    tests,
  },
  {
    name: 'a row that moved on fails instead of being refused as a conflict',
    edits: [
      { file: server, find: 'return yield* Option.isSome(expect)', replace: 'return yield* false' },
    ],
    tests,
  },
  {
    name: 'a writer for another Entity is accepted',
    edits: [
      {
        file: server,
        find: 'if (write.input.entity.name !== writer.entity) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a row is written at any revision',
    edits: [
      {
        file: drizzle,
        find: 'return and(eq(idColumn(binding), id), isSentAs(binding, field, revision), ...holding)',
        replace: 'return and(eq(idColumn(binding), id), ...holding)',
      },
    ],
    tests,
  },
  {
    name: 'the revision does not move on',
    edits: [
      {
        file: drizzle,
        find: 'onSome: ({ field }) => ({ [field]: 1 })',
        replace: 'onSome: () => ({})',
      },
    ],
    tests,
  },
  {
    name: 'an older edit moves a row back',
    edits: [{ file: drizzle, find: 'lte(revision, at)', replace: 'undefined' }],
    tests,
  },
  {
    name: 'a second change in one operation is skipped',
    edits: [{ file: drizzle, find: 'lte(revision, at)', replace: 'sql`${revision} < ${at}`' }],
    tests,
  },
  {
    name: 'the revision is not written',
    edits: [{ file: drizzle, find: '[revisionKey]: at', replace: '' }],
    tests,
  },
  {
    name: 'a table with no revision column is accepted',
    edits: [
      {
        file: drizzle,
        find: 'if (revision === undefined || revisionKey === undefined) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a relation is written as its ref, not its id',
    edits: [
      {
        file: drizzle,
        find: 'onSome: ref => ref.id',
        replace: 'onSome: ref => `${ref.entity}:${ref.id}`',
      },
    ],
    tests,
  },
  {
    name: 'a pointed relation is not answered',
    edits: [{ file: drizzle, find: '...Object.keys(links),', replace: '' }],
    tests,
  },
  {
    name: 'a create of a taken id fails with the database error',
    edits: [{ file: drizzle, find: '.onConflictDoNothing()', replace: '' }],
    tests,
  },
  {
    name: 'a delete from a moved revision succeeds',
    edits: [
      {
        file: server,
        find: 'Moved: () => Effect.fail(conflict(bound)),',
        replace: 'Moved: () => Effect.succeed(gone([])),',
      },
    ],
    tests,
  },
  {
    name: 'a delete of a row already gone fails',
    edits: [
      {
        file: server,
        find: 'Absent: () => Effect.succeed(gone([])),',
        replace: 'Absent: () => Effect.fail(conflict(bound)),',
      },
    ],
    tests,
  },
  {
    name: 'a retried guarded write conflicts with itself',
    edits: [
      {
        file: drizzle,
        find: 'row[field] === revision + 1 &&',
        replace: 'false &&',
      },
    ],
    tests,
  },
  {
    name: 'a write from further back counts as landed',
    edits: [{ file: drizzle, find: 'row[field] === revision + 1 &&', replace: '' }],
    tests,
  },
  {
    name: 'a write of other values counts as landed',
    edits: [
      {
        file: drizzle,
        find: '    Object.entries(values).every(\n      ([key, value]) => of.clocked.has(key) || StoredRow.same(row[key], value),\n    ) &&\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a guarded delete of a row already gone conflicts',
    edits: [
      {
        file: drizzle,
        find: 'if (row === undefined) return DeleteOutcome.Absent()',
        replace: 'if (row === undefined) return DeleteOutcome.Moved()',
      },
    ],
    tests,
  },
  {
    name: 'an edit the row had passed is told too',
    edits: [
      {
        file: drizzle,
        find: 'if (hub !== undefined && written.length > 0) {',
        replace: 'if (hub !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'an applied edit is not told',
    edits: [
      {
        file: drizzle,
        find: 'if (hub !== undefined && written.length > 0) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: "a failed statement sends the driver's message",
    edits: [
      {
        file: drizzle,
        find: 'Effect.mapError(cause => new RemoteServerError({ message: failed, cause })),',
        replace: 'Effect.mapError(cause => RemoteServer.tell(String(cause))),',
      },
    ],
    tests,
  },
]
