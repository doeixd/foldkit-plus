/**
 * An update told why it missed by a row that had moved since:
 * `pnpm mutate packages/remote-drizzle/test/missedWrite.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/index.ts', find, replace }],
  tests: ['packages/remote-drizzle/test/missedWrite.test.ts'],
})
const again = 'if (attempt < RETRIES) return yield* update(asked, attempt + 1)'

export default [
  edit(
    'matching values alone prove a retry',
    'const retried = agrees && !holdsWhen',
    'const retried = agrees',
  ),
  edit('any write with a precondition is Unmet', 'if (!holdsWhen)', 'if (Option.isSome(when))'),
  edit('an unexplained miss is not judged again', again, ''),
  edit(
    'it is judged again without end',
    again,
    'if (attempt < 40) return yield* update(asked, attempt + 1)',
  ),
  edit(
    'a row that keeps moving is a failure of the server',
    'if (Option.isSome(expect)) return Option.none()\n        return yield* new',
    'return yield* new',
  ),
]
