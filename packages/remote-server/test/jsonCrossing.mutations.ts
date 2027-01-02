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
    'Effect.catchCause(Schema.encodeEffect(Answer)(answer), cause =>',
    'Effect.catchCause(Effect.succeed(answer), cause =>',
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
    'Effect RPC says why a read does not encode',
    wire,
    "  defect: /* @__PURE__ */ serverDefect('read'),\n",
    '',
  ),
  one(
    'Effect RPC says why a query does not encode',
    wire,
    "  defect: /* @__PURE__ */ serverDefect('query'),\n",
    '',
  ),
  one(
    'Effect RPC says why a live change does not encode',
    wire,
    "  defect: /* @__PURE__ */ serverDefect('live'),\n",
    '',
  ),
  one(
    'a reported failure stays a defect of the client',
    '../../remote/src/remote.ts',
    'defect instanceof ReportedDefect',
    'false',
  ),
  one(
    'a read is encoded in its handler too',
    server,
    'Effect.catchCauseIf(answering.FoldkitRemoteRead(payload), Cause.hasDies,',
    'Effect.catchCauseIf(Effect.tap(answering.FoldkitRemoteRead(payload), answer => Effect.orDie(Schema.encodeEffect(ReadBatchResult)(answer))), Cause.hasDies,',
  ),
]
