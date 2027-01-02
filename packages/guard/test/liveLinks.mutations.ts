/**
 * What a live subscriber hears of a link a write moved, each step broken in turn:
 * `pnpm mutate packages/guard/test/liveLinks.mutations.ts`.
 */
const server = '../../remote-server/src/index.ts'
const memory = '../../remote-server/src/memoryWriter.ts'
const drizzle = '../../remote-drizzle/src/index.ts'
const guard = '../src/serverMembers.ts'
const tests = ['packages/guard/test/liveLinks.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'the derived members of a row pointed at are not told of',
    server,
    'new Set([...derived, ...listed])',
    'new Set([...listed])',
  ),
  edit(
    'the lists of a row pointed at are not told of',
    server,
    'new Set([...derived, ...listed])',
    'new Set([...derived])',
  ),
  edit(
    'where a row pointed before an update is not told of',
    server,
    'changed: [...from, ...(yield* movesAfter(id))]',
    'changed: [...(yield* movesAfter(id))]',
  ),
  edit(
    'where a row points after an update is not told of',
    server,
    'changed: [...from, ...(yield* movesAfter(id))]',
    'changed: [...from]',
  ),
  edit(
    'where an inserted row points is not told of',
    server,
    'changed: yield* movesAfter(bound.id)',
    'changed: []',
  ),
  edit(
    'where a deleted row pointed is not told of',
    server,
    `                        ...from,
                        ...[...cascaded`,
    `                        ...[...cascaded`,
  ),
  edit(
    'where a row gone with it pointed is not told of',
    server,
    '...[...cascaded, ...unseen.cascaded].flatMap(goneMoves),',
    '',
  ),
  edit(
    'where a row gone unseen pointed is not told of',
    server,
    '...[...cascaded, ...unseen.cascaded].flatMap(goneMoves),',
    '...cascaded.flatMap(goneMoves),',
  ),
  edit(
    'a link cleared unseen is not told of',
    server,
    '...[...cleared, ...unseen.cleared].map(row => ({',
    '...cleared.map(row => ({',
  ),
  edit(
    'a row gone unseen is not told of',
    server,
    'deleted: unseen.cascaded.map(({ entity, id }) => ({ entity, id })),',
    'deleted: [],',
  ),
  edit(
    'the links are read as the writer may see them',
    server,
    `writer.linked !== undefined
        ? writer.linked({ id, relations: keys })
        : writer.read !== undefined`,
    'writer.read !== undefined',
  ),
  edit(
    'links unread after the write refuse it',
    server,
    `          Effect.catchCause(storedMoves(id, told, principal), cause =>
            Effect.as(Diagnostics.report(publishFailed(mutation.name, cause)), []),
          )`,
    '          storedMoves(id, told, principal)',
  ),
  edit(
    'links are read with no hub to tell',
    server,
    `              options.live === undefined
                ? Option.none()
                : Option.some(`,
    `              options.live === null
                ? Option.none()
                : Option.some(`,
  ),
  edit(
    'a row not told of keeps the rest from being told',
    server,
    `            publishing =>
              Effect.catchCause(publishing, cause =>
                Diagnostics.report(publishFailed(payload.mutation, cause)),
              ),
          )`,
    `            publishing => publishing,
          ).pipe(
            Effect.catchCause(cause =>
              Diagnostics.report(publishFailed(payload.mutation, cause)),
            ),
          )`,
  ),
  edit(
    'the rows a cascade took unseen are answered to the writer',
    drizzle,
    'cascaded: cascadedOf(true),',
    'cascaded: [...cascadedOf(true), ...cascadedOf(false)],',
  ),
  edit(
    'the rows a cascade took unseen are dropped',
    drizzle,
    'unseen: { cascaded: cascadedOf(false), cleared: clearedOf(false) },',
    'unseen: { cascaded: [], cleared: clearedOf(false) },',
  ),
  edit(
    'the links cleared unseen are dropped',
    drizzle,
    'unseen: { cascaded: cascadedOf(false), cleared: clearedOf(false) },',
    'unseen: { cascaded: cascadedOf(false), cleared: [] },',
  ),
  edit(
    'the guard hands on no links as stored',
    guard,
    '...(writer.linked === undefined ? {} : { linked: writer.linked }),',
    '',
  ),
  edit(
    'the memory writer says no links as stored',
    memory,
    'Effect.succeed(Option.map(stored(id), row => picked(row, relations))),',
    'Effect.succeed(Option.none()),',
  ),
]
