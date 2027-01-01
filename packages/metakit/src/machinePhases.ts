/**
 * Phases: a machine whose states are named. A phase is one string
 * literal of a field of the state, or one variant of a tagged union there
 * (`Schema.TaggedStruct`s, each carrying its own fields). A transition built
 * with `from` names the phases it leaves and the phase it enters, and lowers
 * to a guard on the field (its tag), which decides before any condition is
 * asked, and a write of it: the literal, or the
 * variant entered written whole (`Transition.replace`). Every reader of
 * transitions (evaluation, the prover, SQL, footprints) reads the result
 * unchanged; the edges it records are what `Machine.diagram`,
 * `Machine.reachability` and `Machine.phaseTable` read.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { carried } from './machinePhaseCarry.js'
import { discriminantOf } from './unionDiscriminant.js'
import type {
  From,
  Held,
  Phase,
  PhaseEdges,
  PhaseEnv,
  PhaseField,
  PhaseName,
  PhaseRefs,
  Phases,
  PhaseTransition,
} from './machinePhaseTypes.js'
import { Taken } from './machinePhaseTypes.js'
import * as Node from './node.js'
import { toNode, wrap } from './ops/core.js'
import { notOp, orOp } from './ops/bool.js'
import { isOp } from './ops/eq.js'
import { coalesceOp } from './ops/optOps.js'
import { membersDroppingChecks } from './absenceShape.js'
import * as Path from './path.js'
import type { PathAccessor } from './path.js'
import * as Transition from './transitionMake.js'
import { noted } from './transitionMade.js'
import { recordOf } from './transitionReplace.js'
import { pathsOf, type TransitionEnv } from './transitionShape.js'

export type * from './machinePhaseTypes.js'

type ServicesOf<I extends Schema.Top> = I['DecodingServices'] | I['EncodingServices']

const noInput = /*#__PURE__*/ Schema.Struct({})

/**
 * The phases of a field of Schema `ast`: its string literals, or the variants of
 * a discriminated union of structs with its discriminant key and each variant's
 * Schema; a throw where it is neither.
 */
const phasesOf = (
  ast: Option.Option<SchemaAST.AST>,
  where: string,
): {
  readonly discriminant: Option.Option<string>
  readonly phases: ReadonlyArray<readonly [name: string, variant: Option.Option<SchemaAST.Objects>]>
} => {
  if (Option.exists(ast, node => absenceOf(node).declaresAbsence)) {
    throw new Error(
      `[metakit] Machine.phases: "${where}" may be absent (nullable or optional), so it cannot name a machine's phase`,
    )
  }
  const members = Option.match(ast, { onNone: () => [], onSome: membersDroppingChecks })
  const literals = members.flatMap(member =>
    SchemaAST.isLiteral(member) && typeof member.literal === 'string' ? [member.literal] : [],
  )
  if (literals.length > 0 && literals.length === members.length) {
    return {
      discriminant: Option.none(),
      phases: literals.map(name => [name, Option.none()] as const),
    }
  }
  // One tagged struct is a machine of one state, as `Machine.make({ states })` declares it.
  const [only] = members
  const ownTag =
    members.length === 1 && only !== undefined && SchemaAST.isObjects(only)
      ? only.propertySignatures.find(property => property.name === '_tag')
      : undefined
  if (
    only !== undefined &&
    SchemaAST.isObjects(only) &&
    ownTag !== undefined &&
    SchemaAST.isLiteral(ownTag.type) &&
    typeof ownTag.type.literal === 'string'
  ) {
    return {
      discriminant: Option.some('_tag'),
      phases: [[ownTag.type.literal, Option.some(only)] as const],
    }
  }
  const union = Option.flatMap(ast, discriminantOf)
  if (Option.isNone(union)) {
    throw new Error(
      `[metakit] Machine.phases: "${where}" is not a union of string literals (Schema.Literals([...])) nor of structs each with its own _tag (Schema.TaggedStruct) or discriminant, so it names no phases`,
    )
  }
  return {
    discriminant: Option.some(union.value.discriminant),
    phases: union.value.variants.map(
      ({ tag, ast: memberAst }) => [tag, Option.some(memberAst)] as const,
    ),
  }
}

/** The accessor at `segments` below `root`. */
const at = (root: unknown, segments: ReadonlyArray<string>): Path.AnyPath =>
  segments.reduce<unknown>(
    (path, segment) => (path as Readonly<Record<string, unknown>>)[segment],
    root,
  ) as Path.AnyPath

const anyOf = (nodes: ReadonlyArray<Node.Node>): Node.Node =>
  nodes.reduce((left, right) => Node.Call({ op: orOp, args: [left, right] }))

const negate = (node: Node.Node): Node.Node => Node.Call({ op: notOp, args: [node] })

/** A predicate holds only when `true`: `null` (and `false`) fall through, while non-booleans refuse (`ill-typed`). */
export const isTrue = (node: Node.Node): Node.Node =>
  Node.Call({
    op: coalesceOp,
    args: [
      Node.If({
        cond: node,
        then: Node.Lit({ value: true }),
        otherwise: Node.Lit({ value: false }),
      }),
      Node.Lit({ value: false }),
    ],
  })

const firstMatch = (
  conditions: ReadonlyArray<Node.Node>,
  whenMatched: boolean,
  fallback: Node.Node,
): Node.Node =>
  conditions.reduceRight(
    (otherwise, cond) => Node.If({ cond, then: Node.Lit({ value: whenMatched }), otherwise }),
    fallback,
  )

type AnyPhase<State> = Phase<State, string, unknown>

interface Outcome<State> {
  readonly condition: Option.Option<Node.Node>
  readonly to: AnyPhase<State>
  /** The fields of the variant entered, where it has any. */
  readonly with: Option.Option<object>
  readonly writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly value: Path.Expr<never, unknown>
  }>
  readonly taken: Taken<unknown>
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
  select: (
    state: PathAccessor<S['Type'], S['Type']>,
  ) => Path.Path<S['Type'], P> & ([PhaseName<P>] extends [never] ? never : unknown),
): Phases<S, P> =>
  phasesWith(state, select, name => Object.freeze({ _tag: 'Phase' as const, name }))

/**
 * `phases`, with each phase's reference made by `refOf` from its name: a
 * machine that declares its states makes each one a constructor of its value too.
 */
export const phasesWith = <S extends Schema.Top, P extends PhaseField>(
  state: S,
  select: (state: PathAccessor<S['Type'], S['Type']>) => Path.Path<S['Type'], P>,
  refOf: (name: string) => Phase<S['Type'], string, unknown>,
): Phases<S, P> => {
  type State = S['Type']
  type Name = PhaseName<P>
  const selected = select(Path.forSchema(state))
  const field = Path.segmentsOf(selected)
  const selectedAst = Path.astOf(selected)
  const where = Path.format(field)
  const { discriminant, phases: found } = phasesOf(selectedAst, where)
  // The path that holds a phase's name: the field, or the discriminant of the union in it.
  const path = Option.match(discriminant, {
    onNone: () => field,
    onSome: key => [...field, key],
  })
  const all: ReadonlyArray<AnyPhase<State>> = Object.freeze(found.map(([name]) => refOf(name)))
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
        ? selectedAst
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
    const phaseRead = Path.nodeOf(at(env.state, path))
    const fromGuard = anyOf(
      leaving.map(ref => Node.Call({ op: isOp, args: [phaseRead, Node.Lit({ value: ref.name })] })),
    )
    // The phase decides first: a condition is asked only in a phase it is written for, so one
    // that would refuse elsewhere (a field of another variant, a NUL, a zero divisor) is never
    // evaluated there, and a state known to be in another phase is refused whatever else is unknown.
    const within = (asked: Node.Node): Node.Node =>
      Node.If({ cond: fromGuard, then: asked, otherwise: Node.Lit({ value: false }) })
    const conditions = outcomes.flatMap(outcome =>
      Option.toArray(Option.map(outcome.condition, isTrue)),
    )
    const edges = outcomes.map((outcome, index) => ({
      from: leaving,
      to: outcome.to,
      when: wrap<Env, boolean | null>(
        within(
          firstMatch(
            conditions.slice(0, index),
            false,
            conditions[index] ?? Node.Lit({ value: true }),
          ),
        ),
      ),
      taken: outcome.taken,
    }))
    // Even a choice that writes nothing must evaluate the predicates before its fallback.
    let guard = fromGuard
    if (conditions.length > 0) {
      guard = within(
        outcomes.length === 1
          ? Option.getOrThrow(outcomes[0]!.condition)
          : firstMatch(conditions, true, Node.Lit({ value: conditions.length < outcomes.length })),
      )
    }
    const stays = (outcome: Outcome<State>): boolean =>
      leaving.every(ref => ref === outcome.to) && Option.isNone(outcome.with)
    const someEnters = outcomes.some(outcome => !stays(outcome))
    const perOutcome = outcomes.map((outcome, index) => {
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
      const own = outcome.writes.map(write => ({
        target: write.target,
        value: Path.nodeOf(write.value),
      }))
      if (!stays(outcome)) return [{ target: field, value: entered() }, ...own]
      const inside = own.filter(write => Path.isPrefix(field, write.target))
      if (!someEnters || inside.length === 0) return own
      // Another alternative writes the field whole (`machinePhaseCarry.ts`).
      const kept = Option.match(variantOf.get(outcome.to)!, {
        onNone: () => inside,
        onSome: variant => {
          const read = Path.reroot(at(env.state, field), Option.some(variant))
          const staying = { phase: outcome.to.name, index, where }
          return [{ target: field, value: carried(read, field, variant, inside, staying) }]
        },
      })
      return [...kept, ...own.filter(write => !Path.isPrefix(field, write.target))]
    })
    const targets = new Map<string, ReadonlyArray<string>>()
    for (const writes of perOutcome) {
      for (const { target } of writes) targets.set(JSON.stringify(target), target)
    }
    // An outcome that does not write a target keeps its value.
    const valueIn = (index: number, target: ReadonlyArray<string>): Node.Node =>
      perOutcome[index]!.find(write => JSON.stringify(write.target) === JSON.stringify(target))
        ?.value ?? Path.nodeOf(at(env.state, target))
    const writes = [...targets.values()].map(target => {
      let value = valueIn(outcomes.length - 1, target)
      for (let index = outcomes.length - 2; index >= 0; index--) {
        value = Node.If({
          cond: isTrue(Option.getOrThrow(outcomes[index]!.condition)),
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
    return noted(transition, { phaseEdges })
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
    const discKey = Option.getOrElse(discriminant, () => '_tag')
    const carries = Option.exists(variantOf.get(outcome.to)!, variant =>
      variant.propertySignatures.some(property => property.name !== discKey),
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
      const outcome = { condition: Option.none(), to: target, taken: Taken.To(), ...given }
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
            taken: Option.match(condition, {
              onNone: () => Taken.Otherwise(),
              onSome: node => Taken.When({ condition: wrap<unknown, boolean | null>(node) }),
            }),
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
        onNone: () => selectedAst,
        onSome: (variant): Option.Option<SchemaAST.AST> => Option.some(variant),
      })
      const inside = toNode(holds(Path.reroot(selected, held)))
      const tag = Path.nodeOf(at(Path.forSchema(state), path))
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
