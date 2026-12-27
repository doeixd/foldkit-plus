/**
 * Pages over ids their column finds equal, each part that tells them apart taken out in turn:
 * `pnpm mutate packages/remote-drizzle/test/foldedPages.mutations.ts`.
 */
const edit = (name: string, file: string, find: string, replace: string, test = 'foldedPages') => ({
  name,
  edits: [{ file, find, replace }],
  tests: [`packages/remote-drizzle/test/${test}.test.ts`],
})
const cursor = '../src/cursor.ts'
const index = '../src/index.ts'
const plans = '../src/plans.ts'

export default [
  edit('ids are not told apart', cursor, '{ ...term, apart: true }', 'term'),
  edit(
    'the order leaves ids tied',
    cursor,
    'return [placed, ...Option.toArray(lettersOf(term)).map(({ key }) => sql`${key} ${direction}`)]',
    'return [placed]',
  ),
  edit(
    'a page passes over the id tied with its cursor',
    cursor,
    'or(compared(past), past(key, letters(held)))',
    'compared(past)',
  ),
  edit(
    'the keys after the id are compared beside an id tied with it',
    cursor,
    'and(equal, eq(key, letters(held)))!',
    'equal',
  ),
  edit(
    'a later page reads every row before it',
    cursor,
    'and(compared(from), or(compared(past), past(key, letters(held))))!',
    'or(compared(past), and(compared(eq), past(key, letters(held))))!',
  ),
  edit(
    'a column that holds no null is asked for them',
    cursor,
    'const nullable = !(is(key, Column) && key.notNull)',
    'const nullable = true',
  ),
  edit('a number is ordered twice', cursor, "columnKind(term.key) !== 'Value'", 'true', 'cursor'),
  edit(
    'an id by letter already is ordered twice',
    cursor,
    "terms.some(term => term.key === id && term.collation?._tag === 'Binary')",
    'terms.length === 0',
    'cursor',
  ),
  {
    // On both sides: a collation said on one is the comparison's.
    name: 'SQLite finds a child again by an id tied with it',
    edits: [
      {
        file: index,
        find: '${targetId}, ${letters(targetId)} from ${each}',
        replace: '${targetId} from ${each}',
      },
      {
        file: index,
        find: '${targetId}, ${letters(targetId)}) in ${kept}`',
        replace: '${targetId}) in ${kept}`',
      },
    ],
    tests: ['packages/remote-drizzle/test/foldedPages.test.ts'],
  },
  edit(
    'SQLite keeps a child tied with one of the first',
    index,
    'and (${targetId}, ${letters(targetId)}) in (${first(sql`${targetId}, ${letters(targetId)}`)})',
    'and ${targetId} in (${first(sql`${targetId}`)})',
  ),
  edit(
    'Postgres is said to sort for the letters of a type of its own',
    plans,
    '(?:\\(\\((\\S+)\\)::text\\)|(\\S+))',
    '(?:(\\0)|(\\S+))',
  ),
  edit('Postgres is said to sort for the letters of citext', plans, '(?: USING [<>])?', ''),
  edit('SQLite is said to sort for the letters', plans, '!(lettersAlone &&', '!(false &&'),
  edit(
    'Postgres is said to sort for the letters',
    plans,
    'return !(letters !== null && plan[at + 2]?.endsWith(` ${letters[1] ?? letters[2]}`))',
    'return true',
  ),
  edit(
    'Postgres is not said to sort ids no index orders',
    plans,
    'return !(letters !== null && plan[at + 2]?.endsWith(` ${letters[1] ?? letters[2]}`))',
    'return false',
    'plans',
  ),
  {
    name: 'a body that folds the id ends on it',
    edits: [
      {
        file: '../../entity/src/expr/query.ts',
        find: "!Option.exists(each.collation, ({ _tag }) => _tag === 'AsciiFold') &&",
        replace: '',
      },
    ],
    tests: ['packages/entity/test/expr.test.ts'],
  },
]
