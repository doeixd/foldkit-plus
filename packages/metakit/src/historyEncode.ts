/**
 * History JSON encoding (`encode`, `encodeValue`) and `metakit/history@1`
 * content hashing (`hash`, `hashAny`).
 */
import { Effect, Match, Option, Redacted, Schema, SchemaAST } from 'effect'
import { digest, type Digest, type Hashable, type Unhashable } from './hash.js'
import { readerOf } from './loweredTable.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { escapeWireValue } from './historyEscape.js'
import { childElementAst, childFieldAst, REDACTED_MARKER } from './historyRedact.js'
import { encodeExprCore, getMachineCodecs } from './historySchema.js'
import {
  getVerifiedHash,
  HISTORY_DOMAIN,
  HistoryEncodeError,
  HistorySchemaError,
  type AnyMachine,
  type Authored,
  type AuthoredData,
  type Decoded,
  type Generated,
  type GeneratedData,
  type History,
  type Outcome,
  type Pins,
  type RecordedData,
  type RejectedOutcome,
  type Verified,
  type Witness,
  type WitnessData,
} from './historyTypes.js'

/** Resolve the Schema AST at `path` under `rootAst` (for write-value escaping/unescaping). */
export const astAtWritePath = (
  rootAst: SchemaAST.AST,
  path: ReadonlyArray<string>,
): SchemaAST.AST | undefined => {
  let cur: SchemaAST.AST | undefined = SchemaAST.toType(rootAst)
  for (const seg of path) {
    if (cur === undefined) return undefined
    const byField = childFieldAst(cur, seg)
    if (byField !== undefined) {
      cur = byField
      continue
    }
    if (/^\d+$/.test(seg)) {
      cur = childElementAst(cur, Number(seg))
      continue
    }
    return undefined
  }
  return cur
}

const encodeOptionString = (opt: Option.Option<string>): Hashable =>
  Option.match(opt, {
    onNone: () => ({ _tag: 'None' }),
    onSome: value => ({ _tag: 'Some', value }),
  })

const encodePins = (pins: Pins): Hashable => ({
  stateSchema: pins.stateSchema,
  arms: Object.fromEntries(Object.entries(pins.arms).map(([k, v]) => [k, encodeOptionString(v)])),
  foreign: Object.fromEntries(
    Object.entries(pins.foreign).map(([k, v]) => [k, encodeOptionString(v)]),
  ),
})

const putOwn = (out: object, key: string, value: unknown): void => {
  Reflect.defineProperty(out, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

const sanitizeWriteValue = (value: unknown): unknown => {
  if (Redacted.isRedacted(value)) return REDACTED_MARKER
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' as const }),
      onSome: inner => ({ _tag: 'Some' as const, value: sanitizeWriteValue(inner) }),
    })
  }
  if (Array.isArray(value)) return value.map(sanitizeWriteValue)
  if (value instanceof Map) {
    return new Map(
      Array.from(value.entries(), ([k, v]) => [sanitizeWriteValue(k), sanitizeWriteValue(v)]),
    )
  }
  if (value instanceof Set) {
    return new Set(Array.from(value, item => sanitizeWriteValue(item)))
  }
  const reader = readerOf(value)
  if (reader !== undefined) {
    // cast: `readerOf` returns a `TableReader` only for vouched `KeyedTable` / `Keyed` instances
    const rows = reader.rows(value as never)
    // cast: `readerOf` guarantees `value` matches `reader`'s table kind
    return reader.rebuild(value as never, rows.map(sanitizeWriteValue))
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value)) putOwn(out, k, sanitizeWriteValue(value[k]))
    return out
  }
  if (typeof value === 'object' && value !== null) {
    const keys = Object.keys(value)
    if (keys.length === 0) return value
    let changed = false
    const out = Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>
    for (const k of keys) {
      const orig = (value as Record<string, unknown>)[k]
      const next = sanitizeWriteValue(orig)
      if (!Object.is(next, orig)) changed = true
      putOwn(out, k, next)
    }
    return changed ? out : value
  }
  return value
}

/** Replace any live `Redacted` values and normalize `Option` wrappers into canonical wire form. */
export const sanitizeObservedWrites = (
  _stateAst: SchemaAST.AST,
  writes: ReadonlyArray<ObservedWrite>,
): ReadonlyArray<ObservedWrite> =>
  writes.map(w => {
    if (
      w.kind === 'path' ||
      w.kind === 'membership' ||
      w.kind === 'keyed-field' ||
      w.kind === 'keyed-insert'
    ) {
      return { ...w, value: sanitizeWriteValue(w.value) }
    }
    return w
  })

export const encodeWriteWire = (stateAst: SchemaAST.AST, w: ObservedWrite): Hashable => {
  if (w.kind === 'path' || w.kind === 'membership') {
    const valAst = astAtWritePath(stateAst, w.path)
    return {
      kind: w.kind,
      path: w.path,
      value: escapeWireValue(sanitizeWriteValue(w.value), valAst) as Hashable,
    }
  }
  if (w.kind === 'keyed-field') {
    const listAst = astAtWritePath(stateAst, w.path)
    const rowAst = listAst !== undefined ? childElementAst(listAst, 0) : undefined
    const fieldAst = rowAst !== undefined ? childFieldAst(rowAst, w.field) : undefined
    return {
      kind: w.kind,
      path: w.path,
      key: w.key as unknown as Hashable,
      field: w.field,
      value: escapeWireValue(sanitizeWriteValue(w.value), fieldAst) as Hashable,
    }
  }
  if (w.kind === 'keyed-insert') {
    const listAst = astAtWritePath(stateAst, w.path)
    const rowAst = listAst !== undefined ? childElementAst(listAst, 0) : undefined
    return {
      kind: w.kind,
      path: w.path,
      key: w.key as unknown as Hashable,
      index: w.index,
      value: escapeWireValue(sanitizeWriteValue(w.value), rowAst) as Hashable,
    }
  }
  return w as unknown as Hashable
}

/** Encode a history into its canonical JSON-ready wire object. */
export const encodeValue = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
  Effect.gen(function* () {
    const codecs = yield* Effect.fromResult(getMachineCodecs(machine))
    const encodeState = Schema.encodeSync(codecs.stateCodec)
    let startWire: Hashable
    try {
      startWire = encodeState(history.start) as Hashable
    } catch {
      return yield* new HistoryEncodeError({
        phase: 'schema',
        detail: 'start does not match the state schema',
      })
    }
    const stateAst = machine.stateSchema.ast

    const encodeSent = (
      cmd: { readonly arm: string; readonly input: unknown; readonly supplied: unknown },
      idx: number,
    ) =>
      Effect.gen(function* () {
        const ac = yield* Effect.fromResult(codecs.armCodec(cmd.arm))
        try {
          return {
            _tag: 'Sent',
            arm: cmd.arm,
            input: Schema.encodeSync(ac.input)(cmd.input) as Hashable,
            supplied: Schema.encodeSync(ac.supplied)(cmd.supplied) as Hashable,
          } as Hashable
        } catch {
          return yield* new HistoryEncodeError({
            phase: 'schema',
            entry: idx,
            detail: 'command does not match arm schema',
          })
        }
      })

    const encodeOutcome = (
      outcome: Outcome<M> | RejectedOutcome,
      armTag: Option.Option<string>,
      idx: number,
    ): Effect.Effect<Hashable, HistoryEncodeError | HistorySchemaError> =>
      Effect.gen(function* () {
        if (outcome._tag === 'Refused') {
          return { _tag: 'Refused', why: outcome.why as unknown as Hashable }
        }
        let emittedWire: ReadonlyArray<Hashable> = outcome.emitted.map(
          e => escapeWireValue(e) as Hashable,
        )
        if (Option.isSome(armTag)) {
          const ac = yield* Effect.fromResult(codecs.armCodec(armTag.value))
          if (Option.isSome(ac.emitted)) {
            const enc = Schema.encodeSync(ac.emitted.value)
            try {
              emittedWire = outcome.emitted.map(e => enc(e) as Hashable)
            } catch {
              return yield* new HistoryEncodeError({
                phase: 'schema',
                entry: idx,
                detail: 'emitted record does not match arm schema',
              })
            }
          }
        }
        return {
          _tag: 'Admitted',
          writes: outcome.writes.map(w => encodeWriteWire(stateAst, w)),
          emitted: emittedWire,
        }
      })

    return yield* Match.valueTags(history as Decoded<M>, {
      Recorded: (h: RecordedData<M>) =>
        Effect.gen(function* () {
          const entries: Array<Hashable> = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            let command: Hashable
            let armTag: Option.Option<string>
            switch (e.command._tag) {
              case 'Sent':
                command = yield* encodeSent(e.command, i)
                armTag = Option.some(e.command.arm)
                break
              case 'Rejected':
                command = { _tag: 'Rejected', arm: encodeOptionString(e.command.arm) } as Hashable
                armTag = e.command.arm
                break
              default:
                return e.command satisfies never
            }
            const outcome = yield* encodeOutcome(e.outcome, armTag, i)
            entries.push({ command, outcome })
          }
          return {
            _tag: 'Recorded',
            format: h.format,
            mode: h.mode,
            pins: encodePins(h.pins),
            previous: encodeOptionString(h.previous),
            start: startWire,
            entries,
          } as Hashable
        }),
      Authored: (h: AuthoredData<M>) =>
        Effect.gen(function* () {
          const invariants = yield* Effect.forEach(h.invariants, inv => encodeExprCore(inv))
          const entries: Array<Hashable> = []
          for (let i = 0; i < h.entries.length; i++) {
            const e = h.entries[i]!
            let command: Hashable
            let armTag: Option.Option<string>
            switch (e.command._tag) {
              case 'Sent':
                command = yield* encodeSent(e.command, i)
                armTag = Option.some(e.command.arm)
                break
              case 'Raw':
                command = {
                  _tag: 'Raw',
                  message: escapeWireValue(e.command.message) as Hashable,
                  ...(e.command.supplied === undefined
                    ? {}
                    : { supplied: escapeWireValue(e.command.supplied) as Hashable }),
                } as Hashable
                armTag = Option.none()
                break
              default:
                return e.command satisfies never
            }
            const expect: Hashable = yield* Match.valueTags(e.expect, {
              Exact: ({ outcome }) =>
                Effect.map(encodeOutcome(outcome, armTag, i), o => ({ _tag: 'Exact', outcome: o })),
              Admitted: ({ predicates, emitted }) =>
                Effect.gen(function* () {
                  const encPreds = yield* Effect.forEach(predicates, p => encodeExprCore(p, i))
                  const encEmitted = Option.match(emitted, {
                    onNone: (): Hashable => ({ _tag: 'None' }),
                    onSome: list => ({
                      _tag: 'Some',
                      value: list.map(item => escapeWireValue(item) as Hashable),
                    }),
                  })
                  return { _tag: 'Admitted', predicates: encPreds, emitted: encEmitted } as Hashable
                }),
              Refused: ({ pattern }) =>
                Effect.succeed<Hashable>({
                  _tag: 'Refused',
                  pattern: pattern as unknown as Hashable,
                }),
            })
            entries.push({ command, expect })
          }
          return {
            _tag: 'Authored',
            format: h.format,
            mode: h.mode,
            start: startWire,
            invariants,
            entries,
          } as Hashable
        }),
      Generated: (h: GeneratedData<M>) =>
        Effect.forEach(h.entries, (e, i) =>
          Effect.all({
            command: encodeSent(e.command, i),
            outcome: encodeOutcome(e.outcome, Option.some(e.command.arm), i),
          }),
        ).pipe(
          Effect.map((entries): Hashable => ({
            _tag: 'Generated',
            format: h.format,
            mode: h.mode,
            pins: encodePins(h.pins),
            seed: h.seed,
            bounds: h.bounds,
            assumptions: h.assumptions,
            start: startWire,
            entries,
          })),
        ),
      Witness: (h: WitnessData<M>) =>
        Effect.gen(function* () {
          const claim: Hashable = yield* Match.valueTags(h.claim, {
            StateInvariant: c => Effect.succeed<Hashable>(c as unknown as Hashable),
            Ensures: c => Effect.succeed<Hashable>(c as unknown as Hashable),
            Predicate: ({ expr }) =>
              Effect.map(encodeExprCore(expr), encoded => ({ _tag: 'Predicate', expr: encoded })),
          })
          const entries = yield* Effect.forEach(h.entries, (e, i) =>
            Effect.all({
              command: encodeSent(e.command, i),
              outcome: encodeOutcome(e.outcome, Option.some(e.command.arm), i),
            }),
          )
          return {
            _tag: 'Witness',
            format: h.format,
            mode: h.mode,
            pins: encodePins(h.pins),
            claim,
            reached: h.reached,
            start: startWire,
            entries,
          } as Hashable
        }),
    })
  })

/** Encode a history to a JSON string. */
export const encode = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
  options?: { readonly space?: number },
): Effect.Effect<string, HistoryEncodeError | HistorySchemaError> =>
  Effect.map(encodeValue(machine, history), wire => JSON.stringify(wire, undefined, options?.space))

/** Internal: hash any history (including `Recorded` for segment chaining and `Verified`). */
export const hashAny = <M extends AnyMachine>(
  machine: M,
  history: History<M> | Decoded<M>,
): Effect.Effect<Digest<'history'>, HistoryEncodeError | HistorySchemaError | Unhashable> =>
  Effect.flatMap(encodeValue(machine, history), wire => digest(HISTORY_DOMAIN, wire))

/**
 * Content hash (`metakit/history@1`) of an `Authored`, `Generated`, `Witness`,
 * `Decoded`, or `Verified` history over its canonical wire form.
 * Refuses `Recorded` histories and unbranded `{ history, hash }` objects at runtime.
 */
export const hash = <M extends AnyMachine>(
  machine: M,
  history: Authored<M> | Generated<M> | Witness<M> | Decoded<M> | Verified<M>,
): Effect.Effect<Digest<'history'>, HistoryEncodeError | HistorySchemaError | Unhashable> => {
  const verifiedHash = getVerifiedHash(history)
  if (Option.isSome(verifiedHash)) return Effect.succeed(verifiedHash.value)
  if (!('_tag' in history) || history._tag === 'Recorded') {
    return Effect.fail(
      new HistoryEncodeError({
        phase: 'hash',
        detail: 'Recorded histories and unverified certificates are not hashed publicly',
      }),
    )
  }
  return hashAny(machine, history)
}
