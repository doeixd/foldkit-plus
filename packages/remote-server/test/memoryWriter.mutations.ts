/**
 * The memory writer, each decision it makes broken in turn:
 * `pnpm mutate packages/remote-server/test/memoryWriter.mutations.ts` checks
 * that a test fails for every one.
 */
const writer = '../src/memoryWriter.ts'
const tests = [
  'packages/remote-server/test/memoryWriter.test.ts',
  'packages/remote-drizzle/test/memoryWriterParity.test.ts',
]
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: writer, find, replace }],
  tests,
})

const schemaTests = ['packages/remote-server/test/memoryWriterSchema.test.ts']

export default [
  {
    name: 'a sum out of range is the memory writer’s own error',
    edits: [
      {
        file: '../src/memoryWriter.ts',
        find: 'error.cause instanceof OutOfRangeError',
        replace: 'false',
      },
    ],
    tests: ['packages/remote-server/test/memoryWriter.test.ts'],
  },
  {
    name: 'a revision that cannot move on ends a retry the row answers',
    edits: [
      {
        file: writer,
        find: 'Effect.tap(workedOut, after => judge({ before, after })),',
        replace: 'Effect.tap(Effect.succeed(yield* workedOut), after => judge({ before, after })),',
      },
    ],
    tests: ['packages/remote-drizzle/test/torture-writers.test.ts'],
  },
  {
    name: 'a refused invariant ends a retry the row answers',
    edits: [
      {
        file: writer,
        find: 'if (!(cause instanceof QueryEvaluateError)) throw cause',
        replace: 'throw cause',
      },
    ],
    tests: ['packages/remote-drizzle/test/torture-writers.test.ts'],
  },
  {
    name: 'a field’s stored Schema refuses nothing',
    edits: [
      {
        file: '../../entity/src/entity.ts',
        find: 'Object.hasOwn(row, key) && !accepts(row[key]) ? [key] : []',
        replace: '[]',
      },
    ],
    tests: schemaTests,
  },
  {
    name: 'an update leaves a row a field’s Schema refuses',
    edits: [
      {
        file: writer,
        find: '            yield* refuseUnstorable(id, change.after, declared)\n',
        replace: '',
      },
    ],
    tests: schemaTests,
  },
  edit(
    'a link through an onDelete relation is written whatever row it points at',
    'Option.isSome(relation.onDelete) ? [{ key, target: relation.target().name }] : []',
    '[]',
  ),
  edit(
    'a new row is not there for its own link',
    '        !(target === entity.name && link.value.id === id) &&\n',
    '',
  ),
  edit(
    'a link to the id of the row written passes in another Entity',
    '!(target === entity.name && link.value.id === id)',
    '!(link.value.id === id)',
  ),
  edit(
    'an update writes a link whatever row it points at',
    '        yield* refuseGone(id, links)\n        const row = found.value',
    '        const row = found.value',
  ),
  edit(
    'an insert refuses a gone link before a taken id',
    '        if (Option.isSome(breaks)) return yield* breaks.value\n        if (Option.isSome(stored(id))) {',
    '        if (Option.isSome(breaks)) return yield* breaks.value\n        yield* refuseGone(id, links)\n        if (Option.isSome(stored(id))) {',
  ),
  edit(
    'an update ignores the revision it expects',
    '!StoredRow.same(row[expect.value.field], expect.value.revision)\n        ) {',
    'false\n        ) {',
  ),
  edit('a delete ignores the revision it expects', 'return DeleteOutcome.Moved()', '{}'),
  edit('an update ignores its when', 'if (!(yield* holds(row, when))) {', 'if (false) {'),
  edit('a delete ignores its when', 'if (!(yield* holds(row, when))) return yield* unmet(id)', ''),
  edit(
    'no invariant is judged',
    'ensures === undefined ? invariantsOf(of) : [...invariantsOf(of), ensures],',
    'ensures === undefined ? [] : [ensures],',
  ),
  edit(
    "the write's postcondition is not judged",
    'ensures === undefined ? invariantsOf(of) : [...invariantsOf(of), ensures],',
    'invariantsOf(of),',
  ),
  edit('the revision does not move', '...Object.fromEntries(on.map(field => [field, 1])) ', ''),
  edit(
    'amounts and computations read the row after the values set',
    'Write.apply(before, change,',
    'Write.apply({ ...before, ...values }, change,',
  ),
  edit(
    'a retry is never recognised',
    'holdsWritten(declared, row, written)\n            ? answer(row)',
    'false\n            ? answer(row)',
  ),
  edit(
    'an invariant reads a stored link as its ref',
    "if (typeof ref === 'string') read[key] = refParts(ref).id",
    '',
  ),
  edit(
    'a retry whose when the write made false is refused',
    '          if (retried) return answer(row)\n',
    '',
  ),
  edit(
    'a taken id is refused before an invariant the insert breaks',
    `        if (Option.isSome(breaks)) return yield* breaks.value
        if (Option.isSome(stored(id))) {
          return yield* new RemoteTaken({ message: \`\${entity.name} \${id} is already taken\` })
        }`,
    `        if (Option.isSome(stored(id))) {
          return yield* new RemoteTaken({ message: \`\${entity.name} \${id} is already taken\` })
        }
        if (Option.isSome(breaks)) return yield* breaks.value`,
  ),
  edit(
    'an update takes the id of another row from it',
    'nextId !== id && Option.isSome(stored(nextId))',
    'false',
  ),
  {
    name: 'a row given another id is kept under its old one',
    edits: [
      {
        file: '../src/index.ts',
        find: 'if (String(row.id) !== id) table(entity).delete(id)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a row given another id is answered at its old one',
    edits: [
      {
        file: '../src/index.ts',
        find: 'const id = given === undefined ? bound.id : String(given)',
        replace: 'const id = bound.id',
      },
    ],
    tests,
  },
  edit(
    'an insert over a taken id overwrites it',
    'if (Option.isSome(stored(id))) {',
    'if (false) {',
  ),
  edit(
    'a link is stored as the id it points at',
    'Option.getOrNull(Option.map(link, ref => entityKey(ref.entity, ref.id))),',
    'Option.getOrNull(Option.map(link, ref => ref.id)),',
  ),
  edit('the writer declares no revision', '    revision: revisionField,\n', ''),
  edit(
    'an update expecting none leaves the revision where it was',
    '          ...(revisionField === undefined ? [] : [revisionField]),\n        ].filter(',
    '        ].filter(',
  ),
  edit(
    'an update does not answer the revision it moved',
    '              ...(revisionField === undefined ? [] : [revisionField]),\n',
    '',
  ),
  edit(
    'a revision naming no field is taken',
    'if (revisionField !== undefined && !Object.hasOwn(entity.fields, revisionField)) {',
    'if (false) {',
  ),
]
