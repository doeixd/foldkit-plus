/**
 * Phases: a machine whose states are named (plan §5.2, stage 2). A phase is
 * one string literal of a field of the state; a transition built with `from`
 * names the phases it leaves and the phase it enters, and lowers to a guard on
 * that field and a write of it. Every reader of transitions (evaluation, the
 * prover, SQL, footprints) reads the result unchanged; the edges it records are
 * what `Machine.diagram`, `Machine.reachability` and `Machine.phaseTable` read.
 */
import { Option, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import { andOp, notOp, orOp } from './ops/bool.js'
import { isOp } from './ops/eq.js'
import { showNode } from './exprShow.js'
import * as Path from './path.js'
import type { Expr as ExprType, PathAccessor } from './path.js'
import * as Transition from './transition.js'
import {
  pathsOf,
  type NoSupplied,
  type TransitionEnv,
  type TransitionPaths,
  type WriteEquation,
} from './transitionShape.js'

/**
 * One phase of a machine: a literal of its phase field, named by the value
 * `Machine.phases` returned (`phase.Editing`), never by its text.
 */
export interface Phase<State, Name extends string> {
  readonly _tag: 'Phase'
  readonly name: Name
  /** Ties the reference to the state of the machine whose phase it is. */
  readonly _state?: (state: State) => State
}

/** One reference per phase, keyed by the literal it stands for. */
export type PhaseRefs<State, Name extends string> = { readonly [N in Name]: Phase<State, N> }

/** One edge of a phase transition: the phases it leaves, the phase it enters, and when it is taken. */
export interface PhaseEdge<State, Input, Name extends string> {
  readonly from: ReadonlyArray<Phase<State, Name>>
  readonly to: Phase<State, Name>
  /** Its `from`, its own condition, and the negation of every earlier alternative's: at most one edge of a transition holds. */
  readonly when: ExprType<TransitionEnv<State, Input>, boolean | null>
  /** The condition as text for a diagram (`when …`, `otherwise`); none for an edge built with `to`. */
  readonly label: Option.Option<string>
}

/** What a transition built with `from` records of its phases. */
export interface PhaseEdges<State, Input, Name extends string> {
  /** Every phase of the field, in the order the Schema declares them. */
  readonly phases: ReadonlyArray<Phase<State, Name>>
  /** The phase field's path in the state. */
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

/** An alternative of `choose` taken where `when` holds and no earlier one did. */
export interface Alternative<State, Input, Name extends string> {
  readonly when: ExprInput<TransitionEnv<State, Input>, boolean>
  readonly to: Phase<State, Name>
  readonly writes?: Writes<State, Input>
}

/** The last alternative of `choose`, taken where no earlier one is. */
export interface Otherwise<State, Input, Name extends string> {
  readonly otherwise: true
  readonly to: Phase<State, Name>
  readonly writes?: Writes<State, Input>
}

/** The alternatives of `choose`: conditions in order, and at most one `otherwise`, last. */
export type Alternatives<State, Input, Name extends string> =
  | readonly [...ReadonlyArray<Alternative<State, Input, Name>>, Otherwise<State, Input, Name>]
  | ReadonlyArray<Alternative<State, Input, Name>>

type ServicesOf<I extends Schema.Top> = I['DecodingServices'] | I['EncodingServices']

/** The transitions that leave the phases given to `from`. */
export interface From<S extends Schema.Top, I extends Schema.Top, Name extends string> {
  /** The same phases, for a message that carries `input`. */
  readonly input: <Next extends Schema.Top>(input: Next) => From<S, Next, Name>
  /**
   * The transition into `target`, with the writes `apply` gives besides the
   * phase. A transition from `target` to itself writes no phase.
   */
  readonly to: (
    target: Phase<S['Type'], Name>,
    apply?: (
      env: TransitionPaths<S['Type'], I['Type'], NoSupplied>,
    ) => Writes<S['Type'], I['Type']>,
  ) => PhaseTransition<S['Type'], I['Type'], Name, ServicesOf<I>>
  /**
   * One transition with several outcomes: the first alternative whose `when`
   * holds is taken, so alternatives are disjoint by their order. Without an
   * `otherwise`, the message is refused where no condition holds.
   */
  readonly choose: (
    alternatives: (
      env: TransitionPaths<S['Type'], I['Type'], NoSupplied>,
    ) => Alternatives<S['Type'], I['Type'], NoInfer<Name>>,
  ) => PhaseTransition<S['Type'], I['Type'], Name, ServicesOf<I>>
}

/** The phases of a field and the builder of transitions between them. */
export interface Phases<S extends Schema.Top, Name extends string> {
  readonly phase: PhaseRefs<S['Type'], Name>
  readonly from: (
    ...from: readonly [Phase<S['Type'], Name>, ...ReadonlyArray<Phase<S['Type'], Name>>]
  ) => From<S, typeof noInput, Name>
}

const noInput = /*#__PURE__*/ Schema.Struct({})

/** The string literals the phase field's Schema admits, in its order; a throw where it admits anything else. */
const literalNames = (ast: Option.Option<SchemaAST.AST>, where: string): ReadonlyArray<string> => {
  const members = Option.match(ast, {
    onNone: () => [],
    onSome: (node): ReadonlyArray<SchemaAST.AST> => (SchemaAST.isUnion(node) ? node.types : [node]),
  })
  const names = members.flatMap(member =>
    SchemaAST.isLiteral(member) && typeof member.literal === 'string' ? [member.literal] : [],
  )
  if (names.length === 0 || names.length !== members.length) {
    throw new Error(
      `[metakit] Machine.phases: "${where}" is not a union of string literals (Schema.Literals([...])), so it names no phases`,
    )
  }
  return names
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

interface Outcome<State, Name extends string> {
  readonly condition: Option.Option<Node.Node>
  readonly to: Phase<State, Name>
  readonly writes: ReadonlyArray<{
    readonly target: ReadonlyArray<string>
    readonly value: { readonly node: Node.Node }
  }>
  readonly label: Option.Option<string>
}

/**
 * The phases of the string-literal field `select` picks from `state`
 * (`state => state.phase`): one reference per literal as `phase`, and `from`,
 * which builds the transitions between them. A field that is not a union of
 * string literals throws.
 */
export const phases = <S extends Schema.Top, Name extends string>(
  state: S,
  select: (state: PathAccessor<S['Type'], S['Type']>) => Path.Path<S['Type'], Name>,
): Phases<S, Name> => {
  type State = S['Type']
  const selected = select(Path.forSchema(state))
  const path = selected.segments
  const where = Path.format(path)
  const all: ReadonlyArray<Phase<State, Name>> = Object.freeze(
    literalNames(selected.ast, where).map(name =>
      Object.freeze({ _tag: 'Phase' as const, name: name as Name }),
    ),
  )
  // cast: fromEntries types its keys as string; they are exactly the literals of Name
  const phase = Object.freeze(Object.fromEntries(all.map(ref => [ref.name, ref]))) as PhaseRefs<
    State,
    Name
  >

  const own = (ref: Phase<State, Name>, role: string): void => {
    if (!all.includes(ref)) {
      throw new Error(
        `[metakit] Machine.phases: ${role} is not a phase of "${where}"; take it from this field's phase`,
      )
    }
  }

  const build = <I extends Schema.Top>(
    input: I,
    leaving: ReadonlyArray<Phase<State, Name>>,
    outcomes: ReadonlyArray<Outcome<State, Name>>,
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
      const entering: ReadonlyArray<{
        readonly target: ReadonlyArray<string>
        readonly value: Node.Node
      }> = leaving.every(ref => ref === outcome.to)
        ? []
        : [{ target: path, value: Node.Lit({ value: outcome.to.name }) }]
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
    return Object.assign(transition, {
      phaseEdges: Object.freeze({ phases: all, path, edges: Object.freeze(edges) }),
    })
  }

  const fromOf = <I extends Schema.Top>(
    input: I,
    leaving: ReadonlyArray<Phase<State, Name>>,
  ): From<S, I, Name> => ({
    input: next => fromOf(next, leaving),
    to: (target, apply) => {
      own(target, 'the phase given to to')
      return build(input, leaving, [
        {
          condition: Option.none(),
          to: target,
          writes: apply?.(pathsOf(state, input, {})) ?? [],
          label: Option.none(),
        },
      ])
    },
    choose: alternatives => {
      const given = alternatives(pathsOf(state, input, {}))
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
          return {
            condition,
            to: alternative.to,
            writes: alternative.writes ?? [],
            label: Option.some(
              Option.match(condition, {
                onNone: () => 'otherwise',
                onSome: node => `when ${showNode(node)}`,
              }),
            ),
          }
        }),
      )
    },
  })

  return {
    phase,
    from: (...leaving) => {
      leaving.forEach((ref, index) => {
        own(ref, `the phase given to from at ${index + 1}`)
        if (leaving.indexOf(ref) !== index) {
          throw new Error(`[metakit] Machine.phases: from names ${ref.name} twice`)
        }
      })
      return fromOf(noInput, leaving)
    },
  }
}
