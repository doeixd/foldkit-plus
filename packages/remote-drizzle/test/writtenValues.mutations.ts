/**
 * A write judged by its own Entity, however it writes a value (#942), each
 * step broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/writtenValues.mutations.ts`.
 */
const drizzle = '../src/index.ts'
const server = '../../remote-server/src/index.ts'
const memory = '../../remote-server/src/memoryWriter.ts'
const written = ['packages/remote-drizzle/test/writtenValues.test.ts']
const given = ['packages/remote-drizzle/test/givenSchemas.test.ts']
const shared = ['packages/remote-drizzle/test/sharedColumn.test.ts']
const stored = ['packages/remote-drizzle/test/storedAsJudged.test.ts']
const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({ name, edits: [{ file, find, replace }], tests })

export default [
  edit(
    'only a field the binding names is judged',
    drizzle,
    'const column = binding.columns[field]\n            return column === undefined\n              ? []',
    'const column = binding.columns[field]\n            return column === undefined || !Object.hasOwn(binding.fields, field)\n              ? []',
    written,
  ),
  edit(
    'the revision is moved on and not judged',
    drizzle,
    'yield* movedOf(of, change.increments, change.assignments)',
    'yield* movedOf(of, increments, change.assignments)',
    written,
  ),
  edit(
    'a value is judged only under the name that wrote it',
    drizzle,
    'const shared = sharedMembersOf(binding)',
    'const shared: ReturnType<typeof sharedMembersOf> = []',
    written,
  ),
  edit(
    'an insert is judged as its writer was handed it, by nothing',
    drizzle,
    'yield* refuseUnstorable(of, id, setIn({ values, links }))',
    '',
    written,
  ),
  edit(
    'the memory writer judges no insert',
    memory,
    '        yield* refuseUnstorable(id, values, declared)\n',
    '',
    written,
  ),
  edit(
    'an amount or a computation is judged only under the name that wrote it',
    drizzle,
    'for (const name of storedNames.others(field)) moved[name] = value',
    'void value',
    shared,
  ),
  edit(
    'a miss is explained under the name that wrote it alone',
    drizzle,
    '{ ...after, ...throughout(fieldsIn(after, moved)) }',
    'after',
    shared,
  ),
  edit(
    'two values for one column are taken, on an insert',
    drizzle,
    '        yield* refuseUnheld(id, { values, links })\n',
    '',
    shared,
  ),
  edit(
    'two values for one column are taken, on an update',
    drizzle,
    '        yield* refuseUnheld(id, asked)\n',
    '',
    shared,
  ),
  edit(
    'a link’s id is taken however a number column reads it',
    '../src/pointsAt.ts',
    'Number.isFinite(Number(id)) && String(Number(id)) === id',
    'true',
    stored,
  ),
  edit(
    'a link’s id that is no number, spelled as JavaScript spells it, is taken',
    '../src/pointsAt.ts',
    'Number.isFinite(Number(id)) && String(Number(id)) === id',
    'String(Number(id)) === id',
    stored,
  ),
  edit(
    'a bigint column takes any spelling of a link’s id',
    '../src/pointsAt.ts',
    "!size.startsWith('int') || ",
    'true || ',
    stored,
  ),
  edit(
    'a bigint column’s id is read through a double',
    '../src/pointsAt.ts',
    "if (kind === 'number') return",
    "if (kind === 'number' || size.startsWith('int')) return",
    stored,
  ),
  edit(
    'a link to nothing is read as an id',
    drizzle,
    '        ids[name] !== null &&\n',
    '',
    stored,
  ),
  edit(
    'the memory writer judges by its own copy of the Entity',
    memory,
    'yield* writtenEntity({ entity: of, id }, entity.name)\n        const found',
    'entity\n        const found',
    stored,
  ),
  edit(
    'a write that sets and computes one column is served',
    drizzle,
    '      ...columnClashes(write, binding, revisionField),\n',
    '',
    shared,
  ),
  edit(
    'a computed member is only set',
    '../src/members.ts',
    '    ...write.assignments.map(assignment => assignment.field.key),\n    ...Match',
    '    ...Match',
    shared,
  ),
  edit(
    'the invariants are the binding’s, not the Entity’s',
    drizzle,
    'const held = DomainEntity.invariants(entity)',
    'const held = binding.invariants',
    shared,
  ),
  edit(
    'the writer judges no invariant, and says so',
    drizzle,
    '      invariants: held,',
    '      invariants: [],',
    shared,
  ),
  edit(
    'a Schema the binding was given beside the Entity’s is taken',
    drizzle,
    'binding.given[field]!.ast !== schema.ast',
    'false',
    given,
  ),
  edit(
    'a column that cannot hold the Entity’s field is taken',
    drizzle,
    'Option.toArray(columnProblem(entity.name, field, schema, column))',
    '[]',
    given,
  ),
  edit(
    'an assignment that does not compile is found at the first request',
    drizzle,
    'return Option.toArray(assignmentProblem(field.key, expr, binding, what))',
    'return []',
    given,
  ),
  edit(
    'a writer handed no Entity goes on',
    server,
    'Entity.is(context.entity) && context.entity.name === writes',
    'true',
    given,
  ),
]
