/**
 * `Compile`'s functions: a definition passed in and its step given back as a
 * plain function, whose module `source` prints. In the process the function
 * steps the definition as it is, through `Transition.step`, the reference;
 * on a page built with `loadables()` the plugin puts the printed module in
 * its place. Both take and give a state whose keyed lists are arrays, which
 * is how a page holds them, and `test/lower.test.ts` holds the two to one
 * answer.
 */
import { Option, Result, SchemaAST } from 'effect'
import { printModule, type Module } from './compileJs.js'
import { lowerExpression, lowerMachine, lowerTransition } from './compileLower.js'
import type { Expr } from './path.js'
import { isKeyed, keyedFromRows } from './keyedList.js'
import * as Lowered from './lowered.js'
import type { EmitOf, Machine, MessageOf } from './machineTypes.js'
import * as Node from './node.js'
import { declaredKeyOfAst } from './ops/arrKeyed.js'
import { evalNode } from './ops/eval.js'
import { evaluateStep } from './transitionRun.js'
import type { Transition } from './transitionShape.js'
import { Why, type Refused } from './transitionStep.js'

const ProgramId: unique symbol = Symbol.for('@doeixd/metakit/Compiled') // global: the plugin reads a compiled value made by its own evaluation's copy of this module

/** What a step takes for a transition's supplied values: nothing for one that declares none. */
type SuppliedArg<Supplied> = [keyof Supplied] extends [never]
  ? [supplied?: Supplied]
  : [supplied: Supplied]

/** A transition's step as a plain function: the next state, what it emitted and what it wrote, or why it could not run. */
export type Step<State, Input, Emit = never, Supplied = never> = (
  state: State,
  input: Input,
  ...supplied: SuppliedArg<Supplied>
) => Lowered.Outcome<State, Emit>

/** A machine's step as a plain function of a message `{ _tag, input, supplied? }`. */
export type MachineStep<State, Transitions extends Readonly<Record<string, unknown>>> = (
  state: State,
  message: MessageOf<Transitions>,
) => Lowered.Outcome<State, EmitOf<Transitions>>

/** An expression as a plain function of its environment. */
export type Evaluation<Env, A> = (env: Env) => Lowered.Answer<A>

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

// The state a page holds and the state the interpreter reads --------------------------

/** Where the state holds a keyed list, through records only, and the field it is keyed by. */
const keyedPlaces = (
  ast: SchemaAST.AST,
  at: ReadonlyArray<string> = [],
): ReadonlyArray<readonly [ReadonlyArray<string>, string]> => {
  const current = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const key = declaredKeyOfAst(current)
  if (Option.isSome(key)) return [[at, key.value]]
  if (!SchemaAST.isObjects(current)) return []
  return current.propertySignatures.flatMap(property =>
    typeof property.name === 'string' ? keyedPlaces(property.type, [...at, property.name]) : [],
  )
}

const readIn = (value: unknown, at: ReadonlyArray<string>): unknown =>
  at.reduce<unknown>(
    (from, key) =>
      from !== null && typeof from === 'object' && Object.hasOwn(from, key)
        ? (from as Record<string, unknown>)[key]
        : undefined,
    value,
  )

const writeIn = (value: unknown, at: ReadonlyArray<string>, next: unknown): unknown => {
  if (at.length === 0) return next
  const record = value as Record<string, unknown>
  return { ...record, [at[0]!]: writeIn(record[at[0]!], at.slice(1), next) }
}

/** The state the interpreter reads for a page's state, and the page's state for the one it gives back. */
const holding = (places: ReadonlyArray<readonly [ReadonlyArray<string>, string]>) => ({
  read: (state: unknown): unknown =>
    places.reduce((held, [at, field]) => {
      const rows = readIn(held, at)
      if (!Array.isArray(rows)) return held
      const keyed = keyedFromRows(field, rows)
      if (Node.isRefusal(keyed)) throw new Error(`[metakit] Compile: ${keyed.message}`)
      return writeIn(held, at, keyed)
    }, state),
  give: (given: unknown, read: unknown, next: unknown): unknown =>
    Object.is(next, read)
      ? given
      : places.reduce((out, [at]) => {
          const list = readIn(out, at)
          if (!isKeyed(list)) return out
          return writeIn(
            out,
            at,
            Object.is(list, readIn(read, at)) ? readIn(given, at) : list.toArray(),
          )
        }, next),
})

const plainRefusal = (each: Node.Refusal): Lowered.Refusal =>
  new Lowered.Refusal(each.reason, each.at, each.detail)

const plainWhy = (refused: Refused): Lowered.Why =>
  Why.$match(refused.why, {
    Input: (): Lowered.Why => ({ _tag: 'Input' }),
    Supplied: (): Lowered.Why => ({ _tag: 'Supplied' }),
    UnknownMessage: ({ tag }): Lowered.Why => ({ _tag: 'UnknownMessage', tag }),
    Guard: ({ answer }): Lowered.Why => ({ _tag: 'Guard', answer }),
    GuardRefused: ({ refusal }): Lowered.Why => ({
      _tag: 'GuardRefused',
      refusal: plainRefusal(refusal),
    }),
    Evaluation: ({ refusal }): Lowered.Why => ({
      _tag: 'Evaluation',
      refusal: plainRefusal(refusal),
    }),
    Unwritable: ({ target, detail }): Lowered.Why => ({ _tag: 'Unwritable', target, detail }),
  })

const referenceStep = <State, Input, Emit, Supplied>(
  transition: Transition<State, Input, Emit, Supplied>,
  places: ReadonlyArray<readonly [ReadonlyArray<string>, string]>,
) => {
  const held = holding(places)
  return (state: State, input: Input, supplied?: Supplied): Lowered.Outcome<State, Emit> => {
    const read = held.read(state) as State
    const writes: Array<ReadonlyArray<string>> = []
    const stepped = evaluateStep(transition, read, input, [supplied] as never, write =>
      writes.push(write.target),
    )
    return Result.match(stepped, {
      onFailure: refused => ({ ok: false, why: plainWhy(refused) }),
      onSuccess: ({ state: next, emitted }) => ({
        ok: true,
        // cast: the page's state of the state the interpreter gave back
        state: held.give(state, read, next) as State,
        emitted,
        writes,
      }),
    })
  }
}

/**
 * `transition`'s step as a plain function: `(state, input, supplied?)` to
 * `{ ok: true, state, emitted, writes }` or `{ ok: false, why }`. Its module
 * (`source`) imports no Effect, no Schema and no evaluator; a `*.loadable.ts`
 * module exporting it puts that module on a page (`loadables()`). Throws
 * `Unlowerable`, naming the part, where the definition has a part no plain
 * code is written for: an opaque term, a custom operation, an operator or a
 * fold with no lowering, a state holding an `Option`, an input check with no
 * plain form. A transition with no state Schema (one `Machine.each` placed)
 * is lowered through the machine it is in.
 */
export const transition = <State, Input, Emit, Supplied>(
  definition: Transition<State, Input, Emit, Supplied>,
): Step<State, Input, Emit, Supplied> => {
  // cast: the lowering reads a transition's parts whatever its types are
  const program = lowerTransition(definition as Transition<unknown, unknown, unknown, unknown>)
  const places = Option.match(definition.stateSchema, {
    onNone: () => [],
    onSome: schema => keyedPlaces(schema.ast),
  })
  const step = referenceStep(definition, places)
  return withProgram(
    ((state, input, ...supplied) => step(state, input, supplied[0])) as Step<
      State,
      Input,
      Emit,
      Supplied
    >,
    program,
  )
}

/** `machine`'s step as a plain function of a message: each arm lowered as `transition` lowers one, read against the machine's state Schema. */
export const machine = <State, Transitions extends Readonly<Record<string, unknown>>>(
  definition: Machine<State, Transitions>,
): MachineStep<State, Transitions> => {
  // cast: the lowering reads a machine's parts whatever its types are
  const program = lowerMachine(definition as Machine<unknown, Readonly<Record<string, unknown>>>)
  const places = keyedPlaces(definition.stateSchema.ast)
  const arms = new Map(
    Object.entries(definition.transitions).map(([tag, arm]) => [
      tag,
      // cast: every arm of a machine over `State` is a transition over it
      referenceStep(arm as Transition<State, unknown, unknown, unknown>, places),
    ]),
  )
  const step = (state: State, message: MessageOf<Transitions>) => {
    const arm = arms.get(message._tag)
    if (arm === undefined) return Lowered.unknownMessage(message._tag)
    return arm(state, message.input, 'supplied' in message ? message.supplied : {})
  }
  // cast: an arm emits one of the machine's records
  return withProgram(step as MachineStep<State, Transitions>, program)
}

/** `expression` as a plain function of its environment: `{ ok: true, value }` or `{ ok: false, refusal }`. */
export const expr = <Env, A>(expression: Expr<Env, A>): Evaluation<Env, A> => {
  const program = lowerExpression(expression.node)
  const evaluate = (env: Env): Lowered.Answer<A> => {
    const value = evalNode(expression.node, env)
    return Node.isRefusal(value)
      ? { ok: false, refusal: plainRefusal(value) }
      : // cast: evaluation of an `Expression<Env, A>` gives an `A` or null
        { ok: true, value: value as A | null }
  }
  return withProgram(evaluate, program)
}
