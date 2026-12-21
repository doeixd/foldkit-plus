/** Recording a live machine run into a `Recorded<M>` history (`recording`, `record`, `finish`). */
import {
  BigDecimal,
  Effect,
  Match,
  Option,
  Result,
  Schema,
  SchemaAST,
  SchemaTransformation,
} from 'effect'
import { optionInner } from './absenceShape.js'
import { readHeld } from './build.js'
import type { Digest } from './hash.js'
import { dispatched, type MessageWhy } from './loweredStep.js'
import { isClientArm } from './machineTypes.js'
import * as Node from './node.js'
import { isRefusal } from './nodeOps.js'
import type { ForeignImplementations } from './ops/eval.js'
import * as Path from './path.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { schemaFingerprint } from './schemaInterface.js'
import { transitionFingerprint, transitionParts } from './transitionHash.js'
import { stepObserved } from './transitionObserve.js'
import { isPlainRecord, type ObservedWrite } from './transitionObserveSchema.js'
import { step as runTransitionStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { Refused, Why, type StepResult } from './transitionStep.js'
import { classFields, mapOf, representationOf } from './wholeCheckForms.js'
import { sanitizeValue, writeValueAst } from './historyEncode.js'
import { childElementAst } from './historyEscape.js'
import { schema as buildHistorySchema } from './historySchema.js'
import {
  brandHistory,
  FORMAT,
  HistoryEncodeError,
  HistorySchemaError,
  UnrecordableError,
  type AnyMachine,
  type Command,
  type Decoded,
  type EmitOfMachine,
  type Expectation,
  type HistoryMode,
  type Outcome,
  type Pins,
  type Recorded,
  type RecordedEntry,
  type RejectedOutcome,
  type SentCommand,
  type StateOf,
  type TagOf,
} from './historyTypes.js'
import { isStepOneRefusal, toRejectedWhy, whyToWire } from './historyWire.js'

/** Immutable in-progress recording of a machine run. */
export interface Recording<M extends AnyMachine> {
  readonly machine: M
  readonly mode: HistoryMode
  readonly previous: Option.Option<Digest<'history'>>
  readonly start: StateOf<M>
  readonly state: StateOf<M>
  readonly entries: ReadonlyArray<RecordedEntry<M>>
}

/** Result of one `History.record` call: the updated recording and the step's outcome. */
export interface RecordStep<M extends AnyMachine> {
  readonly recording: Recording<M>
  readonly result: Result.Result<StepResult<StateOf<M>, EmitOfMachine<M>>, Refused>
}

/**
 * Begin recording a run of `machine` from `start`.
 * Validates `History.schema(machine)` up front so redaction and secret-flow
 * errors fail immediately before any step runs.
 */
export const recording = <M extends AnyMachine>(
  machine: M,
  start: NoInfer<StateOf<M>>,
  options?: {
    readonly mode?: HistoryMode
    readonly previous?: Option.Option<Digest<'history'>>
  },
): Result.Result<Recording<M>, HistorySchemaError> => {
  try {
    buildHistorySchema(machine)
  } catch (err) {
    if (err instanceof HistorySchemaError) return Result.fail(err)
    throw err
  }
  return Result.succeed({
    machine,
    mode: options?.mode ?? 'host',
    previous: options?.previous ?? Option.none(),
    start,
    state: start,
    entries: [],
  })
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

const readMessageTag = (message: unknown): Option.Option<string> => {
  if (typeof message !== 'object' || message === null) return Option.none()
  const tag: unknown = Reflect.get(message, '_tag')
  return typeof tag === 'string' ? Option.some(tag) : Option.none()
}

const knownArmTag = <M extends AnyMachine>(
  machine: M,
  message: unknown,
  clientOnly: boolean,
): Option.Option<TagOf<M>> =>
  Option.filter(
    readMessageTag(message),
    tag =>
      Object.hasOwn(machine.transitions, tag) &&
      (!clientOnly || isClientArm(machine.transitions[tag])),
  ) as Option.Option<TagOf<M>>

export const fallbackObservedWrites = <State>(
  transition: Transition<State, unknown, unknown, unknown>,
  before: State,
  after: State,
): ReadonlyArray<ObservedWrite> => {
  const writes: Array<ObservedWrite> = []
  for (const w of transition.writes) {
    const path = Path.make<unknown, unknown>(w.target)
    const prev = Path.get(path, before)
    const next = Path.get(path, after)
    if (Option.isNone(next)) {
      if (Option.isSome(prev)) writes.push({ kind: 'delete', path: w.target })
      continue
    }
    if (Option.isSome(prev) && Object.is(prev.value, next.value)) continue
    writes.push({
      kind: 'path',
      path: w.target,
      value: sanitizeValue(next.value, { preserveOption: true }),
    })
  }
  return writes
}

/**
 * Step `rec` with `message` (and optional host `supplied` / `foreign`),
 * returning the updated immutable `Recording` alongside the step result.
 * Fails with `UnrecordableError` (leaving `rec` intact) if the step produces
 * an unobservable write or an unregistered symbol in a refusal place.
 */
export const record = <M extends AnyMachine>(
  rec: Recording<M>,
  message: unknown,
  options?: {
    readonly supplied?: unknown
    readonly foreign?: ForeignImplementations
  },
): Result.Result<RecordStep<M>, UnrecordableError> => {
  const clientOnly = rec.mode === 'client'
  const read = dispatched(
    rec.machine.transitions,
    message as { readonly _tag: string; readonly input: unknown },
    options,
    arm => !clientOnly || isClientArm(arm),
  )

  if (!read.ok) {
    const why = messageRefusal(read.why)
    const refused = new Refused({ why })
    const rejWhy = Option.getOrElse(toRejectedWhy(why), () => ({ _tag: 'Input' as const }))
    const entry: RecordedEntry<M> = {
      command: { _tag: 'Rejected', arm: knownArmTag(rec.machine, message, clientOnly) },
      outcome: { _tag: 'Refused', why: rejWhy },
    }
    return Result.succeed({
      recording: { ...rec, entries: [...rec.entries, entry] },
      result: Result.fail(refused),
    })
  }

  const tag = Option.getOrElse(readMessageTag(message), () => '') as TagOf<M>
  const transition = read.arm as Transition<StateOf<M>, unknown, EmitOfMachine<M>, unknown>
  const supplied = (read.supplied ?? {}) as Readonly<Record<string, unknown>>
  const readerOpts = options?.foreign === undefined ? undefined : { foreign: options.foreign }

  const stepped = stepObserved(
    transition,
    rec.state,
    read.input,
    ...([supplied, readerOpts] as unknown as Parameters<
      typeof stepObserved<StateOf<M>, unknown, EmitOfMachine<M>, unknown>
    > extends [any, any, any, ...infer Rest]
      ? Rest
      : never),
  )

  if (Result.isFailure(stepped)) {
    const { why } = stepped.failure
    if (why._tag === 'Unobservable') {
      // Values such as `Schema.Redacted` are rejected by `stepObserved`'s plain-JSON wire;
      // step via the reference and record redacted writes using the history marker.
      const fallback = runTransitionStep(transition, rec.state, read.input, supplied, readerOpts)
      if (Result.isSuccess(fallback)) {
        const { state: nextState, emitted } = fallback.success
        const writes = fallbackObservedWrites(transition, rec.state, nextState)
        const command = { _tag: 'Sent', arm: tag, input: read.input, supplied } as SentCommand<M>
        const outcome: Outcome<M> = { _tag: 'Admitted', writes, emitted }
        const entry: RecordedEntry<M> = { command, outcome }
        return Result.succeed({
          recording: { ...rec, state: nextState, entries: [...rec.entries, entry] },
          result: Result.succeed({ state: nextState, emitted }),
        })
      }
    }
    if (isStepOneRefusal(why)) {
      const rejWhy = Option.getOrElse(toRejectedWhy(why), () => ({ _tag: 'Input' as const }))
      const entry: RecordedEntry<M> = {
        command: { _tag: 'Rejected', arm: Option.some(tag) },
        outcome: { _tag: 'Refused', why: rejWhy },
      }
      return Result.succeed({
        recording: { ...rec, entries: [...rec.entries, entry] },
        result: Result.fail(stepped.failure),
      })
    }

    const wireWhy = whyToWire(why, rec.machine.stateSchema.ast)
    if (Result.isFailure(wireWhy)) return Result.fail(wireWhy.failure)

    const command = {
      _tag: 'Sent',
      arm: tag,
      input: read.input,
      supplied,
    } as SentCommand<M>
    const outcome: Outcome<M> = { _tag: 'Refused', why: wireWhy.success }
    const entry: RecordedEntry<M> = { command, outcome }
    return Result.succeed({
      recording: { ...rec, entries: [...rec.entries, entry] },
      result: Result.fail(stepped.failure),
    })
  }

  const { state: nextState, emitted, writes } = stepped.success
  const command = {
    _tag: 'Sent',
    arm: tag,
    input: read.input,
    supplied,
  } as SentCommand<M>
  const outcome: Outcome<M> = { _tag: 'Admitted', writes, emitted }
  const entry: RecordedEntry<M> = { command, outcome }
  return Result.succeed({
    recording: { ...rec, state: nextState, entries: [...rec.entries, entry] },
    result: Result.succeed({ state: nextState, emitted }),
  })
}

/** Collect all foreign op `id@version` names referenced in `node`. */
export const collectForeignOps = (
  node: Node.Node,
  out = new Set<string>(),
): ReadonlySet<string> => {
  Node.$match(node, {
    Lit: () => {},
    Path: () => {},
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) out.add(Node.foreignName(op))
      for (const arg of args) collectForeignOps(arg, out)
    },
    If: ({ cond, then, otherwise }) => {
      collectForeignOps(cond, out)
      collectForeignOps(then, out)
      collectForeignOps(otherwise, out)
    },
    Match: ({ on, cases, otherwise }) => {
      collectForeignOps(on, out)
      for (const [, branch] of cases) collectForeignOps(branch, out)
      if (Option.isSome(otherwise)) collectForeignOps(otherwise.value, out)
    },
    Opaque: () => {},
    Rows: ({ over, where, value, set }) => {
      collectForeignOps(Node.rowsSource(over), out)
      if (Option.isSome(where)) collectForeignOps(where.value, out)
      if (Option.isSome(value)) collectForeignOps(value.value, out)
      for (const [, expr] of set) collectForeignOps(expr, out)
    },
  })
  return out
}

/** Compute the `Pins` for a machine over the set of arm tags `usedArms`. */
export const computePins = <M extends AnyMachine>(
  machine: M,
  usedArms: ReadonlyArray<string>,
  foreignIdentities?: Readonly<Record<string, Option.Option<string>>>,
): Effect.Effect<Pins, HistoryEncodeError> =>
  Effect.gen(function* () {
    const stateHash = yield* schemaFingerprint(machine.stateSchema).pipe(
      Effect.mapError(err => new HistoryEncodeError({ phase: 'hash', detail: String(err) })),
    )
    const arms: Record<string, Option.Option<Digest<'transition'>>> = {}
    const foreignSet = new Set<string>()
    const uniqueArms = [...new Set(usedArms)].sort()

    for (const tag of uniqueArms) {
      const arm = machine.transitions[tag] as
        | Transition<unknown, unknown, unknown, unknown>
        | undefined
      if (arm === undefined) continue
      const hashed = yield* transitionFingerprint(arm).pipe(
        Effect.map(Option.some),
        Effect.catch(() => Effect.succeed(Option.none<Digest<'transition'>>())),
      )
      arms[tag] = hashed
      for (const part of transitionParts({ ...arm, ensures: Option.none() })) {
        collectForeignOps(part.node, foreignSet)
      }
    }

    const foreign: Record<string, Option.Option<string>> = {}
    for (const id of [...foreignSet].sort()) {
      foreign[id] = foreignIdentities?.[id] ?? Option.none()
    }

    return { stateSchema: stateHash, arms, foreign }
  })

/** Finalize a `Recording<M>` into a pinned, branded `Recorded<M>` history. */
export const finish = <M extends AnyMachine>(
  rec: Recording<M>,
  options?: { readonly foreignIdentities?: Readonly<Record<string, Option.Option<string>>> },
): Effect.Effect<Recorded<M>, HistoryEncodeError> =>
  Effect.gen(function* () {
    const usedArms: Array<string> = []
    for (const entry of rec.entries) {
      if (entry.command._tag === 'Sent') usedArms.push(entry.command.arm)
    }
    const pins = yield* computePins(rec.machine, usedArms, options?.foreignIdentities)
    return brandHistory({
      _tag: 'Recorded' as const,
      format: FORMAT,
      mode: rec.mode,
      pins,
      previous: rec.previous,
      start: rec.start,
      entries: rec.entries,
    })
  })

const hasRestorableDecl = (ast: SchemaAST.AST, seen = new Set<SchemaAST.AST>()): boolean => {
  if (seen.has(ast)) return false
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const check = (a: SchemaAST.AST) => hasRestorableDecl(a, seen)
  if (SchemaAST.isDeclaration(cur)) {
    return (
      representationOf(cur) === 'effect/schema/BigDecimal' ||
      Option.isSome(classFields(cur)) ||
      cur.typeParameters.some(check)
    )
  }
  if (SchemaAST.isUnion(cur)) return cur.types.some(check)
  if (SchemaAST.isObjects(cur)) {
    return (
      cur.propertySignatures.some(p => check(p.type)) ||
      cur.indexSignatures.some(s => check(s.type))
    )
  }
  if (SchemaAST.isArrays(cur)) return cur.elements.some(check) || cur.rest.some(check)
  return false
}

const restoreClass = (cur: SchemaAST.Declaration, inner: unknown, fallback: unknown): unknown => {
  const describe = cur.annotations?.['~constructor']
  const link =
    typeof describe === 'function'
      ? (describe(cur.typeParameters) as { readonly link?: unknown } | undefined)?.link
      : undefined
  if (
    link instanceof SchemaAST.Link &&
    link.transformation instanceof SchemaTransformation.Transformation
  ) {
    try {
      const schema = Schema.make(
        SchemaAST.decodeTo(SchemaAST.unknown, SchemaAST.unknown, link.transformation),
      ) as Schema.Codec<unknown, unknown>
      return Schema.decodeUnknownSync(schema)(inner)
    } catch {
      return fallback
    }
  }
  return fallback
}

const restoreForAst = (ast: SchemaAST.AST, value: unknown): unknown => {
  if (value === null || typeof value !== 'object') return value
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  if (SchemaAST.isDeclaration(cur)) {
    if (representationOf(cur) === 'effect/schema/BigDecimal') {
      if (BigDecimal.isBigDecimal(value)) return value
      return isPlainRecord(value) &&
        typeof value.value === 'bigint' &&
        typeof value.scale === 'number'
        ? BigDecimal.make(value.value, value.scale)
        : value
    }
    const cls = classFields(cur)
    if (Option.isSome(cls) && isPlainRecord(value)) {
      return restoreClass(cur, restoreForAst(cls.value, value), value)
    }
    const opt = optionInner(cur)
    if (Option.isSome(opt) && !(value instanceof Set)) {
      const held = readHeld(value)
      if (held !== value) return held === null ? value : Option.some(restoreForAst(opt.value, held))
    }
    const map = mapOf(cur)
    if (Option.isSome(map) && value instanceof Map) {
      return new Map(
        Array.from(value.entries(), ([k, v]) => [
          restoreForAst(map.value.key, k),
          restoreForAst(map.value.value, v),
        ]),
      )
    }
    const keyed = keyedListOf(cur)
    if (Option.isSome(keyed) && isHeldList(value)) {
      const rowAst = keyed.value.list.rest[0]
      if (rowAst !== undefined) {
        const rebuilt = value.rebuild(value.toArray().map(r => restoreForAst(rowAst, r)))
        return isRefusal(rebuilt) ? value : rebuilt
      }
    }
    return value
  }
  if (SchemaAST.isUnion(cur)) {
    for (const m of cur.types) {
      const next = restoreForAst(m, value)
      if (next !== value) return next
    }
    return value
  }
  if (SchemaAST.isArrays(cur) && Array.isArray(value)) {
    return value.map((item, i) => {
      const el = childElementAst(cur, i)
      return el === undefined ? item : restoreForAst(el, item)
    })
  }
  if (SchemaAST.isObjects(cur) && isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    let changed = false
    for (const k of Object.keys(value)) {
      const child =
        cur.propertySignatures.find(p => p.name === k)?.type ?? cur.indexSignatures[0]?.type
      const next = child === undefined ? value[k] : restoreForAst(child, value[k])
      changed ||= !Object.is(next, value[k])
      out[k] = next
    }
    return changed ? out : value
  }
  return value
}

/** Restore immutable `BigDecimal` / `Schema.Class` instances after `snapshotHistory` plain-clones them. */
export const restoreSnapshottedHistory = <M extends AnyMachine>(
  machine: M,
  h: Decoded<M>,
): Decoded<M> => {
  const stateAst = SchemaAST.toType(machine.stateSchema.ast)
  const needsState = hasRestorableDecl(stateAst)
  const needsArm = Object.values(machine.transitions).some(raw => {
    const arm = raw as Transition<unknown, unknown, unknown, unknown>
    return (
      Option.exists(arm.inputSchema, s => hasRestorableDecl(SchemaAST.toType(s.ast))) ||
      Option.exists(arm.suppliedSchema, s => hasRestorableDecl(SchemaAST.toType(s.ast)))
    )
  })
  if (!needsState && !needsArm) return h
  const restoreWrites = (writes: ReadonlyArray<ObservedWrite>) =>
    needsState
      ? writes.map(w => {
          const tAst = writeValueAst(stateAst, w)
          return tAst !== undefined && 'value' in w
            ? { ...w, value: restoreForAst(tAst, w.value) }
            : w
        })
      : writes
  const restoreOutcome = <O extends Outcome<M> | RejectedOutcome>(o: O): O => {
    switch (o._tag) {
      case 'Admitted':
        return { ...o, writes: restoreWrites(o.writes) } as O
      case 'Refused':
        return o
      default:
        return o satisfies never
    }
  }
  const restoreCmd = <C extends Command<M>>(cmd: C): C => {
    switch (cmd._tag) {
      case 'Sent': {
        if (!needsArm || !Object.hasOwn(machine.transitions, cmd.arm)) return cmd
        const arm = machine.transitions[cmd.arm] as Transition<unknown, unknown, unknown, unknown>
        const restoreOpt = (s: Option.Option<Schema.Top>, v: unknown) =>
          Option.isSome(s) ? restoreForAst(SchemaAST.toType(s.value.ast), v) : v
        return {
          ...cmd,
          input: restoreOpt(arm.inputSchema, cmd.input),
          supplied: restoreOpt(arm.suppliedSchema, cmd.supplied),
        }
      }
      case 'Raw':
      case 'Rejected':
        return cmd
      default:
        return cmd satisfies never
    }
  }
  const start = needsState ? (restoreForAst(stateAst, h.start) as StateOf<M>) : h.start
  const mapEntry = <
    E extends { readonly command: Command<M>; readonly outcome: Outcome<M> | RejectedOutcome },
  >(
    e: E,
  ): E => ({
    ...e,
    command: restoreCmd(e.command),
    outcome: restoreOutcome(e.outcome),
  })
  const restoreExpect = (expect: Expectation<M>): Expectation<M> =>
    Match.valueTags(expect, {
      Exact: ({ outcome }) => ({ _tag: 'Exact' as const, outcome: restoreOutcome(outcome) }),
      Admitted: a => a,
      Refused: r => r,
    })
  return Match.valueTags(h, {
    Recorded: rec => ({ ...rec, start, entries: rec.entries.map(mapEntry) }),
    Authored: auth => ({
      ...auth,
      start,
      entries: auth.entries.map(e => ({
        command: restoreCmd(e.command),
        expect: restoreExpect(e.expect),
      })),
    }),
    Generated: gen => ({ ...gen, start, entries: gen.entries.map(mapEntry) }),
    Witness: wit => ({ ...wit, start, entries: wit.entries.map(mapEntry) }),
  })
}
