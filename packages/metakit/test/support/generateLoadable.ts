/**
 * Reproducible transitions a bundle of `Language.safeIntK3` holds, and the
 * states and inputs to run them on, for the readers that run a step away from
 * its definition (`Compile`, a loaded bundle) and the artifact decoder.
 *
 * `generateTransitions` draws Schemas a bundle's slots cannot carry (a number,
 * a bounded integer, a filter), so nearly every one of its transitions is
 * declined there. These draw from what a slot holds: integers, booleans,
 * text declaring no NUL, a literal set, a nested record, and the place `o` in
 * each absence form a slot is nullable in (`optionalKey`, `optional`,
 * `UndefinedOr`, `NullOr`) or none (`Int`), written from the input's `v`,
 * which may be null (`#792`, `#880`). Beside them, row 78's shapes: the key
 * `"p.q"` beside the field `q` of `p`, text holding a control character, a
 * literal the set refuses, the ends of the safe range, and an awkward value
 * in a branch a null condition does not take. The states and inputs are
 * drawn from `valuesForSchema`, with some the Schemas refuse beside them.
 */
import { Bool, Eq, Expr, Num, Opt, Ord, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import { Schema } from 'effect'
import { valuesForSchema } from '../../src/conformanceValues.js'
import { randomOf, type Random } from './generateTransitions.js'
import { shapes, type Shape } from './shapes.js'

/** The key holding a dot, beside the field `q` of `p`. */
export const dotted = shapes.delimiterKey.keys[0]

export interface LoadableState {
  readonly n: number
  readonly m: number | null
  readonly o?: number | null | undefined
  readonly t: string
  readonly f: boolean
  readonly p: { readonly q: number }
  readonly [dotted]: number
}

export interface LoadableInput {
  readonly i: number
  readonly v: number | null
  readonly w: string
}

type Paths = Transition.TransitionPaths<LoadableState, LoadableInput, NoSupplied>
type Env = Transition.TransitionEnv<LoadableState, LoadableInput, NoSupplied>
type Numeric = Expr.Expr<Env, number | null>
type Predicate = Expr.Expr<Env, boolean | null>

const MAX = Number.MAX_SAFE_INTEGER
const controls: ReadonlyArray<string> = shapes.controlText.values.filter(
  text => !text.includes('\u0000'),
)
const [literalSet] = shapes.schemaRule.rules

/** Each form of `o`, by the absence it holds. */
const oForms = {
  optionalKey: Schema.optionalKey(Schema.Int),
  optional: Schema.optional(Schema.Int),
  UndefinedOr: Schema.UndefinedOr(Schema.Int),
  NullOr: Schema.NullOr(Schema.Int),
  'optionalKey(NullOr)': Schema.optionalKey(Schema.NullOr(Schema.Int)),
  Int: Schema.Int,
} as const
type OForm = keyof typeof oForms
const oNames: ReadonlyArray<OForm> = [
  'optionalKey',
  'optional',
  'UndefinedOr',
  'NullOr',
  'optionalKey(NullOr)',
  'Int',
]

const stateSchemaOf = (o: OForm, literals: boolean): Schema.Codec<LoadableState> =>
  Schema.Struct({
    n: Schema.Int,
    m: Schema.NullOr(Schema.Int),
    o: oForms[o],
    t: literals ? literalSet.schema : Text.schema,
    f: Schema.Boolean,
    p: Schema.Struct({ q: Schema.Int }),
    [dotted]: Schema.Int,
  })

export const LoadableInputSchema: Schema.Codec<LoadableInput> = Schema.Struct({
  i: Schema.Int,
  v: Schema.NullOr(Schema.Int),
  w: Text.schema,
})

/** The shapes of row 78 the transition being drawn holds; drawing is synchronous. */
let drawn = new Set<Shape>()
const mark = (shape: Shape): void => {
  drawn.add(shape)
}

const termsOf = ({ pick }: Random, $: Paths) => {
  const leaf = (): Numeric =>
    pick<() => Numeric>([
      () => $.state.n,
      () => $.state.m,
      () => $.input.i,
      () => $.input.v,
      () => $.state.p.q,
      () => {
        mark(shapes.delimiterKey)
        return $.state[dotted]
      },
      () => Opt.getOrElse($.input.v, 0),
      () => Expr.lit(pick([0, 1, -1, 2, null])),
      () => {
        // The ends of the safe range, where a sum refuses rather than wraps.
        return Expr.lit(pick([MAX, -MAX]))
      },
      () => {
        // Null where v is null, so neither branch is taken; each holds an end of the safe range.
        mark(shapes.untakenBranch)
        return Expr.when(Ord.gt($.input.v, 0), { then: MAX, else: -MAX })
      },
    ])()
  const predicate = (depth: number): Predicate =>
    pick<() => Predicate>([
      () => Ord.gt(numeric(depth - 1), pick([0, 1])),
      () => Ord.lte(numeric(depth - 1), numeric(depth - 1)),
      () => Eq.equals(numeric(depth - 1), numeric(depth - 1)),
      () => Opt.isNone($.input.v),
      () => Opt.isNone($.state.m),
      () => $.state.f,
      () => Eq.is($.state.t, pick(['a', 'b'])),
      () => {
        mark(shapes.controlText)
        return Eq.is($.input.w, pick(controls))
      },
      () => Bool.not(Ord.lt(numeric(depth - 1), 0)),
      () => Bool.and(Ord.gt(numeric(depth - 1), 0), Ord.lt(numeric(depth - 1), 10)),
    ])()
  const numeric = (depth: number): Numeric => {
    if (depth <= 0) return leaf()
    const child = () => numeric(depth - 1)
    return pick<() => Numeric>([
      leaf,
      () => Num.add(child(), child()),
      () => Num.sub(child(), child()),
      () => Num.neg(child()),
      () => Num.mul(child(), pick([0, 2, -1])),
      () => Expr.when(predicate(depth), { then: child(), else: child() }),
    ])()
  }
  const textual = (): Expr.Expr<Env, string | null> =>
    pick<() => Expr.Expr<Env, string | null>>([
      () => $.input.w,
      () => $.state.t,
      () => Expr.lit(pick(['a', 'b'])),
      () => {
        mark(shapes.schemaRule)
        return Expr.lit(literalSet.breaks)
      },
      () => {
        mark(shapes.controlText)
        return Expr.lit(pick(controls))
      },
      () => Expr.when(predicate(1), { then: $.input.w, else: $.state.t }),
    ])()
  return { numeric, predicate, textual }
}

type Target = 'n' | 'm' | 'o' | 't' | 'f' | 'p.q' | typeof dotted
const targets: ReadonlyArray<Target> = ['n', 'm', 'o', 't', 'f', 'p.q', dotted]

/**
 * One write to `target`. A place that holds no null takes its term under a
 * fallback, as its type asks; `m` and `o` take a term that may be null.
 */
const writeOf = (random: Random, $: Paths, target: Target, depth: number) => {
  const terms = termsOf(random, $)
  const { predicate } = terms
  const numeric = (d: number) => Opt.getOrElse(terms.numeric(d), random.pick([0, 1]))
  const textual = () => Opt.getOrElse(terms.textual(), 'a')
  switch (target) {
    case 'n':
      return Transition.set($.state.n, numeric(depth))
    case 'm':
      return Transition.set($.state.m, terms.numeric(depth))
    case 'o': {
      // Half the time the input's v, null in some inputs, onto the place in each absence form.
      if (random.random() < 0.5) {
        mark(shapes.nullOntoHeldKey)
        return Transition.set($.state.o, $.input.v)
      }
      return Transition.set($.state.o, terms.numeric(depth))
    }
    case 't':
      return Transition.set($.state.t, textual())
    case 'f':
      return Transition.set($.state.f, Opt.getOrElse(predicate(depth + 1), false))
    case 'p.q':
      return Transition.set($.state.p.q, numeric(depth))
    case dotted:
      mark(shapes.delimiterKey)
      return Transition.set($.state[dotted], numeric(depth))
  }
}

export interface GeneratedLoadable {
  readonly index: number
  readonly stateSchema: Schema.Codec<LoadableState>
  readonly inputSchema: Schema.Codec<LoadableInput>
  readonly transition: Transition.Transition<LoadableState, LoadableInput, never, NoSupplied>
  /** The Schemas, the guard and the writes, for a diagnostic. */
  readonly label: string
  /** States and inputs: admitted ones from `valuesForSchema`, and some each Schema refuses. */
  readonly runs: ReadonlyArray<readonly [LoadableState, LoadableInput]>
  /** The shapes of row 78 it drew. */
  readonly shapes: ReadonlySet<Shape>
}

/** States the Schemas refuse, each still of the state's type: a fraction, a null, a literal outside the set. */
const refusedStates = (admitted: LoadableState): ReadonlyArray<LoadableState> => [
  { ...admitted, n: 1.5 },
  { ...admitted, o: null },
  { ...admitted, t: literalSet.breaks },
  { ...admitted, p: { q: MAX + 2 } },
]

/** `count` transitions drawn by `seed`, each with one or two writes and, mostly, a guard. */
export const generateLoadable = (seed: number, count: number): ReadonlyArray<GeneratedLoadable> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    drawn = new Set()
    const form = pick(oNames)
    const literals = random.random() < 0.5
    const stateSchema = stateSchemaOf(form, literals)
    const first = pick(targets)
    const written =
      random.random() < 0.4 ? [first, pick(targets.filter(t => t !== first))] : [first]
    const guarded = random.random() < 0.6
    const depth = pick([0, 1, 2])
    const transition = Transition.make({
      state: stateSchema,
      input: LoadableInputSchema,
      when: $ => (guarded ? termsOf(random, $).predicate(1) : Expr.lit(true)),
      apply: $ => written.map(target => writeOf(random, $, target, depth)),
    })
    const states = valuesForSchema(stateSchema, { seed: seed + index, count: 12 }).values
    const inputs = valuesForSchema(LoadableInputSchema, {
      seed: seed + index + 1,
      count: 12,
    }).values
    // Every input with v null and v a number, so a write of v meets both.
    const withNull = inputs.flatMap(input => [input, { ...input, v: null }])
    const runs = states.flatMap((state, n) => [
      [state, withNull[n % withNull.length]!] as const,
      [state, withNull[(n + 1) % withNull.length]!] as const,
    ])
    const refused = refusedStates(states[0]!).map(state => [state, inputs[0]!] as const)
    const refusedInput = [states[0]!, { ...inputs[0]!, i: 0.5 }] as const
    const label = [
      `#${index}`,
      `o: ${form}, t: ${literals ? 'Literals(a, b)' : 'Text'}`,
      `when ${Expr.show(transition.when)}`,
      ...transition.writes.map(write => `${write.target.join('.')} := ${Expr.show(write.value)}`),
    ].join('\n')
    return {
      index,
      stateSchema,
      inputSchema: LoadableInputSchema,
      transition,
      label,
      runs: [...runs, ...refused, refusedInput],
      shapes: drawn,
    }
  })
}
