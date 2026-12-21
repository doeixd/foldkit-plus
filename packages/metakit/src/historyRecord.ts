/** Recording a live machine run into a `Recorded<M>` history (`recording`, `record`, `finish`). */
import { Effect, Option, Result, type SchemaAST } from 'effect'
import { readHeld } from './build.js'
import type { Digest } from './hash.js'
import { dispatched, type MessageWhy } from './loweredStep.js'
import { isClientArm } from './machineTypes.js'
import * as Node from './node.js'
import { wrap } from './ops/core.js'
import type { ForeignImplementations } from './ops/eval.js'
import * as Path from './path.js'
import { schemaFingerprint } from './schemaInterface.js'
import { transitionFingerprint, transitionParts } from './transitionHash.js'
import { stepObserved } from './transitionObserve.js'
import type { ObservedWrite } from './transitionObserveSchema.js'
import { step as runTransitionStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { Refused, Why, type StepResult } from './transitionStep.js'
import { sanitizeValue } from './historyEncode.js'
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

/** Resolve all required foreign operation identities for `arms`, returning `None` if any is missing. */
export const resolveRequiredForeign = (
  machine: AnyMachine,
  arms: ReadonlyArray<string>,
  foreignIdentities: Readonly<Record<string, Option.Option<string>>>,
): Option.Option<Readonly<Record<string, string>>> => {
  const required = new Set<string>()
  for (const tag of arms) {
    const arm = machine.transitions[tag] as
      | Transition<unknown, unknown, unknown, unknown>
      | undefined
    if (arm === undefined) continue
    for (const part of transitionParts({ ...arm, ensures: Option.none() })) {
      collectForeignOps(part.node, required)
    }
  }
  const resolved: Record<string, string> = {}
  for (const opName of [...required].sort()) {
    const idOpt = foreignIdentities[opName]
    if (idOpt === undefined || Option.isNone(idOpt)) return Option.none()
    resolved[opName] = idOpt.value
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

const ROWS_OVER_TAGS = new Set<Node.RowsOver['_tag']>(['List', 'Related'])
const NODE_TAGS = new Set<Node.Node['_tag']>([
  'Lit',
  'Path',
  'Call',
  'If',
  'Match',
  'Opaque',
  'Rows',
])

const readOption = <A>(value: unknown): Option.Option<A> => {
  if (value === null || typeof value !== 'object' || value instanceof Set) return Option.none()
  const held = readHeld(value)
  return held !== value && held !== null ? Option.some(held as A) : Option.none()
}

export const makeSnapshotExpr = (
  cloneValue: (value: unknown, seen?: Map<object, unknown>) => unknown,
) => {
  const snapshotRowsOver = (over: unknown, seen: Map<object, unknown>): Node.RowsOver => {
    if (over === null || typeof over !== 'object') return over as Node.RowsOver
    const raw = over as Readonly<Record<string, unknown>>
    const tag = raw._tag
    if (typeof tag !== 'string' || !ROWS_OVER_TAGS.has(tag as Node.RowsOver['_tag'])) {
      return cloneValue(over, seen) as Node.RowsOver
    }
    return Object.freeze(
      Node.RowsOver.$match({ ...raw, _tag: tag } as Node.RowsOver, {
        List: ({ list }) => Node.RowsOver.List({ list: snapshotNode(list, seen) }),
        Related: ({ of: ofNode, relation, ref, id, cardinality }) =>
          Node.RowsOver.Related({
            of: snapshotNode(ofNode, seen),
            relation,
            ...(ref !== undefined ? { ref } : {}),
            ...(id !== undefined ? { id } : {}),
            ...(cardinality !== undefined ? { cardinality } : {}),
          }),
      }),
    )
  }

  const snapshotNode = (node: unknown, seen = new Map<object, unknown>()): Node.Node => {
    if (node === null || typeof node !== 'object') return node as Node.Node
    const existing = seen.get(node)
    if (existing !== undefined) return existing as Node.Node
    const raw = node as Readonly<Record<string, unknown>>
    const tag = raw._tag
    if (typeof tag !== 'string' || !NODE_TAGS.has(tag as Node.Node['_tag'])) {
      return cloneValue(node, seen) as Node.Node
    }
    const snap = { ...raw, _tag: tag } as Node.Node
    const labelProp = snap.label !== undefined ? { label: snap.label } : {}
    const out = Node.$match(snap, {
      Lit: ({ value }) => Node.Lit({ value: cloneValue(value, seen), ...labelProp }),
      Path: ({ segments, ast, bound, set, root, forms }) =>
        Node.Path({
          segments: cloneValue(segments, seen) as ReadonlyArray<string>,
          ast: readOption<SchemaAST.AST>(ast),
          ...(bound !== undefined ? { bound } : {}),
          ...(set !== undefined ? { set } : {}),
          ...(root !== undefined ? { root } : {}),
          ...(forms !== undefined ? { forms: Object.freeze([...forms]) } : {}),
          ...labelProp,
        }),
      Call: ({ op, args }) =>
        Node.Call({
          op,
          args: Array.isArray(args)
            ? Object.freeze(args.map(a => snapshotNode(a, seen)))
            : Object.freeze([]),
          ...labelProp,
        }),
      If: ({ cond, then: thenNode, otherwise }) =>
        Node.If({
          cond: snapshotNode(cond, seen),
          then: snapshotNode(thenNode, seen),
          otherwise: snapshotNode(otherwise, seen),
          ...labelProp,
        }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: snapshotNode(on, seen),
          cases: Array.isArray(cases)
            ? Object.freeze(
                cases.map(c =>
                  Array.isArray(c)
                    ? (Object.freeze([c[0] as string, snapshotNode(c[1], seen)]) as readonly [
                        string,
                        Node.Node,
                      ])
                    : (cloneValue(c, seen) as readonly [string, Node.Node]),
                ),
              )
            : Object.freeze([]),
          otherwise: Option.map(readOption<unknown>(otherwise), o => snapshotNode(o, seen)),
          ...labelProp,
        }),
      Opaque: ({ name, reads, run }) =>
        Node.Opaque({
          name,
          reads: Option.map(
            readOption<unknown>(reads),
            r => cloneValue(r, seen) as ReadonlyArray<ReadonlyArray<string>>,
          ),
          run,
          ...labelProp,
        }),
      Rows: ({ fold, over, where, value, set, op, binder }) =>
        Node.Rows({
          fold,
          over: snapshotRowsOver(over, seen),
          where: Option.map(readOption<unknown>(where), w => snapshotNode(w, seen)),
          value: Option.map(readOption<unknown>(value), v => snapshotNode(v, seen)),
          set: Array.isArray(set)
            ? Object.freeze(
                set.map(s =>
                  Array.isArray(s)
                    ? (Object.freeze([s[0] as string, snapshotNode(s[1], seen)]) as readonly [
                        string,
                        Node.Node,
                      ])
                    : (cloneValue(s, seen) as readonly [string, Node.Node]),
                ),
              )
            : Object.freeze([]),
          ...(op !== undefined ? { op } : {}),
          binder,
          ...labelProp,
        }),
    })
    Object.freeze(out)
    seen.set(node, out)
    return out
  }

  return (expr: unknown): unknown => {
    const node =
      typeof expr === 'object' && expr !== null
        ? snapshotNode((expr as Readonly<Record<string, unknown>>).node)
        : undefined
    return Object.freeze(wrap(node as Node.Node))
  }
}
