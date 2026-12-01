/**
 * Phases: a machine whose states are named (plan §5.2). A phase is one string
 * literal of a field of the state, or one variant of a tagged union there
 * (`Schema.TaggedStruct`s, each carrying its own fields). A transition built
 * with `from` names the phases it leaves and the phase it enters, and lowers
 * to a guard on the field (its tag) and a write of it: the literal, or the
 * variant entered written whole (`Transition.replace`). Every reader of
 * transitions (evaluation, the prover, SQL, footprints) reads the result
 * unchanged; the edges it records are what `Machine.diagram`,
 * `Machine.reachability` and `Machine.phaseTable` read.
 */
import { Option, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import { andOp, notOp, orOp } from './ops/bool.js'
import { isOp } from './ops/eq.js'
import { present } from './ops/kind.js'
import { show } from './exprShow.js'
import * as Path from './path.js'
import type { Expr as ExprType, PathAccessor } from './path.js'
import * as Transition from './transition.js'
import { recordOf, type ReplaceFields } from './transitionReplace.js'
import {
  pathsOf,
  type NoSupplied,
  type TransitionEnv,
  type TransitionPaths,
  type WriteEquation,
} from './transitionShape.js'

/**
 * One phase of a machine: a literal of its phase field, or a variant of the
 * tagged union there, named by the value `Machine.phases` returned
 * (`phase.Editing`), never by its text. `Value` is what the field holds in
 * the phase: the literal, or the variant with its fields.
 */
export interface Phase<State, Name extends string, Value = Name> {
  readonly _tag: 'Phase'
  readonly name: Name
  /** Ties the reference to the state of the machine whose phase it is. */
  readonly _state?: (state: State) => State
  /** What the phase field holds in this phase. */
  readonly _value?: () => Value
}

/** What a phase field may hold: string literals, or tagged structs. */
export type PhaseField = string | { readonly _tag: string }

/** The name of each phase a field holding `P` has: a literal, or a variant's tag. */
export type PhaseName<P> = P extends string
  ? P
  : P extends { readonly _tag: infer Tag extends string }
    ? Tag
    : never

/** What a field holding `P` holds in the phases named `N`: those literals, or those variants. */
export type Held<P, N> = P extends string
  ? Extract<P, N>
  : P extends { readonly _tag: N }
    ? P
    : never

/** One reference per phase of a field holding `P`, keyed by its name. */
export type PhaseRefs<State, P> = {
  readonly [N in PhaseName<P>]: Phase<State, N, Held<P, N>>
}

/** One edge of a phase transition: the phases it leaves, the phase it enters, and when it is taken. */
export interface PhaseEdge<State, Input, Name extends string> {
  readonly from: ReadonlyArray<Phase<State, Name, unknown>>
  readonly to: Phase<State, Name, unknown>
  /** Its `from`, its own condition, and the negation of every earlier alternative's: at most one edge of a transition holds. */
  readonly when: ExprType<TransitionEnv<State, Input>, boolean | null>
  /** The condition as text for a diagram (`when …`, `otherwise`); none for an edge built with `to`. */
  readonly label: Option.Option<string>
}

/** What a transition built with `from` records of its phases. */
export interface PhaseEdges<State, Input, Name extends string> {
  /** Every phase of the field, in the order the Schema declares them. */
  readonly phases: ReadonlyArray<Phase<State, Name, unknown>>
  /** The path that holds the phase's name: the field, or a union's tag in it. */
  readonly path: ReadonlyArray<string>
  readonly edges: ReadonlyArray<PhaseEdge<State, Input, Name>>
}

/** A transition built with `from`: an ordinary `Transition` that also carries its edges. */
export type PhaseTransition<
  State,
  Input,
  Name extends string,
  InputServices = never,
> = Transition.Transition<State, Input, never, NoSupplied, InputServices> & {
  readonly phaseEdges: PhaseEdges<State, Input, Name>
}

type Writes<State, Input> = ReadonlyArray<WriteEquation<State, Input, unknown, NoSupplied>>

/**
 * What a transition's callbacks are given: the paths of `{ state, input }`,
 * and `variant`, the phase field as it is in the phases the transition
 * leaves. Where those are variants of a union, `variant` reaches their own
 * fields (`variant.draft`), which the union's path does not.
 */
export type PhaseEnv<State, Input, H> = TransitionPaths<State, Input, NoSupplied> & {
  readonly variant: PathAccessor<TransitionEnv<State, Input>, H, true>
}

/** Whether a phase whose field holds `V` has fields of its own: a variant that has any. */
type Carries<V> = V extends string ? false : [keyof Omit<V, '_tag'>] extends [never] ? false : true

/**
 * How a transition from the phases `L` into `N` gives `N`'s fields:
 * `required` for a variant with fields it enters, `optional` where it leaves
 * only `N` (without them it keeps the variant as it is), `none` otherwise.
 */
type Gives<P, L extends string, N extends string> =
  Carries<Held<P, N>> extends true
    ? [L] extends [N]
      ? [N] extends [L]
        ? 'optional'
        : 'required'
      : 'required'
    : 'none'

type Fields<State, Input, P, N extends string> = ReplaceFields<
  TransitionEnv<State, Input>,
  Held<P, N>
>

/**
 * What a transition from `L` into `N` gives besides the phase: its writes,
 * and, for a variant with fields, those fields as `with`.
 */
export type Entry<State, Input, P, L extends string, N extends string> = {
  readonly required: {
    readonly with: Fields<State, Input, P, N>
    readonly writes?: Writes<State, Input>
  }
  readonly optional:
    | Writes<State, Input>
    | { readonly with: Fields<State, Input, P, N>; readonly writes?: Writes<State, Input> }
  readonly none: Writes<State, Input>
}[Gives<P, L, N>]

/** The fields of the variant an alternative enters, where it gives them. */
type With<State, Input, P, L extends string, N extends string> = {
  readonly required: { readonly with: Fields<State, Input, P, N> }
  readonly optional: { readonly with?: Fields<State, Input, P, N> }
  readonly none: { readonly with?: never }
}[Gives<P, L, N>]

/** An alternative of `choose` from the phases `L`, taken where `when` holds and no earlier one did. */
export type Alternative<
  State,
  Input,
  P,
  L extends string,
  N extends string = PhaseName<P>,
> = N extends unknown
  ? {
      readonly when: ExprInput<TransitionEnv<State, Input>, boolean>
      readonly to: Phase<State, N, Held<P, N>>
      readonly writes?: Writes<State, Input>
    } & With<State, Input, P, L, N>
  : never

/** The last alternative of `choose`, taken where no earlier one is. */
export type Otherwise<
  State,
  Input,
  P,
  L extends string,
  N extends string = PhaseName<P>,
> = N extends unknown
  ? {
      readonly otherwise: true
      readonly to: Phase<State, N, Held<P, N>>
      readonly writes?: Writes<State, Input>
    } & With<State, Input, P, L, N>
  : never

/** The alternatives of `choose`: conditions in order, and at most one `otherwise`, last. */
export type Alternatives<State, Input, P, L extends string> =
  | readonly [...ReadonlyArray<Alternative<State, Input, P, L>>, Otherwise<State, Input, P, L>]
  | ReadonlyArray<Alternative<State, Input, P, L>>

type ServicesOf<I extends Schema.Top> = I['DecodingServices'] | I['EncodingServices']

/** The transitions that leave the phases `L` given to `from`. */
export interface From<S extends Schema.Top, I extends Schema.Top, P, L extends string> {
  /** The same phases, for a message that carries `input`. */
  readonly input: <Next extends Schema.Top>(input: Next) => From<S, Next, P, L>
  /**
   * The transition into `target`, with what `apply` gives besides the phase:
   * writes, and the fields of a variant that has any, as `with`. A
   * transition from `target` alone to itself that gives no `with` writes no
   * phase: the variant stays as it is.
   */
  readonly to: <N extends PhaseName<P>>(
    target: Phase<S['Type'], N, Held<P, N>>,
    ...apply: Gives<P, L, N> extends 'required'
      ? [
          apply: (
            env: PhaseEnv<S['Type'], I['Type'], Held<P, L>>,
          ) => Entry<S['Type'], I['Type'], P, L, N>,
        ]
      : [
          apply?: (
            env: PhaseEnv<S['Type'], I['Type'], Held<P, L>>,
          ) => Entry<S['Type'], I['Type'], P, L, N>,
        ]
  ) => PhaseTransition<S['Type'], I['Type'], PhaseName<P>, ServicesOf<I>>
  /**
   * One transition with several outcomes: the first alternative whose `when`
   * holds is taken, so alternatives are disjoint by their order. Without an
   * `otherwise`, the message is refused where no condition holds.
   */
  readonly choose: (
    alternatives: (
      env: PhaseEnv<S['Type'], I['Type'], Held<P, L>>,
    ) => Alternatives<S['Type'], I['Type'], P, L>,
  ) => PhaseTransition<S['Type'], I['Type'], PhaseName<P>, ServicesOf<I>>
}

/** The phases of a field and the builder of transitions between them. */
export interface Phases<S extends Schema.Top, P> {
  readonly phase: PhaseRefs<S['Type'], P>
  /**
   * A rule of the state scoped to one phase: true outside it, and `holds` of
   * the field as the phase holds it inside it, so a variant's own fields are
   * read where they are there (`Expr.refine($ => within(phase.Confirming,
   * confirming => …))`).
   */
  readonly within: <N extends PhaseName<P>>(
    phase: Phase<S['Type'], N, Held<P, N>>,
    holds: (variant: PathAccessor<S['Type'], Held<P, N>>) => ExprInput<S['Type'], boolean | null>,
  ) => ExprType<S['Type'], boolean | null>
  readonly from: <
    const Refs extends readonly [
      Phase<S['Type'], PhaseName<P>, unknown>,
      ...ReadonlyArray<Phase<S['Type'], PhaseName<P>, unknown>>,
    ],
  >(
    ...from: Refs
  ) => From<S, typeof noInput, P, Refs[number]['name']>
}

const noInput = /*#__PURE__*/ Schema.Struct({})

/**
 * The phases of a field of Schema `ast`: its string literals, or the tags of
 * a union of tagged structs with each variant's Schema; a throw where it is
 * neither.
 */
const phasesOf = (
  ast: Option.Option<SchemaAST.AST>,
  where: string,
): ReadonlyArray<readonly [name: string, variant: Option.Option<SchemaAST.Objects>]> => {
  const members = Option.match(ast, { onNone: () => [], onSome: present })
  const literals = members.flatMap(member =>
    SchemaAST.isLiteral(member) && typeof member.literal === 'string' ? [member.literal] : [],
  )
  if (literals.length > 0 && literals.length === members.length) {
    return literals.map(name => [name, Option.none()] as const)
  }
  const variants = members.flatMap(member => {
    if (!SchemaAST.isObjects(member)) return []
    const tag = member.propertySignatures.find(property => property.name === '_tag')?.type
    return tag !== undefined &&
      SchemaAST.isLiteral(tag) &&
      !SchemaAST.isOptional(tag) &&
      typeof tag.literal === 'string'
      ? [[tag.literal, Option.some(member)] as const]
      : []
  })
  if (
    variants.length === 0 ||
    variants.length !== members.length ||
    new Set(variants.map(([name]) => name)).size !== variants.length
  ) {
    throw new Error(
      `[metakit] Machine.phases: "${where}" is not a union of string literals (Schema.Literals([...])) nor of structs each with its own _tag (Schema.TaggedStruct), so it names no phases`,
    )
  }
  return variants
}

/** The accessor at `segments` below `root`. */
const at = (root: unknown, segments: ReadonlyArray<string>): Path.AnyPath =>
  segments.reduce<unknown>(
    (path, segment) => (path as Readonly<Record<string, unknown>>)[segment],
    root,
  ) as Path.AnyPath

const allOf = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.reduce((left, right) => Node.Call({ op: andOp, args: [left, right] }))

const anyOf = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.reduce((left, right) => Node.Call({ op: orOp, args: [left, right] }))

const negate = (node: Node.Node): Node.Node => Node.Call({ op: notOp, args: [node] })

type AnyPhase<State> = Phase<State, string, unknown>

interface Outcome<State> {
  readonly condition: Option.Option<Node.Node>
  readonly to: AnyPhase<State>
  /** The fields of the variant entered, where it has any. */
  readonly with: Option.Option<object>
  readonly writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly value: { readonly node: Node.Node }
  }>
  readonly label: Option.Option<string>
}

/** What `to`'s `apply` and an alternative give, read apart: the variant's fields, and the writes. */
const entryOf = (
  given: unknown,
): Pick<Outcome<unknown>, 'with' | 'writes'> & { readonly bare: boolean } =>
  Array.isArray(given) || given === undefined
    ? { with: Option.none(), writes: given ?? [], bare: true }
    : {
        with: Option.some((given as { readonly with: object }).with),
        writes: (given as { readonly writes?: Outcome<unknown>['writes'] }).writes ?? [],
        bare: false,
      }

/**
 * The phases of the field `select` picks from `state` (`state => state.phase`):
 * one reference per literal, or per variant of a union of tagged structs, as
 * `phase`, and `from`, which builds the transitions between them. A field
 * that is neither throws.
 */
export const phases = <S extends Schema.Top, P extends PhaseField>(
  state: S,
  select: (state: PathAccessor<S['Type'], S['Type']>) => Path.Path<S['Type'], P>,
): Phases<S, P> => {
  type State = S['Type']
  type Name = PhaseName<P>
  const selected = select(Path.forSchema(state))
  const field = selected.segments
  const where = Path.format(field)
  const found = phasesOf(selected.ast, where)
  const tagged = found.some(([, variant]) => Option.isSome(variant))
  // The path that holds a phase's name: the field, or the tag of the union in it.
  const path = tagged ? [...field, '_tag'] : field
  const all: ReadonlyArray<AnyPhase<State>> = Object.freeze(
    found.map(([name]) => Object.freeze({ _tag: 'Phase' as const, name })),
  )
  const variantOf = new Map(all.map((ref, index) => [ref, found[index]![1]]))
  // cast: fromEntries types its keys as string; they are exactly the phase names of P
  const phase = Object.freeze(
    Object.fromEntries(all.map(ref => [ref.name, ref])),
  ) as unknown as PhaseRefs<State, P>

  const own = (ref: AnyPhase<State>, role: string): void => {
    if (!all.includes(ref)) {
      throw new Error(
        `[metakit] Machine.phases: ${role} is not a phase of "${where}"; take it from this field's phase`,
      )
    }
  }

  /** The paths a callback is given: `variant` is the field as the phases left hold it. */
  const envOf = <I extends Schema.Top, L extends string>(
    input: I,
    leaving: ReadonlyArray<AnyPhase<State>>,
  ): PhaseEnv<State, I['Type'], Held<P, L>> => {
    const paths = pathsOf(state, input, {})
    const variants = leaving.flatMap(ref => Option.toArray(variantOf.get(ref)!))
    const [one] = variants
    const ast: Option.Option<SchemaAST.AST> =
      variants.length === 0
        ? selected.ast
        : Option.some(variants.length === 1 ? one! : new SchemaAST.Union(variants))
    return {
      ...paths,
      // cast: a path under `state`, so a write may target it; its Schema is the variants left
      variant: Path.reroot(at(paths.state, field), ast) as PhaseEnv<
        State,
        I['Type'],
        Held<P, L>
      >['variant'],
    }
  }

  const build = <I extends Schema.Top>(
    input: I,
    leaving: ReadonlyArray<AnyPhase<State>>,
    outcomes: ReadonlyArray<Outcome<State>>,
  ): PhaseTransition<State, I['Type'], Name, ServicesOf<I>> => {
    type Env = TransitionEnv<State, I['Type']>
    const env = pathsOf(state, input, {})
    const phaseRead = at(env.state, path).node
    const fromGuard = anyOf(
      leaving.map(ref => Node.Call({ op: isOp, args: [phaseRead, Node.Lit({ value: ref.name })] })),
    )
    const conditions = outcomes.flatMap(outcome => Option.toArray(outcome.condition))
    const edges = outcomes.map((outcome, index) => ({
      from: leaving,
      to: outcome.to,
      when: wrap<Env, boolean | null>(
        allOf([
          fromGuard,
          ...conditions.slice(0, index).map(negate),
          ...Option.toArray(outcome.condition),
        ]),
      ),
      label: outcome.label,
    }))
    // Disjoint by order: the last outcome is taken wherever the guard holds and no earlier one is.
    const guard =
      conditions.length < outcomes.length ? fromGuard : allOf([fromGuard, anyOf(conditions)])
    const perOutcome = outcomes.map(outcome => {
      for (const write of outcome.writes) {
        if (Path.meets(write.target, path)) {
          throw new Error(
            `[metakit] Machine.phases: a transition into ${outcome.to.name} writes "${Path.format(write.target)}", which its phase sets`,
          )
        }
      }
      // A variant entered is written whole: the fields of the one left are gone.
      const entered = (): Node.Node =>
        Option.match(variantOf.get(outcome.to)!, {
          onNone: () => Node.Lit({ value: outcome.to.name }),
          onSome: variant =>
            recordOf(
              'Machine.phases',
              where,
              variant,
              Option.getOrElse(outcome.with, () => ({})),
            ),
        })
      const entering: ReadonlyArray<{
        readonly target: ReadonlyArray<string>
        readonly value: Node.Node
      }> =
        leaving.every(ref => ref === outcome.to) && Option.isNone(outcome.with)
          ? []
          : [{ target: field, value: entered() }]
      return [
        ...entering,
        ...outcome.writes.map(write => ({ target: write.target, value: write.value.node })),
      ]
    })
    const targets = new Map<string, ReadonlyArray<string>>()
    for (const writes of perOutcome) {
      for (const { target } of writes) targets.set(JSON.stringify(target), target)
    }
    // An outcome that does not write a target keeps its value.
    const valueIn = (index: number, target: ReadonlyArray<string>): Node.Node =>
      perOutcome[index]!.find(write => JSON.stringify(write.target) === JSON.stringify(target))
        ?.value ?? at(env.state, target).node
    const writes = [...targets.values()].map(target => {
      let value = valueIn(outcomes.length - 1, target)
      for (let index = outcomes.length - 2; index >= 0; index--) {
        value = Node.If({
          cond: Option.getOrThrow(outcomes[index]!.condition),
          then: valueIn(index, target),
          otherwise: value,
        })
      }
      return { _tag: 'WriteEquation' as const, target, value: wrap<Env, unknown>(value) }
    })
    const transition = Transition.make({
      state,
      input,
      when: () => wrap<Env, boolean | null>(guard),
      apply: () => writes,
    })
    // cast: every phase here is one of `all`, whose names are exactly Name
    const phaseEdges = Object.freeze({
      phases: all,
      path,
      edges: Object.freeze(edges),
    }) as unknown as PhaseEdges<State, I['Type'], Name>
    return Object.assign(transition, { phaseEdges })
  }

  /**
   * The fields a variant entered needs, given where it has any and only
   * there; a transition that leaves only that variant may give none, and keeps it.
   */
  const entered = (
    leaving: ReadonlyArray<AnyPhase<State>>,
    outcome: Pick<Outcome<State>, 'to' | 'with'>,
    bare: boolean,
    role: string,
  ): void => {
    const carries = Option.exists(variantOf.get(outcome.to)!, variant =>
      variant.propertySignatures.some(property => property.name !== '_tag'),
    )
    const stays = leaving.every(ref => ref === outcome.to)
    if (carries && bare && !stays) {
      throw new Error(
        `[metakit] Machine.phases: ${role} enters ${outcome.to.name}, whose fields it does not give as with`,
      )
    }
    if (!carries && Option.isSome(outcome.with)) {
      throw new Error(
        `[metakit] Machine.phases: ${role} gives with for ${outcome.to.name}, which has no fields`,
      )
    }
  }

  const fromOf = <I extends Schema.Top, L extends string>(
    input: I,
    leaving: ReadonlyArray<AnyPhase<State>>,
  ): From<S, I, P, L> => ({
    input: next => fromOf(next, leaving),
    to: (target, ...[apply]) => {
      own(target, 'the phase given to to')
      // cast: the callback's own return type depends on the target; `entryOf` reads either form
      const callback = apply as
        | ((env: PhaseEnv<State, I['Type'], Held<P, L>>) => unknown)
        | undefined
      const given = entryOf(callback?.(envOf<I, L>(input, leaving)))
      const outcome = { condition: Option.none(), to: target, label: Option.none(), ...given }
      entered(leaving, outcome, given.bare, 'the transition')
      return build(input, leaving, [outcome])
    },
    choose: alternatives => {
      const given = alternatives(envOf<I, L>(input, leaving))
      if (given.length === 0) {
        throw new Error('[metakit] Machine.phases: choose needs at least one alternative')
      }
      return build(
        input,
        leaving,
        given.map((alternative, index) => {
          own(alternative.to, `the phase of alternative ${index + 1}`)
          const otherwise = 'otherwise' in alternative
          if (otherwise && index !== given.length - 1) {
            throw new Error(
              `[metakit] Machine.phases: otherwise is alternative ${index + 1} of ${given.length}; it must be the last, as no later one could be taken`,
            )
          }
          const condition = otherwise ? Option.none() : Option.some(toNode(alternative.when))
          const outcome = {
            condition,
            to: alternative.to,
            with: Option.fromUndefinedOr(alternative.with),
            writes: alternative.writes ?? [],
            label: Option.some(
              Option.match(condition, {
                onNone: () => 'otherwise',
                onSome: node => `when ${show(wrap(node))}`,
              }),
            ),
          }
          entered(leaving, outcome, Option.isNone(outcome.with), `alternative ${index + 1}`)
          return outcome
        }),
      )
    },
  })

  return {
    phase,
    within: (ref, holds) => {
      own(ref, 'the phase given to within')
      const held = Option.match(variantOf.get(ref)!, {
        onNone: () => selected.ast,
        onSome: (variant): Option.Option<SchemaAST.AST> => Option.some(variant),
      })
      const inside = toNode(holds(Path.reroot(selected, held)))
      const tag = at(Path.forSchema(state), path).node
      return wrap(
        Node.Call({
          op: orOp,
          args: [
            negate(Node.Call({ op: isOp, args: [tag, Node.Lit({ value: ref.name })] })),
            inside,
          ],
        }),
      )
    },
    from: <
      const Refs extends readonly [
        Phase<State, Name, unknown>,
        ...ReadonlyArray<Phase<State, Name, unknown>>,
      ],
    >(
      ...leaving: Refs
    ) => {
      leaving.forEach((ref, index) => {
        own(ref, `the phase given to from at ${index + 1}`)
        if (leaving.indexOf(ref) !== index) {
          throw new Error(`[metakit] Machine.phases: from names ${ref.name} twice`)
        }
      })
      return fromOf<typeof noInput, Refs[number]['name']>(noInput, leaving)
    },
  }
}
