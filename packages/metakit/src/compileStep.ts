/**
 * `Compile`'s functions: a definition passed in and its step given back as a
 * plain function, whose module `source` prints. Both in-process execution and
 * the printed module evaluate the exact same lowered `J.Module` AST against
 * `@doeixd/metakit/lowered` (and `@doeixd/metakit/lowered/structured` where
 * needed), taking and returning a state whose keyed lists are keyed tables
 * (`Held`) and whose `Option`s are plain tagged objects.
 */
import type { Held } from './compileHeld.js'
import { executeModule, printModule, type Module } from './compileJs.js'
import { lowerExpression, lowerMachine, lowerTransition } from './compileLower.js'
import * as Lowered from './lowered.js'
import * as LoweredStructured from './loweredStructured.js'
import type { EmitOf, Machine, MessageOf } from './machineTypes.js'
import type { Expr } from './path.js'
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

/** A machine's step as a plain function of a message `{ _tag, input, supplied? }`. */
export type MachineStep<State, Transitions extends Readonly<Record<string, unknown>>> = (
  state: Held<State>,
  message: Held<MessageOf<Transitions>>,
) => Lowered.Outcome<Held<State>, Held<EmitOf<Transitions>>>

/** An expression as a plain function of its environment. */
export type Evaluation<Env, A> = (env: Held<Env>) => Lowered.Answer<Held<A>>

type Compiled = ((...args: never) => unknown) & { readonly [ProgramId]: Module }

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
  return printModule(compiled[ProgramId])
}

const withProgram = <F extends (...args: never) => unknown>(fn: F, program: Module): F =>
  Object.assign(fn, { [ProgramId]: program })

/**
 * `transition`'s step as a plain function: `(state, input, supplied?)` to
 * `{ ok: true, state, emitted, writes }` or `{ ok: false, why }`. Its module
 * (`source`) imports no Effect, no Schema and no evaluator; a `*.loadable.ts`
 * module exporting it puts that module on a page (`loadables()`). Throws
 * `Unlowerable`, naming the part, where the definition has a part no plain
 * code is written for: an opaque term, a custom operation, an operator or a
 * fold with no lowering, an input check with no plain form. A transition with
 * no state Schema (one `Machine.each` placed) is lowered through the machine it
 * is in.
 */
export const transition = <State, Input, Emit, Supplied>(
  definition: Transition<State, Input, Emit, Supplied>,
): Step<State, Input, Emit, Supplied> => {
  // cast: the lowering reads a transition's parts whatever its types are
  const program = lowerTransition(definition as Transition<unknown, unknown, unknown, unknown>)
  // cast: executing `program` produces the transition's typed step over `Held` values
  const step = executeModule(program, Lowered, LoweredStructured) as Step<
    State,
    Input,
    Emit,
    Supplied
  >
  return withProgram(step, program)
}

/** `machine`'s step as a plain function of a message: each arm lowered as `transition` lowers one, read against the machine's state Schema. */
export const machine = <State, Transitions extends Readonly<Record<string, unknown>>>(
  definition: Machine<State, Transitions>,
): MachineStep<State, Transitions> => {
  // cast: the lowering reads a machine's parts whatever its types are
  const program = lowerMachine(definition as Machine<unknown, Readonly<Record<string, unknown>>>)
  // cast: executing `program` produces the machine's typed step over `Held` values
  const step = executeModule(program, Lowered, LoweredStructured) as MachineStep<State, Transitions>
  return withProgram(step, program)
}

/** `expression` as a plain function of its environment: `{ ok: true, value }` or `{ ok: false, refusal }`. */
export const expr = <Env, A>(expression: Expr<Env, A>): Evaluation<Env, A> => {
  const program = lowerExpression(expression.node)
  // cast: executing `program` evaluates the expression over `Held<Env>`
  const evaluate = executeModule(program, Lowered, LoweredStructured) as Evaluation<Env, A>
  return withProgram(evaluate, program)
}
