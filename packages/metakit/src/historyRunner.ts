/**
 * Reference runner (`History.runner`), foreign-service layer helper, and
 * host-lifting adapter (`History.fromHost`).
 *
 * Foreign operations under `verify` come only from the `History.Foreign`
 * service; without it, an arm calling a foreign operation fails `prepare` with
 * `LowerUnsupportedError`.
 */
import { askTable, foreignEntry } from './implementationTable.js'
import { givenForeign } from './historyForeign.js'
import { Effect, Layer, Match, Option, Result, Schema, SchemaAST } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { heldOption } from './heldOption.js'
import type { Digest } from './hash.js'
import { dispatched, type MessageWhy } from './loweredStep.js'
import { records as recordsSchemaOf } from './machineRecords.js'
import { isClientArm } from './machineTypes.js'
import type { ForeignImplementations } from './ops/eval.js'
import { LowerUnsupportedError, refusal } from './passes/error.js'
import { foreignCallsIn } from './nodeReads.js'
import { transitionFingerprint } from './transitionHash.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import { step as runTransitionStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { Why } from './transitionStep.js'
import { collectRedactedPaths } from './historyFlow.js'
import { buildHistoryValueCodec, escapeWireValue, unescapeWireValue } from './historyRedact.js'
import { foreignNamesOf } from './historyRecord.js'
import {
  Foreign,
  RunFailed,
  type AnyMachine,
  type EmitOfMachine,
  type ForeignService,
  type HistoryMode,
  type Prepared,
  type RawCommand,
  type Runner,
  type SentCommand,
  type StateOf,
  type StepAnswer,
  type TagOf,
  type TargetIdentity,
} from './historyTypes.js'
import { stopWhyWire, WhyWire, whyToWire } from './historyWire.js'
import { HOST_ANSWER_LIMITS } from './wireLimits.js'
import { openTaken, takeWire } from './wireTake.js'

const REFERENCE_PASS = { id: 'reference', version: 1 } as const
const HOST_PASS = { id: 'host', version: 1 } as const

/** Create a `Layer` providing `History.Foreign` implementations and their optional stable identities. */
export const foreignLayer = (
  implementations: ForeignImplementations,
  identities: Readonly<Record<string, Option.Option<string>>> = {},
): Layer.Layer<Foreign> => {
  const table = askTable(implementations, 'History.foreignLayer')
  return Layer.succeed(Foreign, { implementations: table, identities })
}

const messageRefusal = (why: MessageWhy): Why => {
  switch (why._tag) {
    case 'Supplied':
      return Why.Supplied()
    case 'Input':
      return Why.Input()
    case 'UnknownMessage':
      return Why.UnknownMessage({ tag: why.tag })
    case 'Unreadable':
      return Why.Unreadable({ stage: why.stage, at: [], kind: why.kind })
    default:
      return why satisfies never
  }
}

/**
 * The reference runner: executes steps through MetaKit's own `Transition.step`
 * at `full` fidelity, using only foreign implementations supplied by
 * `History.Foreign`.
 */
export const runner: Runner<never> = {
  name: 'reference',
  fidelity: 'full',
  target: Option.some({ id: 'metakit/reference', version: '1' }),
  prepare: <M extends AnyMachine>(
    machine: M,
    arms: ReadonlyArray<TagOf<M>>,
    mode: HistoryMode,
  ): Effect.Effect<Prepared<M, never>, LowerUnsupportedError, never> =>
    Effect.gen(function* () {
      const { implementations: foreignImpls } = yield* givenForeign

      const hashes = new Map<TagOf<M>, Option.Option<Digest<'transition'>>>()
      for (const tag of arms) {
        const arm = (
          Object.hasOwn(machine.transitions, tag) ? machine.transitions[tag] : undefined
        ) as Transition<unknown, unknown, unknown, unknown> | undefined
        if (arm === undefined) continue
        for (const opName of foreignNamesOf(arm, foreignCallsIn)) {
          if (foreignEntry(foreignImpls, opName) === undefined) {
            return yield* refusal(
              'reference',
              REFERENCE_PASS,
              `missing foreign implementation "${opName}"`,
              {
                at: [tag],
              },
            )
          }
        }
        const hashed = yield* transitionFingerprint(arm).pipe(
          Effect.map(Option.some),
          Effect.catch(() => Effect.succeed(Option.none<Digest<'transition'>>())),
        )
        hashes.set(tag, hashed)
      }

      const clientOnly = mode === 'client'
      const stateAst = machine.stateSchema.ast
      const readerOpts = foreignImpls === undefined ? undefined : { foreign: foreignImpls }

      const step = (
        state: StateOf<M>,
        command: SentCommand<M> | RawCommand,
      ): Effect.Effect<StepAnswer<M>, RunFailed> =>
        Effect.sync(() => {
          let message: unknown
          let suppliedOpt:
            | { readonly supplied?: unknown; readonly foreign?: ForeignImplementations }
            | undefined
          switch (command._tag) {
            case 'Sent':
              message = { _tag: command.arm, input: command.input }
              suppliedOpt = { supplied: command.supplied, ...readerOpts }
              break
            case 'Raw':
              message = command.message
              suppliedOpt =
                command.supplied === undefined
                  ? readerOpts
                  : { supplied: command.supplied, ...readerOpts }
              break
            default:
              return command satisfies never
          }

          const read = dispatched(
            machine.transitions,
            message as { readonly _tag: string; readonly input: unknown },
            suppliedOpt,
            arm => !clientOnly || isClientArm(arm),
          )

          if (!read.ok) {
            const why = messageRefusal(read.why)
            const wire = whyToWire(why, stateAst)
            if (Result.isFailure(wire)) {
              return Result.fail(new RunFailed({ reason: 'internal', at: wire.failure.at }))
            }
            return Result.succeed<StepAnswer<M>>({ _tag: 'Refused', why: wire.success })
          }

          const transition = read.arm as Transition<StateOf<M>, unknown, EmitOfMachine<M>, unknown>
          const res = runTransitionStep(transition, state, read.input, read.supplied, readerOpts)
          if (Result.isFailure(res)) {
            const wire = whyToWire(res.failure.why, stateAst)
            if (Result.isFailure(wire)) {
              return Result.fail(new RunFailed({ reason: 'internal', at: wire.failure.at }))
            }
            return Result.succeed<StepAnswer<M>>({ _tag: 'Refused', why: wire.success })
          }
          return Result.succeed<StepAnswer<M>>({
            _tag: 'Admitted',
            next: res.success.state,
            emitted: res.success.emitted,
          })
        }).pipe(Effect.flatMap(Effect.fromResult))

      return { hashes, step }
    }),
}

/** Wire request sent to a trusted in-domain host by `History.fromHost`. */
export interface HostRequest {
  readonly mode: HistoryMode
  readonly state: unknown
  readonly command:
    | {
        readonly _tag: 'Sent'
        readonly arm: string
        readonly input: unknown
        readonly supplied: unknown
      }
    | { readonly _tag: 'Raw'; readonly message: unknown; readonly supplied?: unknown }
}

/** Wire answer returned by a host. */
export type HostAnswer =
  | { readonly _tag: 'Admitted'; readonly next: unknown; readonly emitted: ReadonlyArray<unknown> }
  | { readonly _tag: 'Refused'; readonly why: unknown }
  | { readonly _tag: 'Crashed' }

/** An out-of-process runner inside the application's trust domain. */
export interface Host {
  readonly name: string
  readonly fidelity: 'full' | 'state-only'
  readonly target: Option.Option<TargetIdentity>
  readonly run: (request: HostRequest) => Effect.Effect<HostAnswer, unknown>
}

const HostAnswerSchema = Schema.Union([
  Schema.TaggedStruct('Admitted', {
    next: Schema.Unknown,
    emitted: Schema.Array(Schema.Unknown),
  }),
  Schema.TaggedStruct('Refused', {
    why: WhyWire,
  }),
  Schema.TaggedStruct('Crashed', {}),
]).pipe(Schema.toTaggedUnion('_tag'))

/**
 * Lift a trusted host into a `Runner`.
 *
 * Refuses any arm whose Schemas contain a redacted place (no secret is sent
 * across the host boundary), writes requests through the rewritten redacting
 * Schemas, decodes host answers strictly (`onExcessProperty: 'error'`,
 * unescaped markers refused, places re-stopped at redacted ancestors), and
 * maps `Crashed` or transport errors to `RunFailed` without copying text.
 */
const containsLiveRedacted = (value: unknown, seen = new Set<object>()): boolean => {
  if (isEffectRedacted(value)) return true
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  const option = heldOption(value)
  if (Option.isSome(option)) {
    return Option.exists(option.value, held => containsLiveRedacted(held, seen))
  }
  if (Array.isArray(value)) return value.some(item => containsLiveRedacted(item, seen))
  if (value instanceof Map) {
    for (const [k, v] of value.entries()) {
      if (containsLiveRedacted(k, seen) || containsLiveRedacted(v, seen)) return true
    }
    return false
  }
  if (value instanceof Set) {
    for (const item of value.values()) {
      if (containsLiveRedacted(item, seen)) return true
    }
    return false
  }
  for (const key of Reflect.ownKeys(value)) {
    const desc = Object.getOwnPropertyDescriptor(value, key)
    if (desc === undefined) continue
    if ('get' in desc || 'set' in desc) return true
    if ('value' in desc && containsLiveRedacted(desc.value, seen)) {
      return true
    }
  }
  return false
}

export const fromHost = (host: Host): Runner<never> => ({
  name: host.name,
  fidelity: host.fidelity,
  target: host.target,
  prepare: <M extends AnyMachine>(
    machine: M,
    arms: ReadonlyArray<TagOf<M>>,
    mode: HistoryMode,
  ): Effect.Effect<Prepared<M, never>, LowerUnsupportedError, never> =>
    Effect.gen(function* () {
      const stateAst = SchemaAST.toType(machine.stateSchema.ast)
      const stateRedacted = collectRedactedPaths(stateAst, ['state'])
      if (stateRedacted.length > 0) {
        return yield* refusal(
          host.name,
          HOST_PASS,
          'machine state contains a redacted schema place',
          {
            at: ['state'],
          },
        )
      }
      const stateCodecRes = buildHistoryValueCodec(machine.stateSchema, 'state')
      if (Result.isFailure(stateCodecRes)) {
        return yield* refusal(host.name, HOST_PASS, stateCodecRes.failure.reason, {
          at: stateCodecRes.failure.place,
        })
      }
      const encodeState = Schema.encodeSync(stateCodecRes.success)
      const decodeState = Schema.decodeUnknownSync(stateCodecRes.success)

      const hashes = new Map<TagOf<M>, Option.Option<Digest<'transition'>>>()
      const armCodecs = new Map<
        string,
        {
          readonly encodeInput: (v: unknown) => unknown
          readonly encodeSupplied: (v: unknown) => unknown
          readonly inputAst: SchemaAST.AST | undefined
          readonly suppliedAst: SchemaAST.AST | undefined
          readonly emittedDecode: Option.Option<{
            readonly decode: (v: unknown, opts: SchemaAST.ParseOptions) => unknown
            readonly ast: SchemaAST.AST
          }>
          readonly hasEmits: boolean
        }
      >()

      for (const tag of arms) {
        const arm = (
          Object.hasOwn(machine.transitions, tag) ? machine.transitions[tag] : undefined
        ) as Transition<unknown, unknown, unknown, unknown> | undefined
        if (arm === undefined) continue
        const inputRedacted = Option.match(arm.inputSchema, {
          onNone: (): ReadonlyArray<ReadonlyArray<string>> => [],
          onSome: s => collectRedactedPaths(SchemaAST.toType(s.ast), ['input']),
        })
        const suppliedRedacted = Option.match(arm.suppliedSchema, {
          onNone: (): ReadonlyArray<ReadonlyArray<string>> => [],
          onSome: s => collectRedactedPaths(SchemaAST.toType(s.ast), ['supplied']),
        })
        if (inputRedacted.length > 0 || suppliedRedacted.length > 0) {
          return yield* refusal(host.name, HOST_PASS, 'arm touches a redacted schema place', {
            at: [tag],
          })
        }
        const hashed = yield* transitionFingerprint(arm).pipe(
          Effect.map(Option.some),
          Effect.catch(() => Effect.succeed(Option.none<Digest<'transition'>>())),
        )
        hashes.set(tag, hashed)

        let encodeInput: (v: unknown) => unknown = v => v
        let inputAst: SchemaAST.AST | undefined
        if (Option.isSome(arm.inputSchema)) {
          const built = buildHistoryValueCodec(arm.inputSchema.value, `${tag}.input`)
          if (Result.isFailure(built)) {
            return yield* refusal(host.name, HOST_PASS, built.failure.reason, { at: [tag] })
          }
          encodeInput = Schema.encodeSync(built.success)
          inputAst = SchemaAST.toType(arm.inputSchema.value.ast)
        }

        let encodeSupplied: (v: unknown) => unknown = v => v
        let suppliedAst: SchemaAST.AST | undefined
        if (Option.isSome(arm.suppliedSchema)) {
          const built = buildHistoryValueCodec(arm.suppliedSchema.value, `${tag}.supplied`)
          if (Result.isFailure(built)) {
            return yield* refusal(host.name, HOST_PASS, built.failure.reason, { at: [tag] })
          }
          encodeSupplied = Schema.encodeSync(built.success)
          suppliedAst = SchemaAST.toType(arm.suppliedSchema.value.ast)
        }

        let emittedDecode: Option.Option<{
          readonly decode: (v: unknown, opts: SchemaAST.ParseOptions) => unknown
          readonly ast: SchemaAST.AST
        }> = Option.none()
        if (arm.emits.length > 0) {
          let recSchema: Schema.Top
          try {
            recSchema = recordsSchemaOf(arm)
          } catch {
            return yield* refusal(host.name, HOST_PASS, 'arm emits have no derivable schema', {
              at: [tag],
            })
          }
          const built = buildHistoryValueCodec(recSchema, `${tag}.emitted`)
          if (Result.isFailure(built)) {
            return yield* refusal(host.name, HOST_PASS, built.failure.reason, { at: [tag] })
          }
          emittedDecode = Option.some({
            decode: Schema.decodeUnknownSync(built.success),
            ast: SchemaAST.toType(recSchema.ast),
          })
        }

        armCodecs.set(tag, {
          encodeInput,
          encodeSupplied,
          inputAst,
          suppliedAst,
          emittedDecode,
          hasEmits: arm.emits.length > 0,
        })
      }

      const step = (
        state: StateOf<M>,
        command: SentCommand<M> | RawCommand,
      ): Effect.Effect<StepAnswer<M>, RunFailed> =>
        Effect.gen(function* () {
          if (
            command._tag === 'Raw' &&
            (containsLiveRedacted(command.message) || containsLiveRedacted(command.supplied))
          ) {
            return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
          }
          const stateWire = escapeWireValue(encodeState(state), stateAst)
          let ac: ReturnType<typeof armCodecs.get>
          let cmdWire: HostRequest['command']
          switch (command._tag) {
            case 'Sent':
              ac = armCodecs.get(command.arm)
              cmdWire = {
                _tag: 'Sent',
                arm: command.arm,
                input: escapeWireValue(
                  (ac?.encodeInput ?? ((v: unknown) => v))(command.input),
                  ac?.inputAst,
                ),
                supplied: escapeWireValue(
                  (ac?.encodeSupplied ?? ((v: unknown) => v))(command.supplied),
                  ac?.suppliedAst,
                ),
              }
              break
            case 'Raw':
              ac = undefined
              cmdWire = {
                _tag: 'Raw',
                message: escapeWireValue(command.message),
                ...(command.supplied === undefined
                  ? {}
                  : { supplied: escapeWireValue(command.supplied) }),
              }
              break
            default:
              return command satisfies never
          }

          if (containsLiveRedacted(stateWire) || containsLiveRedacted(cmdWire)) {
            return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
          }

          const rawAnswer = yield* host
            .run({ mode, state: stateWire, command: cmdWire })
            .pipe(Effect.mapError(() => new RunFailed({ reason: 'crashed', at: [] })))

          // A runner's answer is outside data: read once, before anything asks what it is.
          const answer = takeWire(rawAnswer, HOST_ANSWER_LIMITS)
          if ('refusal' in answer) {
            return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
          }
          const parsed = yield* Schema.decodeUnknownEffect(HostAnswerSchema)(
            openTaken(answer.taken),
            {
              onExcessProperty: 'error',
            },
          ).pipe(Effect.mapError(() => new RunFailed({ reason: 'invalid-answer', at: [] })))

          return yield* Match.valueTags(parsed, {
            Crashed: () => Effect.fail(new RunFailed({ reason: 'crashed', at: [] })),
            Refused: ({ why }) =>
              Effect.succeed<StepAnswer<M>>({ _tag: 'Refused', why: stopWhyWire(why, stateAst) }),
            Admitted: ({ next, emitted: rawEmitted }) =>
              Effect.gen(function* () {
                const unescapedNext = unescapeWireValue(next, stateAst)
                if (Result.isFailure(unescapedNext)) {
                  return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
                }
                let nextState: StateOf<M>
                try {
                  nextState = decodeState(unescapedNext.success, {
                    onExcessProperty: 'error',
                  }) as StateOf<M>
                } catch {
                  return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
                }

                const emitted: Array<EmitOfMachine<M>> = []
                if (ac !== undefined && !ac.hasEmits && rawEmitted.length > 0) {
                  return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
                }
                for (const item of rawEmitted) {
                  const emittedAst =
                    ac !== undefined && Option.isSome(ac.emittedDecode)
                      ? ac.emittedDecode.value.ast
                      : undefined
                  const unesc = unescapeWireValue(item, emittedAst)
                  if (Result.isFailure(unesc)) {
                    return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
                  }
                  if (ac !== undefined && Option.isSome(ac.emittedDecode)) {
                    try {
                      emitted.push(
                        ac.emittedDecode.value.decode(unesc.success, {
                          onExcessProperty: 'error',
                        }) as EmitOfMachine<M>,
                      )
                    } catch {
                      return yield* new RunFailed({ reason: 'invalid-answer', at: [] })
                    }
                  } else {
                    emitted.push(unesc.success as EmitOfMachine<M>)
                  }
                }

                return { _tag: 'Admitted', next: nextState, emitted } as StepAnswer<M>
              }),
          })
        })

      return { hashes, step }
    }),
})

export type { ForeignService }
