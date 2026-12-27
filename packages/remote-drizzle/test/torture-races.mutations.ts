/**
 * A write that trusts what it read before the other landed, for the drawn
 * interleavings to find: a delete whose statement does not ask again whether
 * something restricts it, an insert that does not ask whether its link is there,
 * a delete whose statements are not one batch, and a rule judged over a row that
 * moved since.
 * `pnpm mutate packages/remote-drizzle/test/torture-races.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/torture-races.test.ts']

export default [
  {
    name: 'a delete does not ask again what restricts it',
    edits: [
      {
        file: '../src/index.ts',
        find: '...restricted.map(({ exists }) => sql`not ${exists}`)',
        replace: '...[]',
      },
    ],
    tests,
  },
  {
    name: 'an insert does not ask again whether its link is there',
    edits: [
      {
        file: '../src/index.ts',
        find: 'into.select(insertedWhile(set, targets))',
        replace: 'into.values(set)',
      },
    ],
    tests,
  },
  {
    name: 'the statements of a delete on D1 are sent one by one',
    edits: [
      {
        file: '../src/index.ts',
        find: 'Promise.resolve(database.batch(asked.map(each => each.statement))).then(',
        replace:
          'asked.reduce(async (done: Promise<Array<any>>, each) => [...(await done), await each.statement], Promise.resolve([])).then(',
      },
    ],
    tests,
  },
  {
    name: 'a row judged in memory is not pinned to what was read',
    edits: [
      {
        file: '../src/index.ts',
        find: 'holds.push(was === null ? sql`${text} is null` : sql`${text} = ${was}`)',
        replace: 'void [was, text]',
      },
    ],
    tests,
  },
]
