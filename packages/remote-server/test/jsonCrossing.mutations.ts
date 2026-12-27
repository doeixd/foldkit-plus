/**
 * What crosses between a client and a server, broken in turn:
 * `pnpm mutate packages/remote-server/test/jsonCrossing.mutations.ts`.
 */
const server = '../src/index.ts'
const wire = '../../remote/src/wire.ts'
const rows = ['packages/remote-server/test/rowCrossing.test.ts']
const values = ['packages/remote-server/test/jsonCrossing.test.ts']

const one = (name: string, file: string, find: string, replace: string, tests = rows) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  one(
    'an output that does not encode fails the write',
    server,
    'Effect.as(Diagnostics.report(answerUnsent(payload.mutation, cause)), Option.none()),',
    'Effect.andThen(Diagnostics.report(answerUnsent(payload.mutation, cause)), Effect.die(cause)),',
    values,
  ),
  one(
    'a row value the wire cannot hold is sent',
    server,
    'Option.getOrElse(() => ({ entity: patch.entity, id: patch.id, values: {} }))',
    'Option.getOrElse(() => patch)',
  ),
  one('the read back is sent unasked', server, 'yield* sendable(AnswerRead, read.value)', 'read'),
  one(
    'a row crosses as it is held',
    wire,
    'writes as tagged JSON. */\n  values: rowValues,\n',
    'writes as tagged JSON. */\n  values: Schema.Record(Schema.String, Schema.Unknown),\n',
  ),
  one(
    'a live change crosses as it is held',
    wire,
    '    values: rowValues,\n',
    '    values: Schema.Record(Schema.String, Schema.Unknown),\n',
  ),
  one(
    'JSON over HTTP is sent as it is held',
    server,
    'Effect.orDie(Schema.encodeEffect(Answer)(answer))',
    'Effect.succeed(answer)',
  ),
  one(
    'JSON over HTTP is taken as it comes',
    '../../remote/src/json.ts',
    'Schema.decodeUnknownEffect(Answer)(answer.result).pipe(',
    'Effect.succeed(answer.result as A).pipe(',
  ),
  one(
    'an event stream sends a change as it is held',
    '../src/fetch.ts',
    'Stream.mapEffect(change => Effect.orDie(encodeChange(change))),',
    '',
  ),
  one(
    'the edge cache serves an answer kept in the form before',
    '../src/edgeCache.ts',
    '/${kind}/${ANSWER_FORM}/',
    '/${kind}/',
    ['packages/remote-server/test/edgeCache.test.ts'],
  ),
  one(
    'an answer that does not encode is left to its transport',
    server,
    '    Effect.as(asJson(Answer)(answer), answer)',
    '    Effect.succeed(answer)',
  ),
]
