/** Possible steps at a cut, from the messages the host admits and the machine's phase edges. */
import { Option } from 'effect'
import type { Machine, PhaseEdges } from '../machine.js'
import { isClientArm } from '../machineTypes.js'
import { memberName } from '../member.js'
import * as Path from '../path.js'
import { hasNul, holdsLoneSurrogate } from '../portable.js'
import type { EmitSpec } from '../transition.js'

type Segments = ReadonlyArray<string>
interface Arm {
  readonly name: string
  readonly emits: ReadonlyArray<EmitSpec>
  readonly writes: ReadonlyArray<{ readonly target: Segments }>
}
export type Arms = Readonly<Record<string, Arm>>

export interface Sources<T extends Arms> {
  /** Include pending replies and controls that can mount later. Omission means unknown. */
  readonly messages?: ReadonlyArray<T[keyof T]>
  /** An omitted entry may cause any message. An empty answer list is terminal. */
  readonly replies?: ReadonlyArray<{
    readonly emit: EmitSpec
    readonly answers: ReadonlyArray<T[keyof T]>
  }>
}

type Edges = PhaseEdges<unknown, unknown, string>
const edgesOf = (arm: Arm): Option.Option<Edges> =>
  // Machine.phases records these edges on the named arm. Only the path and phase names matter.
  'phaseEdges' in arm ? Option.some(arm.phaseEdges as Edges) : Option.none()

interface Reach<A> {
  readonly arms: ReadonlySet<A>
  /** Even a message gated out by phase needs the discriminant to reproduce its refusal. */
  readonly gate: Option.Option<{ readonly arm: A; readonly path: Segments }>
}

/**
 * The elements of a caller's list, each read once by position, so the list
 * that is checked is the list that is used whatever its iterator gives.
 */
export const listOnce = <A>(list: ReadonlyArray<A>, who: string): ReadonlyArray<A> => {
  if (!Array.isArray(list)) throw new Error(`${who} must be an array`)
  const length = list.length
  const out: Array<A> = []
  for (let i = 0; i < length; i++) {
    const element = Object.getOwnPropertyDescriptor(list, i)
    if (element === undefined || !Object.hasOwn(element, 'value'))
      throw new Error(`${who}[${i}] must be a data element`)
    out.push(element.value)
  }
  return out
}

export const reachable = <S, T extends Arms>(
  machine: Machine<S, T>,
  state: NoInfer<S>,
  sources: Sources<NoInfer<T>>,
): Reach<T[keyof T]> => {
  type A = T[keyof T]
  // cast: Object.values widens the union of this machine's named arms to its constraint.
  const all = Object.values(machine.transitions) as Array<A>
  const unknown = (): Reach<A> => ({ arms: new Set(all), gate: Option.none() })
  const check = (arm: A) => memberName(machine.transitions, arm, 'reachable', 'arm')
  const entries = new Set(all.flatMap(arm => arm.emits))
  const replies = new Map<EmitSpec, ReadonlyArray<A>>()
  const { messages: givenMessages, replies: givenReplies } = sources
  for (const [i, reply] of listOnce(givenReplies ?? [], 'reachable: replies').entries()) {
    const { emit, answers: givenAnswers } = reply
    const answers = listOnce(givenAnswers, `reachable: replies[${i}].answers`)
    if (!entries.has(emit)) throw new Error('reachable: take the emit from a machine arm')
    if (replies.has(emit)) throw new Error('reachable: declare answers for an emit once')
    answers.forEach(check)
    replies.set(emit, answers)
  }
  if (givenMessages === undefined) return unknown()
  const messages = listOnce(givenMessages, 'reachable: messages')
  messages.forEach(check)
  const candidates = new Set([...messages, ...all.filter(arm => !isClientArm(arm))])
  if (candidates.size === 0) return { arms: candidates, gate: Option.none() }

  const phases = new Set<string>()
  let space: Edges | undefined
  for (const arm of all) {
    const edges = edgesOf(arm)
    if (Option.isNone(edges)) continue
    const { path, phases: refs } = edges.value
    if (space === undefined) {
      space = edges.value
      // The reference compares well-formed text and refuses NUL. Only prune on exact labels.
      if (refs.some(({ name }) => holdsLoneSurrogate(name) || hasNul(name))) return unknown()
      const current = Path.readAt(path, state, false)
      if (Option.isNone(current) || !refs.some(ref => ref.name === current.value)) return unknown()
      phases.add(String(current.value))
    } else {
      const previous = space.phases
      if (refs.length !== previous.length || refs.some((ref, i) => ref !== previous[i]))
        return unknown()
    }
  }

  const arms = new Set<A>()
  let gate: Reach<A>['gate'] = Option.none()
  const waiting = new Map<string, Array<A>>()
  const pending = [...candidates]
  const phasePath = space?.path
  for (let i = 0; i < pending.length; i++) {
    const arm = pending[i]!
    if (arms.has(arm)) continue
    const edges = edgesOf(arm)
    if (Option.isSome(edges)) {
      const { path, edges: moves } = edges.value
      gate = Option.some({ arm, path })
      // Every alternative of a choice leaves the same set of phases.
      const from = moves[0]!.from
      if (!from.some(ref => phases.has(ref.name))) {
        for (const ref of from) {
          const blocked = waiting.get(ref.name) ?? []
          blocked.push(arm)
          waiting.set(ref.name, blocked)
        }
        continue
      }
      for (const { to } of moves) {
        if (phases.has(to.name)) continue
        phases.add(to.name)
        pending.push(...(waiting.get(to.name) ?? []))
      }
    } else if (
      phasePath !== undefined &&
      arm.writes.some(write => Path.meets(write.target, phasePath))
    )
      return unknown()

    arms.add(arm)
    for (const emit of arm.emits) {
      const answers = replies.get(emit)
      if (answers === undefined) return unknown()
      for (const answer of answers) {
        if (candidates.has(answer)) continue
        candidates.add(answer)
        pending.push(answer)
      }
    }
  }
  return { arms, gate }
}
