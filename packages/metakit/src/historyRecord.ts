/** Recording a live machine run into a `Recorded<M>` history (`recording`, `record`, `finish`). */
import {
  BigDecimal,
  Effect,
  Option,
  Redacted,
  Result,
  Schema,
  SchemaAST,
  SchemaTransformation,
} from 'effect'
import { optionInner } from './absenceShape.js'
import { readHeld } from './build.js'
import type { Digest } from './hash.js'
import { dispatched, type MessageWhy } from './loweredStep.js'
import { records as recordsSchemaOf } from './machineRecords.js'
import { isClientArm } from './machineTypes.js'
import { memberName } from './member.js'
import * as Node from './node.js'
import type { ForeignImplementations } from './ops/eval.js'
import * as Path from './path.js'
import { keyedListOf } from './pathSchema.js'
import { isHeldList } from './pathStore.js'
import { schemaFingerprint } from './schemaInterface.js'
import { transitionFingerprint, transitionParts } from './transitionHash.js'
import { copying, isStop } from './stateCopy.js'
import { copyUnder } from './stateCopyForms.js'
import { stepObserved } from './transitionObserve.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import { step as runTransitionStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { Refused, Why, type StepResult } from './transitionStep.js'
import { classFields } from './wholeCheckForms.js'
import { sanitizeValue } from './historyEntryEncode.js'
import { mergeUnionMatches, setOwnSafe } from './historyEscape.js'
import { getMachineCodecs } from './historySchema.js'
import {
  brandHistory,
  FORMAT,
  HistoryEncodeError,
  HistorySchemaError,
  UnrecordableError,
  type AnyMachine,
  type EmitOfMachine,
  type HistoryMode,
  type Outcome,
  type Pins,
  type Recorded,
  type RecordedEntry,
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
  const built = getMachineCodecs(machine)
  if (Result.isFailure(built)) return Result.fail(built.failure)
  // What a later step runs on is what the history starts from, whatever the caller does to its own value;
  // a start that cannot be read is refused by the first step.
  const held = Option.getOrElse(copied(machine.stateSchema, start), () => start)
  return Result.succeed({
    machine,
    mode: options?.mode ?? 'host',
    previous: options?.previous ?? Option.none(),
    start: held,
    state: held,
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

/** `value` read once under `schema` into a frozen copy, or none where it cannot be read. */
const copied = <A>(
  schema: Schema.Codec<A, unknown, unknown, unknown>,
  value: A,
): Option.Option<A> => {
  const copy = copyUnder(SchemaAST.toType(schema.ast), value, undefined, copying())
  // cast: a copy that is no `Stop` is what was read of an `A`
  return isStop(copy) ? Option.none() : Option.some(copy as A)
}

const copiedUnder = <A>(
  schema: Option.Option<Schema.Codec<A, unknown, unknown, unknown>>,
  value: A,
): Option.Option<A> =>
  Option.match(schema, { onNone: () => Option.some(value), onSome: each => copied(each, value) })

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
  // cast: `memberName` gives the key the arm has among the machine's own transitions
  const nameOf = (arm: { readonly name: string }) =>
    memberName(rec.machine.transitions, arm, 'History.record', 'arm') as TagOf<M>
  // The arm dispatch looked up, named by the arm itself: the message's tag is never read again.
  let named: Option.Option<TagOf<M>> = Option.none()
  const read = dispatched(
    rec.machine.transitions,
    message as { readonly _tag: string; readonly input: unknown },
    options,
    arm => {
      if (clientOnly && !isClientArm(arm)) return false
      named = Option.some(nameOf(arm))
      return true
    },
  )

  if (!read.ok) {
    const why = messageRefusal(read.why)
    const refused = new Refused({ why })
    const rejWhy = Option.getOrElse(toRejectedWhy(why), () => ({ _tag: 'Input' as const }))
    const entry: RecordedEntry<M> = {
      command: { _tag: 'Rejected', arm: named },
      outcome: { _tag: 'Refused', why: rejWhy },
    }
    return Result.succeed({
      recording: { ...rec, entries: [...rec.entries, entry] },
      result: Result.fail(refused),
    })
  }

  const tag = nameOf(read.arm)
  const transition = read.arm as Transition<StateOf<M>, unknown, EmitOfMachine<M>, unknown>
  const given = (read.supplied ?? {}) as Readonly<Record<string, unknown>>
  // The step runs on the copies the entry keeps, so the history holds what ran.
  const inputCopy = copiedUnder(transition.inputSchema, read.input)
  const suppliedCopy = copiedUnder(transition.suppliedSchema, given)
  const input = Option.getOrElse(inputCopy, () => read.input)
  const supplied = Option.getOrElse(suppliedCopy, () => given)

  const stepped = stepObserved(
    transition,
    rec.state,
    input,
    ...([supplied, options] as unknown as Parameters<
      typeof stepObserved<StateOf<M>, unknown, EmitOfMachine<M>, unknown>
    > extends [any, any, any, ...infer Rest]
      ? Rest
      : never),
  )

  // A value the copy could not read and the step then could answered two ways: no entry says what ran.
  if (Option.isNone(inputCopy) || Option.isNone(suppliedCopy)) {
    const refusedAlike = Result.isFailure(stepped) && isStepOneRefusal(stepped.failure.why)
    if (!refusedAlike)
      return Result.fail(new UnrecordableError({ reason: 'unencodable', at: [tag] }))
  }

  if (Result.isFailure(stepped)) {
    const { why } = stepped.failure
    if (why._tag === 'Unobservable') {
      // Values such as `Schema.Redacted` are rejected by `stepObserved`'s plain-JSON wire;
      // step via the reference and record redacted writes using the history marker.
      const fallback = runTransitionStep(transition, rec.state, input, supplied, options)
      if (Result.isSuccess(fallback)) {
        const { state: nextState, emitted } = fallback.success
        const writes = fallbackObservedWrites(transition, rec.state, nextState)
        const command = { _tag: 'Sent', arm: tag, input, supplied } as SentCommand<M>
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
      input,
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
    input,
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

/** Resolve all required foreign operation identities for `arms`, returning `None` if any is missing. */
export const resolveRequiredForeign = (
  machine: AnyMachine,
  arms: ReadonlyArray<string>,
  foreignIdentities: Readonly<Record<string, Option.Option<string>>>,
): Option.Option<Readonly<Record<string, string>>> => {
  const required = new Set<string>()
  for (const tag of arms) {
    if (!Object.hasOwn(machine.transitions, tag)) continue
    const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
    for (const part of transitionParts({ ...arm, ensures: Option.none() })) {
      collectForeignOps(part.node, required)
    }
  }
  const resolved: Record<string, string> = {}
  for (const opName of [...required].sort()) {
    const idOpt = Object.hasOwn(foreignIdentities, opName) ? foreignIdentities[opName] : undefined
    if (idOpt === undefined || Option.isNone(idOpt)) return Option.none()
    setOwnSafe(resolved, opName, idOpt.value)
  }
  return Option.some(resolved)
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
      if (!Object.hasOwn(machine.transitions, tag)) continue
      const arm = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
      const hashed = yield* transitionFingerprint(arm).pipe(
        Effect.map(Option.some),
        Effect.catch(() => Effect.succeed(Option.none<Digest<'transition'>>())),
      )
      setOwnSafe(arms, tag, hashed)
      for (const part of transitionParts({ ...arm, ensures: Option.none() })) {
        collectForeignOps(part.node, foreignSet)
      }
    }

    const foreign: Record<string, Option.Option<string>> = {}
    for (const id of [...foreignSet].sort()) {
      const idOpt =
        foreignIdentities !== undefined && Object.hasOwn(foreignIdentities, id)
          ? foreignIdentities[id]!
          : Option.none<string>()
      setOwnSafe(foreign, id, idOpt)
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

export interface ArmSnapshotAsts {
  readonly input: SchemaAST.AST | undefined
  readonly supplied: SchemaAST.AST | undefined
  readonly emitted: SchemaAST.AST | undefined
}

/** Reconstruct and freeze a `Schema.Class` instance strictly, failing loudly on error (L2). */
export const restoreClassStrict = (cur: SchemaAST.Declaration, inner: unknown): unknown => {
  const describe = cur.annotations?.['~constructor']
  const link =
    typeof describe === 'function'
      ? (describe(cur.typeParameters) as { readonly link?: unknown } | undefined)?.link
      : undefined
  if (
    !(link instanceof SchemaAST.Link) ||
    !(link.transformation instanceof SchemaTransformation.Transformation)
  ) {
    throw new Error('[metakit/history] Schema.Class cannot be restored without a constructor link')
  }
  const schema = Schema.make(
    SchemaAST.decodeTo(SchemaAST.unknown, SchemaAST.unknown, link.transformation),
  ) as Schema.Codec<unknown, unknown>
  return Object.freeze(Schema.decodeUnknownSync(schema)(inner))
}

/**
 * Resolve every keyed-list row AST matching `keyField` across unions (preserving all
 * matching branches via `mergeUnionMatches`, never picking only the first branch — M2).
 */
export const findKeyedRowAstForList = (
  ast: SchemaAST.AST | undefined,
  keyField: string,
  seen = new Set<SchemaAST.AST>(),
): SchemaAST.AST | undefined => {
  if (ast === undefined || seen.has(ast)) return undefined
  seen.add(ast)
  const cur = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const opt = optionInner(cur)
  if (Option.isSome(opt)) return findKeyedRowAstForList(opt.value, keyField, seen)
  const keyed = keyedListOf(cur)
  if (Option.isSome(keyed) && keyed.value.field === keyField) return keyed.value.list.rest[0]
  if (SchemaAST.isUnion(cur)) {
    const matches: Array<SchemaAST.AST> = []
    for (const m of cur.types) {
      const row = findKeyedRowAstForList(m, keyField, new Set(seen))
      if (row !== undefined) matches.push(row)
    }
    return mergeUnionMatches(matches)
  }
  return undefined
}

export const findClassMatchInUnion = (
  union: SchemaAST.Union,
  value: object,
): { readonly decl: SchemaAST.Declaration; readonly fields: SchemaAST.AST } | undefined => {
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) return undefined
  for (const m of union.types) {
    const cur = SchemaAST.isSuspend(m) ? m.thunk() : m
    if (!SchemaAST.isDeclaration(cur)) continue
    const cls = classFields(cur)
    if (Option.isNone(cls)) continue
    if (Schema.is(Schema.make(cur))(value)) return { decl: cur, fields: cls.value }
  }
  return undefined
}

export const armAstsOf = (
  machine: AnyMachine | undefined,
  armTag: string | undefined,
  cache: Map<string, ArmSnapshotAsts>,
): ArmSnapshotAsts | undefined => {
  if (
    machine === undefined ||
    armTag === undefined ||
    !Object.hasOwn(machine.transitions, armTag)
  ) {
    return undefined
  }
  const existing = cache.get(armTag)
  if (existing !== undefined) return existing
  const arm = machine.transitions[armTag] as Transition<unknown, unknown, unknown, unknown>
  let emitted: SchemaAST.AST | undefined
  if (arm.emits.length > 0) {
    try {
      emitted = SchemaAST.toType(recordsSchemaOf(arm).ast)
    } catch {
      emitted = undefined
    }
  }
  const built: ArmSnapshotAsts = {
    input: Option.isSome(arm.inputSchema) ? SchemaAST.toType(arm.inputSchema.value.ast) : undefined,
    supplied: Option.isSome(arm.suppliedSchema)
      ? SchemaAST.toType(arm.suppliedSchema.value.ast)
      : undefined,
    emitted,
  }
  cache.set(armTag, built)
  return built
}

/** Whether `value` contains any mutable native built-in (`Date`, `URL`, `Map`, `Set`) anywhere inside it (H2). */
export const containsMutableBuiltin = (value: unknown, seen = new Set<object>()): boolean => {
  if (value === null || typeof value !== 'object') return false
  if (
    value instanceof Date ||
    value instanceof URL ||
    value instanceof Map ||
    value instanceof Set
  ) {
    return true
  }
  if (Redacted.isRedacted(value) || BigDecimal.isBigDecimal(value)) return false
  if (seen.has(value)) return false
  seen.add(value)
  if (isHeldList(value)) {
    const rows = value.toArray()
    for (let i = 0; i < rows.length; i++) {
      if (containsMutableBuiltin(rows[i], seen)) return true
    }
    return false
  }
  const held = readHeld(value)
  if (held !== value) return held !== null && containsMutableBuiltin(held, seen)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (containsMutableBuiltin(value[i], seen)) return true
    }
    return false
  }
  for (const k of Object.keys(value)) {
    if (containsMutableBuiltin((value as Readonly<Record<string, unknown>>)[k], seen)) return true
  }
  return false
}
