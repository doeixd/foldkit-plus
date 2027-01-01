/** Builds declared states as a tagged union, with child transitions lifted into their states. */
import { Option, Schema, SchemaAST } from 'effect'
import { absenceOf } from './absence.js'
import { impossibleInState } from './variantWrite.js'
import { plainHeld } from './writeHoldRun.js'
import type {
  AnswersEnv,
  AnyEachPlace,
  Member,
  ShapeMember,
  StateAnswers,
  StateRef,
  StateRefs,
  States,
  StatesEnv,
  StateShape,
  StatesSpec,
} from './machineMakeStateTypes.js'
import { isTrue, phasesWith } from './machinePhases.js'
import type { Phase, PhaseEdges } from './machinePhaseTypes.js'
import {
  armsOf,
  asAnswer,
  asInternal,
  isInternalArm,
  lowerStates,
  placed,
  placementOf,
  preserveOrigin,
  type AnyTransition,
  type Machine,
  type Placement,
} from './machineTypes.js'
import { made } from './made.js'
import { ownMachine } from './machineMade.js'
import * as Node from './node.js'
import { andOp } from './ops/bool.js'
import { toNode, wrap, type ExprInput } from './ops/core.js'
import { isOp } from './ops/eq.js'
import * as Path from './path.js'
import { membersDroppingChecks } from './absenceShape.js'
import { withGuard } from './transitionPreserve.js'
import { set } from './transitionMake.js'
import { lift } from './transitionLift.js'
import type { Transition } from './transitionShape.js'

/** A lifted child arm checks the state that holds it before evaluating its guard. */
const insideState = (
  transition: Transition<unknown, unknown, unknown, unknown>,
  state: string,
): Transition<unknown, unknown, unknown, unknown> => {
  const guarded = placed(
    withGuard(
      transition,
      wrap(
        Node.If({
          cond: Node.Call({
            op: isOp,
            args: [
              Node.Path({ segments: ['state', '_tag'], ast: Option.none() }),
              Node.Lit({ value: state }),
            ],
          }),
          then: Path.nodeOf(transition.when),
          otherwise: Node.Lit({ value: false }),
        }),
      ),
    ),
    Option.getOrThrow(placementOf(transition)),
  )
  return preserveOrigin(transition, guarded)
}

type AnyMachine = Machine<unknown, Readonly<Record<string, AnyTransition<unknown>>>>
const isEachPlace = (member: Member): member is AnyEachPlace =>
  typeof member === 'object' && member !== null && '_tag' in member && member._tag === 'EachPlace'

/** Whether `member` is given as a child machine; `makeStates` asks who made it. */
const isChildMachine = (member: Member): member is AnyMachine =>
  typeof member === 'object' &&
  member !== null &&
  'transitions' in member &&
  'stateSchema' in member

/** A child machine placed in a state: the state, the member's name, and the member. */
interface Place {
  readonly state: string
  readonly field: string
  readonly member: AnyMachine | AnyEachPlace
}

const isOptionalMember = (member: Member): boolean =>
  Schema.isSchema(member) && absenceOf(member.ast).forms.omitted

const pathDeclaresField = (path: Path.AnyPath, field: string): boolean =>
  Option.match(Path.astOf(path), {
    onNone: () => true,
    onSome: ast => {
      const structs = membersDroppingChecks(ast).filter(SchemaAST.isObjects)
      return (
        structs.length === 0 || structs.every(m => m.propertySignatures.some(p => p.name === field))
      )
    },
  })

const schemaOfMember = (member: Member): Schema.Top =>
  Schema.isSchema(member)
    ? member
    : isEachPlace(member)
      ? member.list
      : // cast: a machine's state Schema is a Schema; `Member` types only what is read of it
        (member.stateSchema as Schema.Top)

/** Where `start` gives nothing for a child member: its own start, or an empty list of rows. */
const childStart = (member: Member, state: string, field: string): Option.Option<unknown> =>
  isEachPlace(member)
    ? Option.some(member.empty)
    : isChildMachine(member)
      ? Option.some(
          Option.getOrThrowWith(
            member.start,
            () =>
              new Error(
                `[metakit] Machine.make: the child "${field}" of state ${state} has no start, so its value must be given`,
              ),
          ),
        )
      : Option.none()

/** Build the machine `Machine.make` is given `states` for. */
const makeStates: States<StateShape, StatesSpec>[typeof lowerStates] = (given, make) => {
  const config = { ...given, states: given.states.spec }
  const names = Object.keys(config.states)
  if (names.length === 0) throw new Error('[metakit] Machine.make: states names no state')
  const places: Array<Place> = []
  for (const name of names) {
    for (const [field, member] of Object.entries(config.states[name]!)) {
      if (field === '_tag') {
        throw new Error(
          `[metakit] Machine.make: state ${name} has a member "_tag", the field that names the state`,
        )
      }
      if (isEachPlace(member) || isChildMachine(member)) {
        ownMachine(
          'Machine.make',
          isEachPlace(member) ? member.child : member,
          `the child "${field}" of state ${name}`,
        )
        places.push({ state: name, field, member })
      }
    }
  }
  const stateSchema = Schema.Union(
    names.map(name =>
      Schema.TaggedStruct(
        name,
        Object.fromEntries(
          Object.entries(config.states[name]!).map(([field, member]) => [
            field,
            schemaOfMember(member),
          ]),
        ),
      ),
    ),
  )

  const valueOf = (name: string, given: Readonly<Record<string, unknown>> = {}): unknown => {
    const members = config.states[name]!
    const extra = Object.keys(given).find(field => !Object.hasOwn(members, field))
    if (extra !== undefined) {
      throw new Error(`[metakit] Machine.make: "${extra}" is not a member of state ${name}`)
    }
    return Object.fromEntries([
      ['_tag', name],
      ...Object.entries(members).flatMap(([field, member]) => {
        if (Object.hasOwn(given, field)) return [[field, given[field]] as const]
        const start = childStart(member, name, field)
        if (Option.isSome(start)) return [[field, start.value] as const]
        if (isOptionalMember(member)) return []
        throw new Error(`[metakit] Machine.make: the value of state ${name} needs its "${field}"`)
      }),
    ])
  }

  const refOf = (name: string): Phase<unknown, string, unknown> => {
    const ref = (fields?: Readonly<Record<string, unknown>>) => valueOf(name, fields)
    Object.defineProperty(ref, 'name', { value: name })
    const answers = (...refs: ReadonlyArray<unknown>) =>
      Object.freeze({ state: phaseRef, answers: Object.freeze([...refs]) })
    const phaseRef = Object.freeze(Object.assign(ref, { _tag: 'Phase' as const, answers }))
    return phaseRef
  }
  // cast: a reference names a phase of this machine's own state, whatever its type
  const { phase, from } = phasesWith(stateSchema, state => state, refOf as never)
  // cast: phasesWith keyed one reference per state by its name, each made by refOf
  const state = phase as unknown as StateRefs<StateShape>
  type Ref = StateRef<StateShape, string>

  const childFields = (name: string): ReadonlySet<string> =>
    new Set(places.filter(place => place.state === name).map(place => place.field))

  type Paths = {
    readonly variant: Readonly<Record<string, unknown>>
    readonly input: unknown
    readonly supplied: unknown
  }
  /** What `Machine.phases`' `from` gives, as this module calls it. */
  interface Builder {
    readonly input: (input: Schema.Top) => {
      readonly to: (target: Ref, apply: (env: Paths) => unknown) => unknown
      readonly choose: (alternatives: (env: Paths) => ReadonlyArray<object>) => unknown
    }
  }
  const pathsOf = (env: Paths) => ({ state: env.variant, input: env.input, supplied: env.supplied })

  /** Refuse a callback that gives a child or an unknown member of `target`. */
  const checkGiven = (target: string, given: object): void => {
    if (Path.isPath(given)) return
    const children = childFields(target)
    for (const field of Object.keys(given)) {
      if (children.has(field)) {
        throw new Error(
          `[metakit] Machine.make: the transition into ${target} gives its child "${field}", which only the child's own transitions write`,
        )
      }
      if (!Object.hasOwn(config.states[target]!, field)) {
        throw new Error(
          `[metakit] Machine.make: the transition into ${target} gives "${field}", which is not a field of state ${target}`,
        )
      }
    }
  }

  /** The entered state's fields read off what `to`'s callback gave, each child at its start. */
  const entered = (target: string, given: object): object => {
    checkGiven(target, given)
    const children = childFields(target)
    const isPath = Path.isPath(given)
    const read = given as Readonly<Record<string, unknown>>
    return Object.fromEntries(
      Object.entries(config.states[target]!).flatMap(([field, member]) => {
        if (children.has(field)) {
          return [[field, plainHeld(Option.getOrThrow(childStart(member, target, field)))]]
        }
        const value = isPath && !pathDeclaresField(given, field) ? undefined : read[field]
        if (value !== undefined) return [[field, value]]
        if (isOptionalMember(member)) return []
        throw new Error(
          `[metakit] Machine.make: the transition into ${target} does not give "${field}"`,
        )
      }),
    )
  }

  /** What a transition that stays in `target` changes, as writes of the state's own fields. */
  const changed = (target: string, env: Paths, given: object) => {
    checkGiven(target, given)
    return Object.entries(given).map(([field, value]) => {
      // cast: a state's field read through the variant is a writable path of the machine's state
      return set(env.variant[field] as never, value as ExprInput<never, unknown>)
    })
  }

  const leaving = (
    input: Schema.Top,
    refs: ReadonlyArray<Ref>,
    conditions: ReadonlyArray<(paths: never) => unknown>,
    internal = false,
  ) => {
    const finish = (built: unknown): unknown =>
      internal && typeof built === 'object' && built !== null ? asInternal(built) : built
    return {
      internal: () => leaving(input, refs, conditions, true),
      when: (holds: (paths: never) => unknown) =>
        leaving(input, refs, [...conditions, holds], internal),
      to: (target: Ref, entry?: (paths: never) => object) => {
        // cast: refs are this machine's phases, which phasesWith's builder takes; it reads either form of what a callback gives
        const builder = (from as unknown as (...refs: ReadonlyArray<Ref>) => Builder)(
          ...refs,
        ).input(input)
        const stays = refs.length === 1 && refs[0] === target
        const outcome = (env: Paths) => {
          const given = entry?.(pathsOf(env) as never) ?? {}
          // A state with no members is entered by its name alone.
          if (stays || Object.keys(config.states[target.name]!).length === 0) {
            return { writes: changed(target.name, env, given) }
          }
          return { with: entered(target.name, given) }
        }
        if (conditions.length === 0) {
          return finish(
            builder.to(target, (env: Paths) => {
              const chosen = outcome(env)
              return 'writes' in chosen ? chosen.writes : chosen
            }),
          )
        }
        return finish(
          builder.choose((env: Paths) => [
            {
              when: wrap(
                conditions
                  .map(holds => toNode(holds(pathsOf(env) as never) as ExprInput<never, unknown>))
                  .reduce((left, right) => Node.Call({ op: andOp, args: [left, right] })),
              ),
              to: target,
              ...outcome(env),
            },
          ]),
        )
      },
      choose: (
        alternatives: (paths: never) => ReadonlyArray<{
          readonly when?: unknown
          readonly otherwise?: true
          readonly to: Ref
          readonly with?: object
        }>,
      ) => {
        // cast: refs are this machine's phases, which phasesWith's builder takes
        const builder = (from as unknown as (...refs: ReadonlyArray<Ref>) => Builder)(
          ...refs,
        ).input(input)
        return finish(
          builder.choose((env: Paths) => {
            const outerCond =
              conditions.length === 0
                ? Option.none<Node.Node>()
                : Option.some(
                    conditions
                      .map(holds =>
                        toNode(holds(pathsOf(env) as never) as ExprInput<never, unknown>),
                      )
                      .reduce((left, right) => Node.Call({ op: andOp, args: [left, right] })),
                  )
            const givenAlternatives = alternatives(pathsOf(env) as never)
            return givenAlternatives.map((alt, index) => {
              const stays = refs.length === 1 && refs[0] === alt.to
              const given = alt.with ?? {}
              const empty = Object.keys(config.states[alt.to.name]!).length === 0
              // An alternative that stays writes only what it changes; the phase lowering
              // writes it whole, carrying the rest and its children, where another one leaves.
              const payload =
                stays || empty
                  ? { writes: changed(alt.to.name, env, given) }
                  : { with: entered(alt.to.name, given) }
              if ('otherwise' in alt) {
                if (index !== givenAlternatives.length - 1) {
                  throw new Error(
                    '[metakit] Machine.states: otherwise must be the last alternative',
                  )
                }
                return Option.match(outerCond, {
                  onNone: () => ({ otherwise: true as const, to: alt.to, ...payload }),
                  onSome: outer => ({ when: wrap(outer), to: alt.to, ...payload }),
                })
              }
              const ownCond = toNode(alt.when as ExprInput<never, unknown>)
              const combined = Option.match(outerCond, {
                onNone: () => ownCond,
                onSome: outer =>
                  Node.If({
                    cond: isTrue(outer),
                    then: ownCond,
                    otherwise: Node.Lit({ value: false }),
                  }),
              })
              return { when: wrap(combined), to: alt.to, ...payload }
            })
          }),
        )
      },
    }
  }

  const on = (input: Schema.Top) => ({
    from: (...refs: ReadonlyArray<Ref>) => leaving(input, refs, [], false),
    internal: () => ({
      from: (...refs: ReadonlyArray<Ref>) => leaving(input, refs, [], true),
    }),
  })
  const env = { state, on, from: on(Schema.Struct({})).from }
  // cast: the env is built for the spec the machine was given
  const own = config.transitions?.(env as unknown as StatesEnv<StateShape>) ?? {}
  const ownArms = armsOf(own as Readonly<Record<string, object>>)
  const answerStatesByTag = new Map<string, Array<string>>()
  if (config.answers !== undefined) {
    const validStates = new Set<unknown>(Object.values(state))
    const declared = config.answers({
      state,
      transitions: ownArms,
    } as unknown as AnswersEnv<StateShape, Readonly<Record<string, unknown>>>)
    for (const entry of declared as ReadonlyArray<StateAnswers<unknown, string, string>>) {
      if (
        typeof entry !== 'object' ||
        entry === null ||
        !validStates.has(entry.state) ||
        !Array.isArray(entry.answers)
      ) {
        throw new Error(
          '[metakit] Machine.make: answers must be declared through state.<Name>.answers(...) on a state of this machine',
        )
      }
      if (entry.answers.length === 0) {
        throw new Error(
          `[metakit] Machine.make: state ${entry.state.name}.answers requires at least one transition`,
        )
      }
      for (const arm of entry.answers) {
        const tag =
          typeof arm === 'object' && arm !== null && 'name' in arm && typeof arm.name === 'string'
            ? arm.name
            : undefined
        if (tag === undefined || !Object.hasOwn(ownArms, tag) || ownArms[tag] !== arm) {
          throw new Error(
            `[metakit] Machine.make: state ${entry.state.name}.answers names a transition that is not one of this machine's own transitions`,
          )
        }
        if (isInternalArm(arm)) {
          throw new Error(
            `[metakit] Machine.make: transition "${tag}" is internal and cannot answer state ${entry.state.name}`,
          )
        }
        if ('phaseEdges' in arm) {
          const edges = (arm as { readonly phaseEdges: PhaseEdges<unknown, unknown, string> })
            .phaseEdges.edges
          if (!edges.some(edge => edge.from.includes(entry.state))) {
            throw new Error(
              `[metakit] Machine.make: transition "${tag}" cannot answer state ${entry.state.name} because it does not leave ${entry.state.name}`,
            )
          }
        } else if (
          'when' in arm &&
          impossibleInState(
            Path.nodeOf((arm as { readonly when: Path.Expr<never, unknown> }).when),
            entry.state.name,
          )
        ) {
          throw new Error(
            `[metakit] Machine.make: transition "${tag}" cannot answer state ${entry.state.name} because it does not leave ${entry.state.name}`,
          )
        }
        const list = answerStatesByTag.get(tag) ?? []
        if (!list.includes(entry.state.name)) list.push(entry.state.name)
        answerStatesByTag.set(tag, list)
      }
    }
    for (const [tag, declaredStates] of answerStatesByTag) {
      const arm = ownArms[tag]!
      if ('phaseEdges' in arm) {
        const edges = (arm as { readonly phaseEdges: PhaseEdges<unknown, unknown, string> })
          .phaseEdges.edges
        for (const edge of edges) {
          for (const source of edge.from) {
            if (!declaredStates.includes(source.name)) {
              throw new Error(
                `[metakit] Machine.make: transition "${tag}" leaves state ${source.name}, which does not declare it as an answer; declare ${source.name}.answers(transitions.${tag}) or split the transition`,
              )
            }
          }
        }
      }
    }
  }

  const transitions = new Map<string, readonly [AnyTransition<unknown>, string]>()
  const add = (tag: string, transition: AnyTransition<unknown>, source: string) => {
    const first = transitions.get(tag)
    if (first !== undefined) {
      throw new Error(
        `[metakit] Machine.make: ${first[1]} and ${source} both name a transition "${tag}"`,
      )
    }
    transitions.set(tag, [transition, source])
  }
  for (const [tag, transition] of Object.entries(own)) {
    const answerStates = answerStatesByTag.get(tag)
    const marked =
      answerStates === undefined
        ? (transition as AnyTransition<unknown>)
        : asAnswer(transition as AnyTransition<unknown>, answerStates)
    add(tag, marked, 'the transitions')
  }
  for (const place of places) {
    const at = Path.make<unknown, never>(
      [place.field],
      Option.some(schemaOfMember(config.states[place.state]![place.field]!).ast),
    )
    const source = `the child "${place.field}" of state ${place.state}`
    const { member } = place
    const lifted: Readonly<Record<string, unknown>> = isEachPlace(member)
      ? member.placeAt(at, Option.some(place.state))
      : Object.fromEntries(
          Object.entries(member.transitions).map(([tag, transition]) => [
            tag,
            preserveOrigin(
              transition,
              placed(
                // The machine's own Schema, so a lifted write knows the state that holds its place.
                lift(at, transition as Transition<unknown, unknown, unknown, unknown>, {
                  state: stateSchema as Schema.Codec<unknown, unknown, unknown, unknown>,
                }),
                {
                  at: [place.field],
                  state: Option.some(place.state),
                  machine: member,
                  tag,
                  each: false,
                  key: Option.none(),
                },
              ),
            ),
          ]),
        )
    for (const [tag, transition] of Object.entries(lifted)) {
      add(
        tag,
        insideState(
          transition as Transition<unknown, unknown, unknown, unknown>,
          place.state,
        ) as AnyTransition<unknown>,
        source,
      )
    }
  }

  const start =
    typeof config.start === 'function'
      ? (config.start as (env: unknown) => unknown)(env)
      : config.start
  const declaredPlaces: Array<Placement> = places.map(place => ({
    at: [place.field],
    state: Option.some(place.state),
    machine: (isEachPlace(place.member) ? place.member.child : place.member) as AnyMachine,
    tag: '',
    each: isEachPlace(place.member),
    key: Option.none(),
  }))
  return make(
    {
      state: stateSchema,
      ...(start === undefined ? {} : { start }),
      transitions: Object.fromEntries(
        [...transitions].map(([tag, [transition]]) => [tag, transition]),
      ),
    },
    {
      places: declaredPlaces,
      own: { states: state },
    },
  )
}

/** Declare named states for `Machine.make({ states })` (fields, child machines, or `Machine.each`). */
export const states = <const Spec extends StatesSpec>(
  spec: Spec,
): States<
  { readonly [N in keyof Spec]: { readonly [F in keyof Spec[N]]: ShapeMember<Spec[N][F]> } },
  Spec
> =>
  made('states', {
    // What was declared: the caller's record may change after.
    spec: Object.freeze(
      Object.fromEntries(
        Object.entries(spec).map(([name, members]) => [name, Object.freeze({ ...members })]),
      ),
    ),
    [lowerStates]: makeStates,
  })
