/**
 * A broken live stream's recovery, broken in turn:
 * `pnpm mutate packages/remote/test/liveRecovery.mutations.ts`.
 */
const tests = ['packages/remote/test/liveRecovery.test.ts']
const model = '../src/model.ts'
const index = '../src/index.ts'
const entry = '../src/liveEntry.ts'
const reads = '../src/liveReads.ts'
const backoff = '../src/backoff.ts'
const live = '../src/live.ts'

export default [
  {
    name: 'every event of a dying stream restarts it again',
    edits: [{ file: model, find: 'if (model.gaps.has(stream)) return model', replace: '' }],
    tests,
  },
  {
    name: 'a broken stream’s last events reset its backoff',
    edits: [
      {
        file: model,
        find: 'settled || model.gaps.has(stream)',
        replace: 'settled',
      },
    ],
    tests,
  },
  {
    name: 'an applied row event leaves the backoff where it was',
    edits: [
      {
        file: model,
        find: 'return askedAgain(capabilities, healthy(next, message.stream), [',
        replace: 'return askedAgain(capabilities, next, [',
      },
    ],
    tests,
  },
  {
    name: 'an applied list event leaves the backoff where it was',
    edits: [
      {
        file: model,
        find: "const next = applied.outcome === 'applied' ? healthy(written, message.stream) : written",
        replace: 'const next = written',
      },
    ],
    tests,
  },
  {
    name: 'a failure is recorded without its error',
    edits: [
      {
        file: model,
        find: ': broke(model, message.stream, Option.some(message.error))',
        replace: ': broke(model, message.stream, Option.none())',
      },
    ],
    tests,
  },
  {
    name: 'a new principal inherits the old one’s stream health',
    edits: [
      {
        file: model,
        find: 'refresh: { generation, requested: new Map(), started: new Map(), floor: generation },',
        replace:
          'streams: model.streams, gaps: model.gaps, refresh: { generation, requested: new Map(), started: new Map(), floor: generation },',
      },
    ],
    tests,
  },
  {
    name: 'a break does not restart the entry',
    edits: [
      {
        file: entry,
        find: '    restarts: Schema.Number,\n',
        replace: '    restarts: resumeCursor,\n',
      },
    ],
    tests,
  },
  {
    name: 'an applied event restarts the entry',
    edits: [
      {
        file: entry,
        find: '    failures: resumeCursor,\n',
        replace: '    failures: Schema.Number,\n',
      },
    ],
    tests,
  },
  {
    name: 'a restart refetches nothing',
    edits: [
      {
        file: reads,
        find: "      toMessage({ _tag: 'RefreshStarted', requests: requirements }),\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a restart leaves the gap open',
    edits: [
      {
        file: reads,
        find: "        toMessage({ _tag: 'GapCleared', stream: key }),\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the backoff does not grow',
    edits: [
      {
        file: backoff,
        find: 'Schedule.exponential(base)',
        replace: 'Schedule.exponential(base, 1)',
      },
    ],
    tests,
  },
  {
    name: 'the backoff has no ceiling',
    edits: [{ file: backoff, find: 'Duration.min(duration, limit)', replace: 'duration' }],
    tests,
  },
  {
    name: 'a restart doubles more than thirty times',
    edits: [{ file: reads, find: 'Math.min(failures - 1, 30)', replace: 'failures - 1' }],
    tests,
  },
  {
    name: 'a restart counts the current wait as already made',
    edits: [
      { file: backoff, find: 'Schedule.recurs(skipped - 1)', replace: 'Schedule.recurs(skipped)' },
    ],
    tests,
  },
  {
    name: 'a restart does not wait',
    edits: [
      {
        file: reads,
        find: 'Stream.fromEffect(Effect.flatten(wait))',
        replace: 'Stream.fromEffect(Effect.void)',
      },
    ],
    tests,
  },
  {
    name: 'the resubscribe runs beside the gap closing',
    edits: [{ file: reads, find: 'Stream.concat(live),', replace: 'Stream.merge(live),' }],
    tests,
  },
  {
    name: 'a broken stream reads as Live',
    edits: [
      {
        file: live,
        find: "? { _tag: 'Reconnecting', attempt: health.failures, error: health.error }",
        replace: "? { _tag: 'Live' }",
      },
    ],
    tests,
  },
  {
    name: 'a refusal is a break, and reconnects',
    edits: [{ file: model, find: 'message.error._tag === refusedTag', replace: 'false' }],
    tests,
  },
  {
    name: 'a refused stream reads as Live',
    edits: [
      {
        file: live,
        find: "onSome: (error): LiveStatus => ({ _tag: 'Refused', error }),",
        replace: "onSome: (): LiveStatus => ({ _tag: 'Live' }),",
      },
    ],
    tests,
  },
  {
    name: 'a refusal after a break stays a gap',
    edits: [{ file: model, find: '...clearGap(model, stream),', replace: '...model,' }],
    tests,
  },
  {
    name: 'a refusal records no diagnostic',
    edits: [
      {
        file: model,
        find: 'diagnostics: withDiagnostics(model.diagnostics, [liveRefused({ stream, error })]),',
        replace: 'diagnostics: model.diagnostics,',
      },
    ],
    tests,
  },
  {
    name: 'a repeated refusal is recorded again',
    edits: [{ file: model, find: 'if (Option.isSome(health.refused)) return model', replace: '' }],
    tests,
  },
  {
    name: 'a refused stream that works again still reads Refused',
    edits: [{ file: model, find: ' && Option.isNone(health.refused)', replace: '' }],
    tests,
  },
]
