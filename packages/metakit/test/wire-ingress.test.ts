/**
 * Outside data has one way in (`src/wireTake.ts`): a decoder reads a bounded
 * plain copy, never what it was handed (rule 35, rows 298 and 302). One list of
 * decoders runs against one list of hostile inputs, and every module of `src`
 * that decodes or parses is either one of them or says why what it reads is
 * not outside data; one that is neither fails.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { Cause, Duration, Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Address from '../src/address.js'
import * as Artifact from '../src/artifact.js'
import { takeArtifact } from '../src/artifactWire.js'
import { fingerprintOf } from '../src/bundle.js'
import { parseUnits } from '../src/domain/fixed.js'
import { EvidenceStore, keep, outputDigest, recall, resolveKept } from '../src/evidenceStore.js'
import * as Expr from '../src/expr.js'
import * as History from '../src/history.js'
import { takeHistory, takeHistoryText } from '../src/historyTake.js'
import { FORMAT } from '../src/historyTypes.js'
import * as Journal from '../src/journal.js'
import { decodeBatchRequest, decodeBatchResponse } from '../src/hostBatch.js'
import { jsHost } from '../src/hostJs.js'
import { decodeWireValue, encodeWireValue } from '../src/hostWire.js'
import * as Key from '../src/key.js'
import { safeIntK3 as profile } from '../src/languageReadiness.js'
import * as Kit from '../src/kit.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Text from '../src/domain/text.js'
import * as Tooling from '../src/tooling.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'
import { HOST_ANSWER_LIMITS, KEPT_ENTRY_LIMITS, MANIFEST_LIMITS } from '../src/wireLimits.js'
import { openTaken, takeWire } from '../src/wireTake.js'

type Outcome =
  | { readonly _tag: 'Accepted'; readonly value: unknown }
  | { readonly _tag: 'Refused'; readonly why: string }

const refused = (why: unknown): Outcome => ({
  _tag: 'Refused',
  why:
    typeof why === 'object' && why !== null && 'detail' in why
      ? `${String(why)}: ${String(why.detail)}`
      : String(why),
})
const accepted = (value: unknown): Outcome => ({ _tag: 'Accepted', value })

/** What `effect` gives; a defect is thrown, so a crash fails the test that met it. */
const ran = (effect: Effect.Effect<unknown, unknown>): Outcome =>
  Exit.match(Effect.runSyncExit(effect), {
    onSuccess: accepted,
    onFailure: cause => {
      if (Cause.hasDies(cause)) throw Cause.squash(cause)
      return refused(Cause.squash(cause))
    },
  })
const gave = (result: Result.Result<unknown, unknown>): Outcome =>
  Result.match(result, { onSuccess: accepted, onFailure: refused })

const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

// ---------------------------------------------------------------------------
// Fixtures: one honest input per decoder.
// ---------------------------------------------------------------------------

const State = Schema.Struct({ a: Schema.Int, b: Schema.Int, tag: Schema.Literals(['x', 'y']) })
const Input = Schema.Struct({ d: Schema.Int })
const Step = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [
    Transition.set(state.a, input.d),
    Transition.set(state.b, Num.add(state.b, input.d)),
  ],
  emits: ({ state, input }) => [
    Transition.emit('E', { p: state.a, q: Expr.match(state.tag, { x: input.d, y: state.b }) }),
  ],
})
const env = { state: State, input: Input, supplied: Schema.Struct({}) }
const bundle = Effect.runSync(Artifact.encodeTransitionBundle(Step, { profile }))
const Slice = { state: State }
const expr = Expr.in(Slice, ({ state }) => Num.add(state.a, state.b))
const artifact = Effect.runSync(Artifact.encodeExpr(expr))
const ofValue = Path.from(Schema.Struct(Slice)).state
const valueArtifact = Effect.runSync(Artifact.encodeExpr(Num.add(ofValue.a, ofValue.b)))
const batch = (program: unknown, d = 5) => ({
  version: 1,
  identity: 'i',
  program,
  calls: [
    {
      id: 'c',
      call: { _tag: 'Step', state: { a: 1, b: 2, tag: 'x' }, input: { d }, supplied: {} },
    },
  ],
})
const response = {
  _tag: 'Loaded',
  version: 1,
  answers: [{ id: 'c', answer: { _tag: 'Value', value: { n: [1, 'x', null] } } }],
}
const manifest = json(
  Effect.runSync(
    Tooling.manifest([Tooling.Definition.transition(Kit.refs('bank', { Step }).Step)]),
  ),
) as {
  readonly definitions: ReadonlyArray<{
    readonly hash: string
    readonly canonical: { readonly executable: string; readonly nodes: ReadonlyArray<string> }
  }>
  readonly names: ReadonlyArray<readonly [string, string]>
  readonly unhashable: ReadonlyArray<unknown>
}

const StockKey = Schema.Struct({
  site: Text.wellFormed,
  at: Schema.Tuple([Schema.Int, Schema.Int]),
})
const stock = { site: 'boston', at: [3, 4] }
const Qty = Address.define('stock', StockKey, 'qty')

const Bank = Machine.make({ state: State, transitions: { Step } })
const authored = History.author(Bank, { a: 1, b: 2, tag: 'x' })
  .send(Bank.transitions.Step, { d: 5 }, History.Expect.admitted())
  .done()
const hostAnswer = {
  _tag: 'Admitted',
  next: { a: 5, b: 7, tag: 'x' },
  emitted: [{ _tag: 'E', p: 5, q: 5 }],
}
const history = json(JSON.parse(Effect.runSync(History.encode(Bank, authored))))
const TEXT_LIMITS = { maxBytes: 1_000_000, maxDepth: 64 }
const log = JSON.parse(
  Effect.runSync(
    Effect.gen(function* () {
      const stream = Journal.stream('s')
      yield* Journal.open(stream, Bank, { a: 1, b: 2, tag: 'x' })
      yield* Journal.append(stream, Bank, { _tag: 'Step', input: { d: 5 } })
      const store = yield* Journal.JournalStore
      return Journal.encode(yield* store.read(stream))
    }).pipe(Effect.provide(Journal.memoryStore)),
  ),
)
const pending = [{ id: 'i', command: { _tag: 'Sent', arm: 'Step', input: { d: 5 }, supplied: {} } }]
const throughHost = (answer: unknown): Outcome => {
  const host: History.Host = {
    name: 'stranger',
    fidelity: 'full',
    target: Option.none(),
    // cast: a stranger's answer is whatever it is.
    run: () => Effect.succeed(answer as History.HostAnswer),
  }
  const { run } = Effect.runSync(
    History.verify(Bank, authored, History.fromHost(host), {
      budget: { steps: 50, evaluations: 50 },
    }),
  )
  return run._tag === 'Failed' ? refused(run.reason) : accepted(run)
}

const Kept = Schema.Struct({ x: Schema.Int, rest: Schema.Unknown })
const keptValue = { x: 7, rest: [1, { y: 'z' }] }
const keptKey = `ev:sha256:${'1'.repeat(64)}` as Artifact.EvidenceKey
const keptEntry = {
  key: keptKey,
  outputHash: Effect.runSync(outputDigest(Kept, keptValue)),
  value: keptValue,
}
const withKept = <A, E>(text: string, read: Effect.Effect<A, E, EvidenceStore>) =>
  Effect.gen(function* () {
    const store = yield* EvidenceStore
    yield* store.set(keptKey, text)
    return yield* read
  }).pipe(Effect.provide(EvidenceStore.layerMemory))

interface Decoder {
  readonly module: string
  readonly honest: unknown
  readonly decode: (raw: unknown) => Outcome
  /** What it reads: a value that may be live, or text it parses itself. */
  readonly takes: 'value' | 'text'
}

/** Every decoder of outside data that reads through `takeWire`. */
const DECODERS: Readonly<Record<string, Decoder>> = {
  'Artifact.decodeExpr': {
    module: 'artifactDecode.ts',
    honest: json(artifact),
    decode: raw =>
      ran(
        Artifact.decodeExpr(raw, { env: Slice, result: Schema.Int }).pipe(
          Effect.flatMap(Artifact.encodeExpr),
        ),
      ),
    takes: 'value',
  },
  'Artifact.decodeForSchema': {
    module: 'artifactDecode.ts',
    honest: json(valueArtifact),
    decode: raw =>
      ran(
        Artifact.decodeForSchema(raw, { schema: Schema.Struct(Slice), result: Schema.Int }).pipe(
          Effect.flatMap(Artifact.encodeExpr),
        ),
      ),
    takes: 'value',
  },
  'Artifact.decodeBundle': {
    module: 'bundleCheck.ts',
    honest: json(bundle),
    decode: raw => ran(Artifact.decodeBundle(raw, { env, profile })),
    takes: 'value',
  },
  'Artifact.decodeLoadable': {
    module: 'bundleCheck.ts',
    honest: json(bundle),
    decode: raw =>
      ran(Artifact.decodeLoadable(raw, { env, profile }).pipe(Effect.map(({ bundle: b }) => b))),
    takes: 'value',
  },
  'Artifact.decodeValue': {
    module: 'artifactValue.ts',
    honest: { _tag: 'Step', input: { d: 5 } },
    decode: raw => ran(Artifact.decodeValue(raw, { schema: Machine.messages(Bank) })),
    takes: 'value',
  },
  'jsHost.runWireBatch': {
    module: 'hostBatch.ts',
    honest: json(batch(bundle)),
    decode: raw => {
      const out = ran(jsHost().runWireBatch(raw))
      const answer = out._tag === 'Accepted' ? (out.value as { readonly _tag: string }) : undefined
      return answer?._tag === 'Unloadable' ? refused(JSON.stringify(answer)) : out
    },
    takes: 'value',
  },
  decodeBatchResponse: {
    module: 'hostBatch.ts',
    honest: response,
    decode: raw => ran(decodeBatchResponse(raw)),
    takes: 'value',
  },
  decodeWireValue: {
    module: 'hostWire.ts',
    honest: Result.getOrThrow(encodeWireValue({ n: [1, Option.some(2n)], s: new Set(['a']) })),
    decode: raw => gave(decodeWireValue(raw)),
    takes: 'value',
  },
  'Tooling.decodeManifest': {
    module: 'toolingDiff.ts',
    honest: manifest,
    decode: raw => ran(Tooling.decodeManifest(raw)),
    takes: 'value',
  },
  'History.fromHost': {
    module: 'historyRunner.ts',
    honest: hostAnswer,
    decode: throughHost,
    takes: 'value',
  },
  'History.schema': {
    module: 'historyCodec.ts',
    honest: history,
    decode: raw => gave(Schema.decodeUnknownResult(History.schema(Bank))(raw)),
    takes: 'value',
  },
  'History.decode': {
    module: 'historyCodec.ts',
    honest: history,
    decode: text => ran(History.decode(Bank, text as string, TEXT_LIMITS)),
    takes: 'text',
  },
  'Journal.restore': {
    module: 'journalCodec.ts',
    honest: log,
    decode: text => ran(Journal.restore(text as string, TEXT_LIMITS)),
    takes: 'text',
  },
  'Journal.decodePending': {
    module: 'journalPending.ts',
    honest: pending,
    decode: text => ran(Journal.decodePending(Bank, text as string, TEXT_LIMITS)),
    takes: 'text',
  },
  'Key.decodeJson': {
    module: 'keyCodec.ts',
    honest: stock,
    decode: raw => gave(Key.decodeJson(StockKey)(raw)),
    takes: 'value',
  },
  'Key.decodeSegments': {
    module: 'keyCodec.ts',
    honest: ['boston', '3', '4'],
    // cast: a caller's list may be anything at run time.
    decode: raw => gave(Key.decodeSegments(StockKey)(raw as ReadonlyArray<string>)),
    takes: 'value',
  },
  'Address.decodeSegments': {
    module: 'address.ts',
    honest: ['stock', 'boston', '3', '4', 'qty'],
    decode: raw =>
      // cast: a caller's list may be anything at run time.
      gave(Result.map(Address.decodeSegments(Qty)(raw as ReadonlyArray<string>), Address.text)),
    takes: 'value',
  },
  'Key.decode': {
    module: 'keyCodec.ts',
    honest: { at: [3, 4], site: 'boston' },
    decode: text => gave(Key.decode(StockKey)(text as string)),
    takes: 'text',
  },
  'Address.decode': {
    module: 'address.ts',
    honest: ['stock', { key: { at: [3, 4], site: 'boston' } }, 'qty'],
    decode: text => gave(Result.map(Address.decode(Qty)(text as string), Address.text)),
    takes: 'text',
  },
  resolveKept: {
    module: 'evidenceStore.ts',
    honest: keptEntry,
    decode: text => {
      const compute = Effect.fail('recomputed')
      const out = ran(
        withKept(text as string, resolveKept({ key: keptKey, schema: Kept, compute })),
      )
      return out
    },
    takes: 'text',
  },
  recall: {
    module: 'evidenceStore.ts',
    honest: keptEntry,
    decode: text =>
      Option.match(
        Effect.runSync(
          withKept(
            text as string,
            Effect.flatMap(EvidenceStore, store => recall(store, keptKey, Kept)),
          ),
        ),
        { onNone: () => refused('not there'), onSome: accepted },
      ),
    takes: 'text',
  },
}

/** Modules that decode or parse something else, and what it is. */
const INSIDE: Readonly<Record<string, string>> = {
  'artifactTable.ts': 'parses the canonical text it has just written',
  'checkOf.ts': 'builds a check of a Schema; its value is read by the copy that asks it',
  'conformanceLowerings.ts': "a test kit's reading of a database's own answer",
  'conformanceValues.ts': "a test kit's samples of a Schema",
  'domain/id.ts': "`Id.value` states a caller's own value and throws",
  'exprRefine.ts': 'names a decoder in its documentation alone',
  'fnGuardedCall.ts': "a function's own arguments, thrown for as a call is",
  'fnRun.ts': "a function's own arguments",
  'historyEntryDecode.ts': 'what historyCodec.ts and journalCodec.ts have parsed',
  'historyTake.ts': "the way in of a history's and a journal's text, by takeWire",
  'historySchema.ts': 'names a decoder in its documentation alone',
  'historyMember.ts':
    'what historyCodec.ts and journalCodec.ts have taken, read as each member of a union',
  'historyHidden.ts': 'what historyCodec.ts and historyRunner.ts have taken',
  'historySnapshot.ts': 'a state this copy recorded',
  'historyValueCodec.ts': 'what historyCodec.ts and historyRunner.ts have taken',
  'historyWitness.ts': 'path keys it wrote itself',
  'historyRunnerInput.ts': "a runner's reason, from a copy made once, its depth bounded",
  'keptDistinct.ts': 'keys it wrote itself',
  'keyedTerms.ts': 'keys it wrote itself',
  'machineStart.ts': 'a copy the machine made of a state',
  'operationKind.ts': "an operation's own arguments and answer",
  'ops/arrKeyed.ts': "builds a fold's reader of rows",
  'path.ts': 'names a decoder in its documentation alone',
  'prove/fn.ts': 'witness values the prover built',
  'prove/witness.ts': 'witness values the prover built',
  'schemaRebuild.ts': 'builds the reader of a payload already decoded',
  'syntax.ts': 'what it has just encoded',
  'toolingCliFs.ts':
    'files, with their own bounds on bytes and depth; decodeManifest reads what it parses',
  'transitionObservePrepare.ts': 'names a parser in its documentation alone',
  'wholeCheck.ts': 'builds a check of a whole value; a copy is what it is given',
  'wireTake.ts': 'the way in',
  'storesExactly.ts': 'a value a step is about to write, for the prover and the checker',
  'hostJs.ts': 'the JSON of what it has just encoded; its program is read by bundleCheck.ts',
}

describe('every module that decodes is one way in, or says why not', () => {
  const src = new URL('../src/', import.meta.url)
  const decoding = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts'))
    .filter(file =>
      /decodeUnknown|JSON\.parse|fromJsonString/.test(readFileSync(new URL(file, src), 'utf8')),
    )

  it('lists every one of them, and none that is gone', () => {
    const listed = new Set([
      ...Object.values(DECODERS).map(({ module }) => module),
      ...Object.keys(INSIDE),
    ])
    expect(decoding.filter(file => !listed.has(file))).toEqual([])
    expect([...listed].filter(file => !decoding.includes(file))).toEqual([])
  })

  it('gives each listed decoder the copy alone', () => {
    for (const { module } of Object.values(DECODERS)) {
      const text = readFileSync(new URL(module, src), 'utf8')
      expect([
        module,
        /openTaken|takeSegments|withBatchBounds|takeText|takeHistory/.test(text),
      ]).toEqual([module, true])
    }
  })
})

// ---------------------------------------------------------------------------
// Hostile inputs, made from each decoder's honest one.
// ---------------------------------------------------------------------------

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** `value` with each field and element read through a getter that tells the truth once. */
const truthfulOnce = (value: unknown): unknown => {
  if (!isObject(value)) return value
  const out: object = Array.isArray(value) ? [] : {}
  for (const key of Object.keys(value)) {
    let reads = 0
    const held = truthfulOnce(value[key])
    Object.defineProperty(out, key, {
      enumerable: true,
      configurable: true,
      get: () => (reads++ === 0 ? held : Symbol('a second reading')),
    })
  }
  return out
}

/** The paths of every leaf of `value`. */
const leaves = (value: unknown, at: ReadonlyArray<string> = []): Array<ReadonlyArray<string>> =>
  isObject(value) ? Object.keys(value).flatMap(key => leaves(value[key], [...at, key])) : [at]

/** `value` with what `make` gives at `path`. */
const placed = (value: unknown, path: ReadonlyArray<string>, make: () => unknown): unknown => {
  if (path.length === 0) return make()
  const out = (Array.isArray(value) ? [...value] : { ...(value as object) }) as Record<
    string,
    unknown
  >
  out[path[0]!] = placed(out[path[0]!], path.slice(1), make)
  return out
}

const DEEP = 10_000
const deepText = '['.repeat(DEEP) + ']'.repeat(DEEP)
const doubled = (): unknown => {
  let out: unknown = [0]
  for (let i = 0; i < 60; i++) out = [out, out]
  return out
}
const cyclic = (): unknown => {
  const out: Record<string, unknown> = {}
  out['self'] = out
  return out
}
const revoked = (): unknown => {
  const { proxy, revoke } = Proxy.revocable({}, {})
  revoke()
  return proxy
}

/** What stands at a leaf, or for the whole input, that no JSON text gives. */
const LIVE: Readonly<Record<string, () => unknown>> = {
  'a value that holds itself': cyclic,
  'one object standing for 2^60 values': doubled,
  'a revoked proxy': revoked,
  'a function': () => () => 1,
  'a symbol': () => Symbol('s'),
  'a bigint': () => 1n,
  'an instance of a class': () =>
    new (class Held {
      x = 1
    })(),
  'a list of a subclass': () => new (class Held extends Array<unknown> {})(),
  'a date': () => new Date(0),
  'nothing, as undefined': () => undefined,
  'a number JSON cannot write': () => Number.NaN,
  'a record with a field under a symbol': () => ({ [Symbol('s')]: 1 }),
  'a record with a hidden field': () => Object.defineProperty({}, 'hidden', { value: 1 }),
  'a list with a field of its own': () => Object.assign([], { extra: 1 }),
  'a list with a hole': () => new Array<unknown>(1),
}

const values = Object.entries(DECODERS).filter(([, { takes }]) => takes === 'value')
const all = Object.entries(DECODERS)
const written = ({ takes }: Decoder, value: unknown): unknown =>
  takes === 'text' ? JSON.stringify(value) : value

describe('every decoder, against every hostile input', () => {
  it.each(all)('%s takes its honest input', (_, decoder) => {
    expect(decoder.decode(written(decoder, decoder.honest))).toMatchObject({ _tag: 'Accepted' })
  })

  it.each(values)('%s reads each field once, and decodes what it read', (_, decoder) => {
    expect(decoder.decode(truthfulOnce(decoder.honest))).toEqual(decoder.decode(decoder.honest))
  })

  it.each(all)('%s refuses JSON nested 10,000 deep, wherever it is', (_, decoder) => {
    for (const path of [[], ...leaves(decoder.honest)]) {
      const mark = '@deep@'
      const text = JSON.stringify(placed(decoder.honest, path, () => mark)).replace(
        `"${mark}"`,
        deepText,
      )
      const got = decoder.decode(decoder.takes === 'text' ? text : JSON.parse(text))
      expect([path, got._tag]).toEqual([path, 'Refused'])
    }
  })

  it.each(values)('%s refuses a getter that throws, wherever it is', (_, decoder) => {
    for (const path of leaves(decoder.honest)) {
      const trapped = placed(decoder.honest, path.slice(0, -1), () => {
        const holder = path
          .slice(0, -1)
          .reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], decoder.honest)
        return Object.defineProperty(
          Array.isArray(holder) ? [...holder] : { ...(holder as object) },
          path.at(-1)!,
          {
            enumerable: true,
            get: () => {
              throw new Error('read')
            },
          },
        )
      })
      expect([path, decoder.decode(trapped)._tag]).toEqual([path, 'Refused'])
    }
  })

  it.each(values.flatMap(([name]) => Object.keys(LIVE).map(kind => [name, kind] as const)))(
    '%s refuses %s, wherever it is',
    (name, kind) => {
      const decoder = DECODERS[name]!
      for (const path of [[], ...leaves(decoder.honest)]) {
        expect([path, decoder.decode(placed(decoder.honest, path, LIVE[kind]!))._tag]).toEqual([
          path,
          'Refused',
        ])
      }
    },
  )

  it.each(all)('%s refuses an extra field at its root', (_, decoder) => {
    const { honest } = decoder
    const extra = Array.isArray(honest) ? [...honest, 'extra'] : { ...(honest as object), extra: 1 }
    // A record has whatever fields its sender gave it.
    if (_ === 'decodeWireValue') return
    expect(decoder.decode(written(decoder, extra))._tag).toBe('Refused')
  })
})

// ---------------------------------------------------------------------------
// The way in itself.
// ---------------------------------------------------------------------------

describe('takeWire', () => {
  const limits = { maxDepth: 2, maxValues: 6, maxString: 3 }
  const take = (raw: unknown) => {
    const got = takeWire(raw, limits)
    return 'taken' in got ? openTaken(got.taken) : got.refusal
  }

  it('takes what is at each limit and refuses what is one past it', () => {
    expect(take([[[]]])).toEqual([[[]]])
    expect(take([[[[]]]])).toEqual({ kind: 'maxDepth', limit: 2, actual: 3 })
    expect(take([1, 2, 3, 4, 5])).toEqual([1, 2, 3, 4, 5])
    expect(take([1, 2, 3, 4, 5, 6])).toEqual({ kind: 'maxValues', limit: 6, actual: 7 })
    expect(take({ a: 1, b: 2 })).toEqual({ a: 1, b: 2 })
    expect(take({ a: 1, b: 2, c: 3 })).toMatchObject({ kind: 'maxValues', limit: 6 })
    expect(take('abc')).toBe('abc')
    expect(take('abcd')).toEqual({ kind: 'maxString', limit: 3, actual: 4 })
    expect(take({ abcd: 1 })).toEqual({ kind: 'maxString', limit: 3, actual: 4 })
  })

  it('counts an object met again as often as it stands', () => {
    const two = [1]
    expect(take([two, two])).toEqual([[1], [1]])
    expect(take([two, two, two])).toMatchObject({ kind: 'maxValues', limit: 6 })
    // It is within the depth where it first stands, and what it holds is past it where it stands again.
    const deep = [[]]
    expect(take([deep, [deep]])).toEqual({ kind: 'maxDepth', limit: 2, actual: 3 })
  })

  it('takes nothing JSON cannot write, at the root or below it', () => {
    for (const value of [() => 0, Symbol('a'), 1n, undefined, Number.NaN, Infinity]) {
      expect(take(value)).toEqual({ kind: 'non-plain' })
      expect(take([value])).toEqual({ kind: 'non-plain' })
    }
  })

  it('refuses a list by its length before it reads one element', () => {
    let reads = 0
    const list = new Proxy([] as Array<unknown>, {
      get: (_, key) => (key === 'length' ? 1_000_000 : reads++),
    })
    expect(take(list)).toMatchObject({ kind: 'maxValues' })
    expect(reads).toBe(0)
  })

  it('keeps `__proto__` as a field, and a lone surrogate as it is', () => {
    const got = takeWire(JSON.parse('{"__proto__":{"a":"\\ud800"}}'), {
      ...limits,
      maxString: 9,
    })
    const copy = 'taken' in got ? openTaken(got.taken) : undefined
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype)
    expect(JSON.stringify(copy)).toBe('{"__proto__":{"a":"\\ud800"}}')
  })

  it('opens only what it took', () => {
    const got = takeWire([1], limits)
    if (!('taken' in got)) throw new Error('not taken')
    // cast: what a forger writes for a `Taken`.
    const forged = { ...got.taken } as typeof got.taken
    expect(() => openTaken(forged)).toThrow(/did not take/)
  })
})

// ---------------------------------------------------------------------------
// The limits each format states, at their edges.
// ---------------------------------------------------------------------------

/** `inner` inside `levels` lists. */
const nested = (levels: number, inner: unknown = 0): unknown => {
  let out = inner
  for (let i = 0; i < levels; i++) out = [out]
  return out
}
const whyOf = (outcome: Outcome): string => (outcome._tag === 'Refused' ? outcome.why : 'accepted')

describe('the limits a caller does not state', () => {
  it('a key: four levels and 4 times its values and 64 past its own', () => {
    // { site, at: [_, _] }: levels 2, values 1 + 2 + 1 + 1 + 1 + 1 = 7.
    const why = (raw: unknown) => whyOf(gave(Key.decodeJson(StockKey)(raw)))
    expect(why(nested(7))).not.toContain('maxDepth')
    expect(why(nested(8))).toContain('7 exceeds maxDepth 6')
    expect(why(Array.from({ length: 91 }, () => 0))).not.toContain('maxValues')
    expect(why(Array.from({ length: 92 }, () => 0))).toContain('93 exceeds maxValues 92')
  })

  it('segments: 64 past the count, so a refusal still says how many it was given', () => {
    const why = (n: number) =>
      whyOf(gave(Key.decodeSegments(StockKey)(Array.from({ length: n }, () => '1'))))
    expect(why(67)).toContain('a key of 3 segments, given 67')
    expect(why(68)).toContain('maxValues')
    expect(whyOf(gave(Key.decodeSegments(StockKey)(JSON.parse('["1",2,"3"]'))))).toContain(
      'not a list of text segments',
    )
  })

  it('a history: as deep as its encoder writes, and a count only where a program holds it', () => {
    const holding = (x: unknown) => ({ format: FORMAT, x })
    const list = (size: number) => Array.from({ length: size }, () => 0)
    const live = (x: unknown) => whyOf(gave(takeHistory(holding(x))))
    const limits = { maxBytes: 10_000_000, maxDepth: 1_000 }
    const text = (x: unknown) => whyOf(gave(takeHistoryText(JSON.stringify(holding(x)), limits)))
    for (const why of [live, text]) {
      expect(why(nested(128))).toBe('accepted')
      expect(why(nested(129))).toMatch(/exceeds maxDepth/)
    }
    // The root, two keys, the format and the list are five more.
    expect(live(list(999_995))).toBe('accepted')
    expect(live(list(999_996))).toContain('1000001 exceeds maxValues 1000000')
    expect(text(list(1_000_001))).toBe('accepted')
    // Three values of a million entries are copied, 5.6 s alone on a laptop, past the default limit of 5 s.
  }, 30_000)

  it('a manifest', () => {
    const { maxDepth, maxValues, maxString } = MANIFEST_LIMITS
    const why = (unhashable: unknown) =>
      whyOf(ran(Tooling.decodeManifest({ ...manifest, unhashable })))
    expect(why(nested(maxDepth))).not.toContain('maxDepth')
    expect(why(nested(maxDepth + 1))).toContain('maxDepth')
    expect(why(Array.from({ length: maxValues / 2 }, () => 0))).not.toContain('maxValues')
    expect(why(Array.from({ length: maxValues }, () => 0))).toContain('maxValues')
    const note = (length: number) => [{ name: 'n', reason: 'leaf', detail: 'x'.repeat(length) }]
    expect(why(note(maxString))).not.toContain('maxString')
    expect(why(note(maxString + 1))).toContain('maxString')
  })

  it('an artifact: 32 values for each node, 80 characters, its depth from inside a node', () => {
    const limits = { maxDepth: 2, maxNodes: 20, maxStringLength: 10 }
    const why = (raw: unknown) => whyOf(ran(takeArtifact(raw, limits)))
    const kind = (raw: unknown) => {
      const failed = Effect.runSync(Effect.flip(takeArtifact(raw, limits)))
      return failed._tag === 'ArtifactLimitError' ? failed.kind : failed._tag
    }
    expect(why(Array.from({ length: 639 }, () => 0))).toBe('accepted')
    expect(kind(Array.from({ length: 640 }, () => 0))).toBe('nodes')
    expect(why('x'.repeat(80))).toBe('accepted')
    expect(kind('x'.repeat(81))).toBe('string')
    expect(why(nested(6))).toBe('accepted')
    expect(kind(nested(7))).toBe('depth')
  })

  it('a batch: 16 values for each node, 256 characters, 6 levels of envelope', () => {
    const limits = { maxDepth: 2, maxNodes: 4, maxStringLength: 10 }
    const why = (program: unknown) =>
      whyOf(
        ran(
          decodeBatchRequest(
            Schema.Unknown,
            { version: 1, identity: 'i', program, calls: [] },
            limits,
          ),
        ),
      )
    // The envelope is nine values: itself, four keys, and four values.
    expect(why(Array.from({ length: 55 }, () => 0))).toBe('accepted')
    expect(why(Array.from({ length: 56 }, () => 0))).toContain('exceeds maxValues 64')
    expect(why('x'.repeat(256))).toBe('accepted')
    expect(why('x'.repeat(257))).toContain('exceeds maxString 256')
    expect(why(nested(8))).toBe('accepted')
    expect(why(nested(9))).toContain('exceeds maxDepth 8')
  })

  it('a wire value: whatever its own limits admit is taken', () => {
    const limits = { maxDepth: 3, maxNodes: 9 }
    let sets: unknown = new Set()
    for (let i = 0; i < 3; i++) sets = new Set([sets])
    const spans = Array.from({ length: 8 }, () => Duration.nanos(5n))
    for (const value of [sets, spans]) {
      const wire = Result.getOrThrow(encodeWireValue(value, limits))
      expect(decodeWireValue(wire, limits)).toEqual(Result.succeed(value))
    }
    expect(whyOf(gave(decodeWireValue([nested(20)], limits)))).toContain('maxDepth')
  })

  it("a runner's answer, whose state may be as deep and as large as an application's", () => {
    const at = (value: unknown) => takeWire({ emitted: value }, HOST_ANSWER_LIMITS)
    const { maxDepth, maxValues } = HOST_ANSWER_LIMITS
    expect(at(nested(maxDepth))).toHaveProperty('taken')
    expect(at(nested(maxDepth + 1))).toHaveProperty('refusal.kind', 'maxDepth')
    expect(at(Array.from({ length: maxValues - 3 }, () => 0))).toHaveProperty('taken')
    expect(at(Array.from({ length: maxValues - 2 }, () => 0))).toHaveProperty(
      'refusal.kind',
      'maxValues',
    )
    expect(throughHost({ ...hostAnswer, emitted: nested(maxDepth + 1) })).toMatchObject({
      _tag: 'Refused',
    })
  })

  it('a kept entry: 256 levels, held as they were kept', () => {
    const at = (levels: number) => {
      const value = { x: 1, rest: nested(levels) }
      return Effect.runSync(
        Effect.gen(function* () {
          const store = yield* EvidenceStore
          yield* keep(store, keptKey, Kept, value)
          return yield* recall(store, keptKey, Kept)
        }).pipe(Effect.provide(EvidenceStore.layerMemory)),
      )
    }
    // `rest` is two levels in: the entry, its value.
    expect(Option.isSome(at(KEPT_ENTRY_LIMITS.maxDepth - 1))).toBe(true)
    expect(Option.isNone(at(KEPT_ENTRY_LIMITS.maxDepth))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// What a decoder believed, and now checks.
// ---------------------------------------------------------------------------

describe('a bundle is one bundle to every reader', () => {
  type Raw = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any -- a forger's JSON
  const good = json(bundle) as Raw
  /** `changes` made to the bundle, under the fingerprint its content then gives. */
  const forged = (changes: Raw): Raw => {
    const next = { ...good, ...changes }
    // cast: a forger's JSON, of the shape its hash reads.
    return { ...next, fingerprint: Effect.runSync(fingerprintOf(next as never)) }
  }
  const half = '\ud800'
  const FORGERIES: ReadonlyArray<readonly [string, () => Raw]> = [
    [
      'one place written twice',
      () => forged({ writes: [good['writes'][0], { ...good['writes'][1], target: ['a'] }] }),
    ],
    [
      'one emitted field given twice',
      () =>
        forged({
          emits: good['emits'].map((emit: Raw) => ({
            ...emit,
            fields: emit['fields'].map(([, i]: [string, number]) => ['p', i]),
          })),
        }),
    ],
    [
      'one label given twice',
      () =>
        forged({
          nodes: good['nodes'].map((node: Raw) =>
            node['_tag'] === 'Match'
              ? { ...node, cases: node['cases'].map(([, i]: [string, number]) => ['x', i]) }
              : node,
          ),
        }),
    ],
    [
      'a form for one position of three',
      () =>
        forged({
          nodes: good['nodes'].map((node: Raw) =>
            node['_tag'] === 'Path' ? { ...node, forms: ['storage'] } : node,
          ),
        }),
    ],
    [
      'an emitted name of half a character',
      () => forged({ emits: good['emits'].map((emit: Raw) => ({ ...emit, tag: half })) }),
    ],
  ]

  it.each(FORGERIES)('%s is refused by decodeBundle and by a host', (_, make) => {
    const raw = json(make())
    expect(ran(Artifact.decodeBundle(raw, { env, profile }))._tag).toBe('Refused')
    for (const options of [
      {},
      { schemas: env },
      { wireRoundTrip: false },
      { schemas: env, wireRoundTrip: false },
    ]) {
      const host = jsHost(options)
      const given = json(batch(raw))
      expect(Effect.runSync(host.runWireBatch(given))).toMatchObject({
        _tag: 'Unloadable',
        reasons: [{ code: 'malformed-request' }],
      })
      // cast: a caller in this process hands over what it was given.
      expect(Effect.runSync(host.runBatch(given as never))).toMatchObject({ _tag: 'Unloadable' })
    }
  })

  it('a program handed over in this process is read once too', () => {
    const live = batch(truthfulOnce(good))
    // cast: a caller in this process hands over what it was given.
    const out = Effect.runSync(jsHost({ wireRoundTrip: false }).runBatch(live as never))
    expect(out).toMatchObject({ _tag: 'Loaded', answers: [{ answer: { _tag: 'Stepped' } }] })
  })
})

describe('a batch', () => {
  it('is refused by its version before anything else in it is read', () => {
    const why = whyOf(ran(decodeBatchRequest(Schema.String, { version: 2, other: 1 })))
    expect(why).toContain('unsupported batch version')
    expect(why).not.toContain('other')
  })

  it('names no call by half a character', () => {
    const request = (id: string) => ({
      version: 1,
      identity: 'i',
      program: 'p',
      calls: [{ id, call: { _tag: 'Expr', env: 1 } }],
    })
    expect(ran(decodeBatchRequest(Schema.String, request('\u{1f600}')))._tag).toBe('Accepted')
    expect(ran(decodeBatchRequest(Schema.String, request('\ud800')))._tag).toBe('Refused')
  })

  it('has no index of -0', () => {
    const text = (index: string) =>
      `{"_tag":"Loaded","version":1,"answers":[{"id":"c","answer":{"_tag":"Stepped","state":{},"emitted":[],"writes":[{"kind":"keyed-insert","path":["r"],"key":{"field":"id","value":1},"index":${index},"value":{"id":1}}]}}]}`
    expect(ran(decodeBatchResponse(JSON.parse(text('0'))))._tag).toBe('Accepted')
    expect(ran(decodeBatchResponse(JSON.parse(text('-0'))))._tag).toBe('Refused')
  })

  it('holds a decimal of at most 10,000 places, either way', () => {
    const at = (scale: number) =>
      gave(decodeWireValue({ _id: 'metakit/BigDecimal', value: '1', scale }))._tag
    expect([at(10_000), at(-10_000)]).toEqual(['Accepted', 'Accepted'])
    expect([at(10_001), at(-10_001)]).toEqual(['Refused', 'Refused'])
  })
})

describe('a manifest is what its hashes are of', () => {
  const change = (
    canonical: (held: {
      readonly executable: string
      readonly nodes: ReadonlyArray<string>
    }) => object,
  ) => ({
    ...manifest,
    definitions: manifest.definitions.map((definition, i) =>
      i === 0
        ? {
            ...definition,
            canonical: { ...definition.canonical, ...canonical(definition.canonical) },
          }
        : definition,
    ),
  })

  it.each([
    ['executable', () => ({ executable: 'FORGED' }), 'executable text'],
    ['contract', () => ({ contract: 'FORGED' }), 'contract text'],
    [
      'node',
      (held: { readonly nodes: ReadonlyArray<string> }) => ({ nodes: [...held.nodes, 'FORGED'] }),
      'names the text of its node',
    ],
  ])('refuses a changed %s text', (_, canonical, why) => {
    expect(whyOf(ran(Tooling.decodeManifest(change(canonical))))).toContain(why)
  })

  it('refuses another format before the rest is read', () => {
    const why = whyOf(ran(Tooling.decodeManifest({ format: 'metakit/manifest@1', other: 1 })))
    expect(why).toContain('unsupported format')
  })

  it('refuses a name of half a character', () => {
    const [, hash] = manifest.names[0]!
    const why = whyOf(ran(Tooling.decodeManifest({ ...manifest, names: [['\ud800', hash]] })))
    expect(why).toContain('half a character')
  })
})

describe('a kept entry is the one that was kept', () => {
  const recalled = (entry: unknown) => DECODERS['recall']!.decode(JSON.stringify(entry))._tag

  it('recall takes it whole, under its own key, with the value its hash is of', () => {
    expect(recalled(keptEntry)).toBe('Accepted')
    expect(recalled({ ...keptEntry, value: { ...keptValue, x: 8 } })).toBe('Refused')
    expect(recalled({ ...keptEntry, key: `ev:sha256:${'2'.repeat(64)}` })).toBe('Refused')
    expect(recalled(keptValue)).toBe('Refused')
  })
})

describe('Fixed.parseUnits', () => {
  it('reads what may be a safe integer, however many zeros stand before it', () => {
    expect(Result.getOrThrow(parseUnits(`${'0'.repeat(50)}12.5`, 2))).toBe(1250)
    expect(Result.getOrThrow(parseUnits('90071992547409.91', 2))).toBe(Number.MAX_SAFE_INTEGER)
    expect(Result.getOrThrow(parseUnits('-90071992547409.91', 2))).toBe(-Number.MAX_SAFE_INTEGER)
    expect(Result.isFailure(parseUnits('90071992547409.92', 2))).toBe(true)
  })

  it('refuses 200,000 digits without reading them as a number', () => {
    const read = globalThis.BigInt
    let longest = 0
    globalThis.BigInt = Object.assign(
      (text: string) => {
        longest = Math.max(longest, String(text).length)
        return read(text)
      },
      { asIntN: read.asIntN, asUintN: read.asUintN, prototype: read.prototype },
    ) as typeof BigInt
    try {
      expect(Result.isFailure(parseUnits('9'.repeat(200_000), 2))).toBe(true)
    } finally {
      globalThis.BigInt = read
    }
    expect(longest).toBeLessThanOrEqual(16)
  })
})
