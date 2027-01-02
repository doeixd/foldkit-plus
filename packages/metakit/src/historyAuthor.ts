/**
 * Authoring (`History.author`, `Expect`) and adopting (`History.adopt`) histories.
 *
 * Arms are named by their typed reference (`machine.transitions.<Tag>`), never
 * by string; input, supplied values, and post-step predicate paths are inferred
 * from the arm with no casts.
 */
import { Match, Option, Result, Schema, type SchemaAST } from 'effect'
import { isEffectOption } from './effectValue.js'
import type { ClientTransitions, InputOf, SuppliedOf } from './machineTypes.js'
import * as Path from './path.js'
import type { TransitionContract } from './transitionContract.js'
import type { ContractRoots, TaggedEmitSchema } from './transitionEmitTypes.js'
import type { TransitionPostEnv, TransitionPostPaths } from './transitionShape.js'
import type { ExpectSpec, PostPredicateBuilder, StatePredicateBuilder } from './historyExpect.js'
import type { ContractHistory, ContractTarget, MachineSignature } from './historySignature.js'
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

export * as Expect from './historyExpect.js'
export type { ExpectSpec, PostPredicateBuilder, StatePredicateBuilder } from './historyExpect.js'

type AllowedTransitions<
  M extends MachineSignature,
  Mode extends HistoryMode,
> = Mode extends 'client' ? ClientTransitions<TransitionsOf<M>> : TransitionsOf<M>

type AllowedArm<M extends MachineSignature, Mode extends HistoryMode> = AllowedTransitions<
  M,
  Mode
>[keyof AllowedTransitions<M, Mode> & string]

type SendSuppliedArgs<Arm> = [keyof SuppliedOf<Arm>] extends [never]
  ? [options?: { readonly supplied?: Readonly<Record<string, never>> }]
  : [options: { readonly supplied: NoInfer<SuppliedOf<Arm>> }]

/** Immutable fluent builder for an `Authored<M>` history. */
export interface AuthorBuilder<M extends MachineSignature, Mode extends HistoryMode = 'host'> {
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

/** Immutable fluent builder for a single-transition `ContractHistory`. */
export interface ContractAuthorBuilder<State, Input, Emit, Supplied> {
  /** Add a state invariant checked at the start state and after every admitted entry. */
  readonly invariant: (
    predicate: StatePredicateBuilder<State>,
  ) => ContractAuthorBuilder<State, Input, Emit, Supplied>

  /** Append a typed command for the contract's single arm, omitting the arm reference. */
  readonly send: (
    input: NoInfer<Input>,
    expect: ExpectSpec<State, NoInfer<Input>, NoInfer<Supplied>, Emit>,
    ...args: SendSuppliedArgs<{ readonly _supplied?: () => Supplied }>
  ) => ContractAuthorBuilder<State, Input, Emit, Supplied>

  /** Finish and return the branded `ContractHistory`. */
  readonly done: () => ContractHistory<State, Input, Emit, Supplied>
}

interface ArmSchemas {
  readonly inputSchema?: Schema.Top | Option.Option<Schema.Top>
  readonly suppliedSchema?: Schema.Top | Option.Option<Schema.Top>
}

const schemaAstOf = (
  schema: Schema.Top | Option.Option<Schema.Top> | undefined,
): Option.Option<SchemaAST.AST> => {
  if (schema === undefined) return Option.none()
  return isEffectOption(schema) ? Option.map(schema, s => s.ast) : Option.some(schema.ast)
}

const makePostPaths = <State, Input, Supplied>(
  machine: MachineSignature,
  arm: ArmSchemas | undefined,
): TransitionPostPaths<State, Input, Supplied> => {
  type Env = TransitionPostEnv<State, Input, Supplied>
  const stateAst = Option.some(machine.stateSchema.ast)
  const inputAst = schemaAstOf(arm?.inputSchema)
  const suppliedAst = schemaAstOf(arm?.suppliedSchema)
  return {
    state: Path.accessor<Env, State>(['state'], stateAst),
    next: Path.accessor<Env, State>(['next'], stateAst),
    input: Path.accessor<Env, Input>(['input'], inputAst),
    supplied: Path.accessor<Env, Supplied>(['supplied'], suppliedAst),
  }
}

const resolveExpect = <M extends MachineSignature>(
  machine: M,
  arm: ArmSchemas | undefined,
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

const findArmTag = (machine: MachineSignature, arm: unknown): string => {
  for (const [tag, candidate] of Object.entries(machine.transitions)) {
    if (candidate === arm) return tag
  }
  throw new Error(
    '[metakit/history] author.send: the transition given is not an arm of this machine',
  )
}

const makeBuilder = <M extends MachineSignature, Mode extends HistoryMode>(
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
    const tr = machine.transitions[tag] as ArmSchemas | undefined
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
 * Start authoring a test history for `machine` (or a contract `MachineSignature`) from `start`.
 * Pass `{ mode: 'client' }` to restrict `.send(...)` to client-callable arms.
 *
 * Any machine can be tested this way with `History.verify`, one whose state holds a secret
 * included. Where `History.schema(machine)` refuses the machine, its history can be run and
 * printed and not stored: `History.encode` fails, and `verify` answers `Unstorable` with the reason.
 */
export const author = <M extends MachineSignature, const Mode extends HistoryMode = 'host'>(
  machine: M,
  start: NoInfer<StateOf<M>>,
  options?: { readonly mode?: Mode },
): AuthorBuilder<M, Mode> => {
  const mode = (options?.mode ?? 'host') as Mode
  return makeBuilder(machine, start, mode, [], [])
}

/** Start authoring a single-transition test history for a `TransitionContract` from `start`. */
export const authorContract = <
  State,
  Input,
  Emit,
  Supplied,
  InputServices,
  EmitDeclared extends boolean,
  Roots extends ContractRoots | undefined,
  Dest extends TaggedEmitSchema | undefined,
>(
  contract: TransitionContract<
    State,
    Input,
    Emit,
    Supplied,
    InputServices,
    EmitDeclared,
    Roots,
    Dest
  >,
  start: NoInfer<State>,
): ContractAuthorBuilder<State, Input, Emit, Supplied> => {
  const target: ContractTarget<State, Input, Emit, Supplied> = {
    stateSchema: contract.stateSchema,
    transitions: { Step: contract },
  }
  const wrapBuilder = (
    inner: AuthorBuilder<ContractTarget<State, Input, Emit, Supplied>, 'host'>,
  ): ContractAuthorBuilder<State, Input, Emit, Supplied> => ({
    invariant: predicate => wrapBuilder(inner.invariant(predicate)),
    send: (input, expect, ...args) =>
      wrapBuilder(
        inner.send(
          target.transitions.Step,
          input,
          expect,
          ...(args as SendSuppliedArgs<
            ContractTarget<State, Input, Emit, Supplied>['transitions']['Step']
          >),
        ),
      ),
    done: () => inner.done(),
  })
  return wrapBuilder(author(target, start))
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
