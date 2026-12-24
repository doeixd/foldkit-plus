/**
 * `Compile`'s functions: a definition passed in and its step given back as a
 * plain function, whose module `source` prints. Both in-process execution and
 * the printed module evaluate the exact same lowered `J.Module` AST against
 * `@doeixd/metakit/lowered` (and `@doeixd/metakit/lowered/structured` where
 * needed), taking and returning a state whose keyed lists are keyed tables
 * (`Held`) and whose `Option`s are plain tagged objects (or, in this
 * process, Effect `Option`s, which a step keeps as Effect `Option`s).
 */
import { Result } from 'effect'
import type { Held } from './compileHeld.js'
import { executeModule, type Module } from './compileJs.js'
import { jsPipelines, printModulePass } from './compileJsPipeline.js'
import * as Lowered from './lowered.js'
import { hostHold, hostToOption } from './loweredHold.js'
import { hostHoldKeyed, hostPatchList } from './loweredRows.js'
import { hostOptionSet } from './loweredScreen.js'
import * as LoweredStructured from './loweredStructured.js'
import { hostRootStages, hostStages } from './loweredWritten.js'
import { effectOptions } from './effectOptions.js'
import type {
  ClientTransitions,
  EmitOf,
  Machine,
  SuppliedOf,
  WireMessageOf,
} from './machineTypes.js'
import * as Front from './passes/front.js'
import * as Pipeline from './passes/pipeline.js'
import type { Expr } from './path.js'
import { nodeOf } from './term.js'
import type { Transition } from './transitionShape.js'

const ProgramId: unique symbol = Symbol.for('@doeixd/metakit/Compiled') // global: the plugin reads a compiled value made by its own evaluation's copy of this module

/** What a step takes for a transition's supplied values: nothing for one that declares none. */
type SuppliedArg<Supplied> = [keyof Supplied] extends [never]
  ? [supplied?: Held<Supplied>]
  : [supplied: Held<Supplied>]

/** A transition's step as a plain function: the next state, what it emitted and what it wrote, or why it could not run. */
export type Step<State, Input, Emit = never, Supplied = never> = (
  state: Held<State>,
  input: Held<Input>,
  ...supplied: SuppliedArg<Supplied>
) => Lowered.Outcome<Held<State>, Held<Emit>>

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (
  x: infer I,
) => void
  ? I
  : never

type NeededSuppliedUnion<Transitions extends Readonly<Record<string, unknown>>, M> = M extends {
  readonly _tag: infer K extends keyof Transitions & string
}
  ? [keyof SuppliedOf<Transitions[K]>] extends [never]
    ? never
    : SuppliedOf<Transitions[K]>
  : never

type NeededSupplied<Transitions extends Readonly<Record<string, unknown>>, M> = [
  NeededSuppliedUnion<Transitions, M>,
] extends [never]
  ? unknown
  : UnionToIntersection<NeededSuppliedUnion<Transitions, M>>

/** Options for a compiled machine step carrying host-provided `supplied` values. */
export interface CompiledStepOptions<Supplied> {
  readonly supplied: Held<Supplied>
}

/** Trailing arguments for stepping a compiled machine: `{ supplied }` is required whenever any arm in `M` declares supplied values. */
export type CompiledStepArgs<Transitions extends Readonly<Record<string, unknown>>, M> = [
  keyof NeededSupplied<Transitions, M>,
] extends [never]
  ? [options?: { readonly supplied?: never }]
  : [options: CompiledStepOptions<NoInfer<NeededSupplied<Transitions, M>>>]

type MessageKeys<M> = M extends unknown ? keyof M : never
type HostSuppliedOnly<M> = 'supplied' extends MessageKeys<M> ? never : unknown

/** A machine's step as a plain function of a wire message `{ _tag, input }` and optional host `{ supplied }`. */
export type MachineStep<State, Transitions extends Readonly<Record<string, unknown>>> = <
  M extends Held<WireMessageOf<Transitions>>,
>(
  state: Held<State>,
  message: M & HostSuppliedOnly<NoInfer<M>>,
  ...args: CompiledStepArgs<Transitions, M>
) => Lowered.Outcome<Held<State>, Held<EmitOf<Transitions>>>

/** An expression as a plain function of its environment. */
export type Evaluation<Env, A> = (env: Held<Env>) => Lowered.Answer<Held<A>>

type Compiled = ((...args: never) => unknown) & { readonly [ProgramId]: Module }

/** What every `Compile` function takes besides its definition. */
export interface CompileOptions {
  /**
   * The rewrites the definition's terms go through before they are lowered
   * (`Front` from `@doeixd/metakit/kit`); default `Front.standard`. Give the
   * same front to SQL and the prover, and each sees the same terms.
   */
  readonly front?: Front.Front
}

/**
 * The lowered runtime a function `Compile` made runs against in this
 * process: a page's, but with host-mode stages and Option constructors handed
 * Effect's `Option` prototypes (read off public values), so host steps read
 * both Effect and plain `Option`s and construct Effect `Option`s as
 * `Transition.step` does. A printed module imports the page's runtime, which
 * constructs plain `Option`s and requires them when copying transition state.
 * Both runtimes share the expression reader, which accepts either form.
 */
export const hostLowered: Readonly<Record<string, unknown>> = {
  ...Lowered,
  ...hostStages(effectOptions),
  ...hostRootStages(effectOptions),
  hold: hostHold(effectOptions),
  holdKeyed: hostHoldKeyed(effectOptions),
  holdFieldKeyed: hostHoldKeyed(effectOptions),
  optionSet: hostOptionSet(effectOptions),
  patchList: hostPatchList(effectOptions),
  toOption: hostToOption(effectOptions),
}

const pipelinesOf = (options: CompileOptions | undefined) =>
  jsPipelines(options?.front ?? Front.standard)

/** Whether `value` is a function `Compile` made, whose module `source` prints. */
export const isCompiled = (value: unknown): value is Compiled =>
  typeof value === 'function' && ProgramId in value

/**
 * The source text of the ES module whose default export is `compiled`, a
 * function `Compile` made, importing only `@doeixd/metakit/lowered`. Throws
 * for any other function: a printed module is not printed again.
 */
export const source = (compiled: (...args: never) => unknown): string => {
  if (!isCompiled(compiled))
    throw new Error('[metakit] Compile.source: the function was not made by Compile')
  return Result.getOrThrow(printModulePass.run(compiled[ProgramId]))
}

export const withProgram = <F extends (...args: never) => unknown>(fn: F, program: Module): F =>
  Object.assign(fn, { [ProgramId]: program })

/**
 * `transition`'s step as a plain function: `(state, input, supplied?)` to
 * `{ ok: true, state, emitted, writes }` or `{ ok: false, why }`. Its module
 * (`source`) imports no Effect, no Schema and no evaluator; a `*.loadable.ts`
 * module exporting it puts that module on a page (`loadables()`). Throws
 * a `LowerUnsupportedError` (`@doeixd/metakit/pass`) naming the part, the
 * term where it is one, and the pass, where the definition has a part no plain
 * code is written for: an opaque term, a custom operation, an operator or a
 * fold with no lowering, an input check with no plain form. A transition with
 * no state Schema (one `Machine.each` placed) is lowered through the machine it
 * is in.
 */
export const transition = <State, Input, Emit, Supplied>(
  definition: Transition<State, Input, Emit, Supplied>,
  options?: CompileOptions,
): Step<State, Input, Emit, Supplied> => {
  const program = Result.getOrThrow(Pipeline.runSync(pipelinesOf(options).transition, definition))
  // cast: executing `program` produces the transition's typed step over `Held` values
  const step = executeModule(program, hostLowered, LoweredStructured) as Step<
    State,
    Input,
    Emit,
    Supplied
  >
  return withProgram(step, program)
}

/**
 * `machine`'s step as a plain function of a wire message `{ _tag, input }` and
 * optional host `{ supplied }` options (for trusted hosts and effect runners):
 * each arm lowered as `transition` lowers one, read against the machine's state
 * Schema. Refuses any message carrying a `supplied` property; for untrusted
 * client/wire input use `Compile.machineClient`.
 */
export const machine = <State, Transitions extends Readonly<Record<string, unknown>>>(
  definition: Machine<State, Transitions>,
  options?: CompileOptions,
): MachineStep<State, Transitions> => {
  // cast: the lowering reads a machine's parts whatever its types are
  const program = Result.getOrThrow(
    Pipeline.runSync(
      pipelinesOf(options).machine,
      definition as Machine<unknown, Readonly<Record<string, unknown>>>,
    ),
  )
  // cast: executing `program` produces the machine's typed step over `Held` values
  const step = executeModule(program, hostLowered, LoweredStructured) as MachineStep<
    State,
    Transitions
  >
  return withProgram(step, program)
}

/**
 * `machine`'s client-only step as a plain function of a wire message
 * `{ _tag, input }` and optional host `{ supplied }` options: excludes `'answer'`
 * and `'internal'` arms from both execution and emitted source, and refuses any
 * message carrying a `supplied` property (matching `Machine.dispatchClient`).
 */
export const machineClient = <State, Transitions extends Readonly<Record<string, unknown>>>(
  definition: Machine<State, Transitions>,
  options?: CompileOptions,
): MachineStep<State, ClientTransitions<Transitions>> => {
  // cast: the lowering reads a machine's parts whatever its types are
  const program = Result.getOrThrow(
    Pipeline.runSync(
      pipelinesOf(options).machineClient,
      definition as Machine<unknown, Readonly<Record<string, unknown>>>,
    ),
  )
  // cast: executing `program` produces the machine's client-only typed step over `Held` values
  const step = executeModule(program, hostLowered, LoweredStructured) as MachineStep<
    State,
    ClientTransitions<Transitions>
  >
  return withProgram(step, program)
}

/** `expression` as a plain function of its environment: `{ ok: true, value }` or `{ ok: false, refusal }`. */
export const expr = <Env, A>(
  expression: Expr<Env, A>,
  options?: CompileOptions,
): Evaluation<Env, A> => {
  const program = Result.getOrThrow(Pipeline.runSync(pipelinesOf(options).expr, nodeOf(expression)))
  // cast: executing `program` evaluates the expression over `Held<Env>`
  const evaluate = executeModule(program, hostLowered, LoweredStructured) as Evaluation<Env, A>
  return withProgram(evaluate, program)
}
