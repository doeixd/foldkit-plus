/**
 * The Drizzle writer's hold of an update's fields to their stored Schemas
 * (#759), each step broken in turn: `pnpm mutate
 * packages/remote-drizzle/test/storedSchema.mutations.ts` checks that a test
 * fails for every one.
 */
const drizzle = '../src/index.ts'
const checks = '../src/checks.ts'
const tests = ['packages/remote-drizzle/test/storedSchema.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit('the statement holds none of it', drizzle, '          ...storable.holds,\n', ''),
  edit(
    'a value set is not judged',
    drizzle,
    'if (DomainEntity.refusedFields(binding, request.values).length > 0) holds.push(sql`false`)',
    '',
  ),
  edit(
    'a rule SQL states is not held of the moved value',
    drizzle,
    'onSome: held => holds.push(...held(moved[field] ?? column)),',
    'onSome: () => {},',
  ),
  edit(
    'a rule SQL states is held as a CHECK of the column, not of the moved value',
    checks,
    'fieldRules(ast, column, dialect, value).parts',
    'fieldRules(ast, column, dialect).parts',
  ),
  edit(
    'a rule held in memory lets a refused row land',
    drizzle,
    '      if (refused.length > 0) holds.push(sql`false`)\n      else\n',
    '      if (refused.length > 0) {\n      } else\n',
  ),
  edit(
    'a miss is never explained by a field’s Schema',
    drizzle,
    '          yield* refuseUnstorable(id, after)\n',
    '',
  ),
  edit(
    'a miss judges no field',
    drizzle,
    'fieldsIn(after, Object.keys(storedRules))',
    'fieldsIn(after, [])',
  ),
  edit(
    'a miss judges no field the write leaves alone',
    drizzle,
    '            ...Object.keys(storedRules),\n',
    '',
  ),
  edit(
    'the statement holds no field the write leaves alone',
    drizzle,
    'if (Object.hasOwn(request.values, field)) continue',
    'if (Object.hasOwn(request.values, field) || !Object.hasOwn(moved, field)) continue',
  ),
  {
    name: 'a row judged in memory is not pinned to what was read',
    edits: [
      {
        file: drizzle,
        find: 'holds.push(held === null ? isNull(column) : eq(column, held))',
        replace: 'void held',
      },
    ],
    tests,
    survives:
      'Only a write landing between the read and the statement shows it, and these tests run one write at a time; the pin is what keeps that race from storing a value judged over an older row.',
  },
]
