/**
 * Authoring (`History.author`, `Expect`) and adopting (`History.adopt`) histories.
 *
 * Arms are named by their typed reference (`machine.transitions.<Tag>`), never
 * by string; input, supplied values, and post-step predicate paths are inferred
 * from the arm with no casts.
 */
import { Match, Option, Result, Schema, SchemaAST } from 'effect'
import type { ClientTransitions, InputOf, SuppliedOf } from './machineTypes.js'
import * as Path from './path.js'
import type { Expr, PathAccessor } from './path.js'
import type { Transition, TransitionPostEnv, TransitionPostPaths } from './transitionShape.js'
import {
  AdoptError,
  brandHistory,
  FORMAT,
  isBrandedHistory,
  type AnyMachine,
  type Authored,
  type AuthoredEntry,
  type EmitOfMachine,
  type Expectation,
  type HistoryMode,
  type Outcome,
  type PostPredicate,
  type RunHistory,
  type SentCommand,
  type StateOf,
  type StatePredicate,
  type TransitionsOf,
} from './historyTypes.js'
import type { WhyPattern, WhyWire } from './historyWire.js'
import { WhyWire as WhyWireSchema } from './historyWire.js'

/** A predicate builder resolved by `author` against the arm's `{ state, input, supplied, next }` paths. */
export type PostPredicateBuilder<State, Input, Supplied> = (
  paths: TransitionPostPaths<State, Input, Supplied>,
) => Expr<TransitionPostEnv<State, Input, Supplied>, boolean | null>

/** A state invariant builder resolved by `author` against `state` paths. */
export type StatePredicateBuilder<State> = (
  state: PathAccessor<State, State>,
) => Expr<State, boolean | null>

/** Expectation input accepted by `AuthorBuilder.send` and `sendRaw`. */
export type ExpectSpec<State, Input, Supplied, Emit> =
  | { readonly _tag: 'Exact'; readonly outcome: Outcome<AnyMachine> }
  | {
      readonly _tag: 'AdmittedSpec'
      readonly predicates: ReadonlyArray<PostPredicateBuilder<State, Input, Supplied>>
      readonly emitted: Option.Option<ReadonlyArray<Emit>>
    }
  | { readonly _tag: 'Refused'; readonly pattern: WhyPattern }

type WhyCaseLike = (typeof WhyWireSchema.cases)[keyof typeof WhyWireSchema.cases]

const normalizePattern = (input: WhyPattern | WhyWire['_tag'] | WhyCaseLike): WhyPattern => {
  if (typeof input === 'string') return { _tag: input }
  if ('fields' in input) {
    const tagAst = input.fields._tag.ast
    const literal = SchemaAST.isLiteral(tagAst) ? tagAst.literal : undefined
    return { _tag: literal as WhyWire['_tag'] }
  }
  return input
}

/** Constructors for authored step expectations. */
export const Expect = {
  /** Expect an exact outcome (writes + emitted records, or exact refusal fields). */
  exact: <M extends AnyMachine>(
    outcome: Outcome<M>,
  ): { readonly _tag: 'Exact'; readonly outcome: Outcome<AnyMachine> } => ({
    _tag: 'Exact',
    outcome: outcome as Outcome<AnyMachine>,
  }),

  /** Expect an admitted step satisfying every predicate (and optional exact emitted records). */
  admitted: <State, Input, Supplied, Emit = never>(
    ...args:
      | ReadonlyArray<PostPredicateBuilder<State, Input, Supplied>>
      | readonly [
          {
            readonly predicates?: ReadonlyArray<PostPredicateBuilder<State, Input, Supplied>>
            readonly emitted?: ReadonlyArray<Emit>
          },
        ]
  ): ExpectSpec<State, Input, Supplied, Emit> => {
    if (args.length === 1 && typeof args[0] === 'object' && args[0] !== null) {
      const opts = args[0]
      return {
        _tag: 'AdmittedSpec',
        predicates: opts.predicates ?? [],
        emitted: Option.fromUndefinedOr(opts.emitted),
      }
    }
    return {
      _tag: 'AdmittedSpec',
      predicates: args as ReadonlyArray<PostPredicateBuilder<State, Input, Supplied>>,
      emitted: Option.none(),
    }
  },

  /** Expect a refused step matching a `WhyWire` tag, `WhyWire.cases.*` schema, or field pattern. */
  refused: (
    pattern: WhyPattern | WhyWire['_tag'] | WhyCaseLike,
  ): { readonly _tag: 'Refused'; readonly pattern: WhyPattern } => ({
    _tag: 'Refused',
    pattern: normalizePattern(pattern),
  }),
} as const

type AllowedTransitions<M extends AnyMachine, Mode extends HistoryMode> = Mode extends 'client'
  ? ClientTransitions<TransitionsOf<M>>
  : TransitionsOf<M>

type AllowedArm<M extends AnyMachine, Mode extends HistoryMode> = AllowedTransitions<
  M,
  Mode
>[keyof AllowedTransitions<M, Mode> & string]

type SendSuppliedArgs<Arm> = [keyof SuppliedOf<Arm>] extends [never]
  ? [options?: { readonly supplied?: Readonly<Record<string, never>> }]
  : [options: { readonly supplied: NoInfer<SuppliedOf<Arm>> }]

/** Immutable fluent builder for an `Authored<M>` history. */
export interface AuthorBuilder<M extends AnyMachine, Mode extends HistoryMode = 'host'> {
  /** Add a state invariant checked at the start state and after every admitted entry. */
  readonly invariant: (predicate: StatePredicateBuilder<StateOf<M>>) => AuthorBuilder<M, Mode>

  /** Append a typed command for an arm of `M`, inferring input, supplied values, and predicate paths. */
  readonly send: <Arm extends AllowedArm<M, Mode>>(
    arm: Arm,
    input: NoInfer<InputOf<Arm>>,
    expect: ExpectSpec<
      StateOf<M>,
      NoInfer<InputOf<Arm>>,
      NoInfer<SuppliedOf<Arm>>,
      EmitOfMachine<M>
    >,
    ...args: SendSuppliedArgs<Arm>
  ) => AuthorBuilder<M, Mode>

  /** Append an undecoded raw JSON command (e.g. to test malformed bodies). */
  readonly sendRaw: (
    raw: { readonly message: unknown; readonly supplied?: unknown },
    expect: ExpectSpec<StateOf<M>, unknown, unknown, EmitOfMachine<M>>,
  ) => AuthorBuilder<M, Mode>

  /** Finish and return the branded `Authored<M>` history. */
  readonly done: () => Authored<M>
}

const makePostPaths = <State, Input, Supplied>(
  machine: AnyMachine,
  arm: Transition<State, Input, unknown, Supplied> | undefined,
): TransitionPostPaths<State, Input, Supplied> => {
  type Env = TransitionPostEnv<State, Input, Supplied>
  const stateAst = Option.some(machine.stateSchema.ast)
  const inputAst = arm !== undefined ? Option.map(arm.inputSchema, s => s.ast) : Option.none()
  const suppliedAst = arm !== undefined ? Option.map(arm.suppliedSchema, s => s.ast) : Option.none()
  return {
    state: Path.accessor<Env, State>(['state'], stateAst),
    next: Path.accessor<Env, State>(['next'], stateAst),
    input: Path.accessor<Env, Input>(['input'], inputAst),
    supplied: Path.accessor<Env, Supplied>(['supplied'], suppliedAst),
  }
}

const resolveExpect = <M extends AnyMachine>(
  machine: M,
  arm: Transition<unknown, unknown, unknown, unknown> | undefined,
  spec: ExpectSpec<any, any, any, any>,
): Expectation<M> =>
  Match.valueTags(spec, {
    Exact: ({ outcome }): Expectation<M> => ({ _tag: 'Exact', outcome: outcome as Outcome<M> }),
    AdmittedSpec: ({ predicates, emitted }): Expectation<M> => {
      const paths = makePostPaths(machine, arm)
      return {
        _tag: 'Admitted',
        predicates: predicates.map(fn => fn(paths) as PostPredicate<M>),
        emitted: emitted as Option.Option<ReadonlyArray<EmitOfMachine<M>>>,
      }
    },
    Refused: ({ pattern }): Expectation<M> => ({ _tag: 'Refused', pattern }),
  })

const findArmTag = (machine: AnyMachine, arm: unknown): string => {
  for (const [tag, candidate] of Object.entries(machine.transitions)) {
    if (candidate === arm) return tag
  }
  throw new Error(
    '[metakit/history] author.send: the transition given is not an arm of this machine',
  )
}

const makeBuilder = <M extends AnyMachine, Mode extends HistoryMode>(
  machine: M,
  start: StateOf<M>,
  mode: Mode,
  invariants: ReadonlyArray<StatePredicate<M>>,
  entries: ReadonlyArray<AuthoredEntry<M>>,
): AuthorBuilder<M, Mode> => ({
  invariant: predicate => {
    const statePaths = Path.from(machine.stateSchema as Schema.Codec<StateOf<M>>)
    const expr = predicate(statePaths)
    return makeBuilder(machine, start, mode, [...invariants, expr], entries)
  },

  send: (arm, input, expect, ...args) => {
    const tag = findArmTag(machine, arm)
    const tr = machine.transitions[tag] as Transition<unknown, unknown, unknown, unknown>
    const supplied = (args[0]?.supplied ?? {}) as Readonly<Record<string, unknown>>
    const command = {
      _tag: 'Sent',
      arm: tag,
      input,
      supplied,
    } as SentCommand<M>
    const resolved = resolveExpect(machine, tr, expect)
    return makeBuilder(machine, start, mode, invariants, [
      ...entries,
      { command, expect: resolved },
    ])
  },

  sendRaw: (raw, expect) => {
    const command = {
      _tag: 'Raw' as const,
      message: raw.message,
      ...(raw.supplied === undefined ? {} : { supplied: raw.supplied }),
    }
    const resolved = resolveExpect(machine, undefined, expect)
    return makeBuilder(machine, start, mode, invariants, [
      ...entries,
      { command, expect: resolved },
    ])
  },

  done: () =>
    brandHistory({
      _tag: 'Authored' as const,
      format: FORMAT,
      mode,
      start,
      invariants,
      entries,
    }),
})

/**
 * Start authoring a test history for `machine` from `start`.
 * Pass `{ mode: 'client' }` to restrict `.send(...)` to client-callable arms.
 */
export const author = <M extends AnyMachine, const Mode extends HistoryMode = 'host'>(
  machine: M,
  start: NoInfer<StateOf<M>>,
  options?: { readonly mode?: Mode },
): AuthorBuilder<M, Mode> => {
  const mode = (options?.mode ?? 'host') as Mode
  return makeBuilder(machine, start, mode, [], [])
}

/**
 * Turn a `Recorded`, `Generated`, or `Witness` history constructed in-process
 * into an `Authored` history: drops pins and converts each exact outcome into
 * an `Exact` expectation. Refuses any history containing a `Rejected` entry.
 */
export const adopt = <M extends AnyMachine>(
  history: RunHistory<M>,
): Result.Result<Authored<M>, AdoptError> => {
  if (!isBrandedHistory(history)) {
    return Result.fail(new AdoptError({ reason: 'unbranded' }))
  }
  if (history._tag !== 'Recorded' && history._tag !== 'Generated' && history._tag !== 'Witness') {
    return Result.fail(new AdoptError({ reason: 'invalid-origin' }))
  }
  const entries: Array<AuthoredEntry<M>> = []
  for (let i = 0; i < history.entries.length; i++) {
    const entry = history.entries[i]!
    if (entry.command._tag === 'Rejected') {
      return Result.fail(new AdoptError({ reason: 'rejected-entry', entry: i }))
    }
    entries.push({
      command: entry.command,
      expect: { _tag: 'Exact', outcome: entry.outcome as Outcome<M> },
    })
  }
  return Result.succeed(
    brandHistory({
      _tag: 'Authored' as const,
      format: FORMAT,
      mode: history.mode,
      start: history.start,
      invariants: [],
      entries,
    }),
  )
}
