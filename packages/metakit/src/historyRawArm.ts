/** Which arm a command of a history is given to: the one it names, or the one a raw command of an authored history reaches, asked as the reference runner asks it. */
import { Match, Option } from 'effect'
import type { AnyMachine, HistoryMode, RawCommand, SentCommand } from './historyTypes.js'
import { dispatched } from './loweredStep.js'
import { isClientArm } from './machineTypes.js'
import type { Transition } from './transitionShape.js'

/** Only a machine's own entries can name an arm, including names such as constructor. */
export const armNamed = (
  machine: AnyMachine,
  tag: string,
): Transition<unknown, unknown, unknown, unknown> | undefined =>
  Object.hasOwn(machine.transitions, tag) ? machine.transitions[tag] : undefined

/** The arm a raw command is routed to, as the reference runner routes it; none where no arm takes it. */
export const rawArm = <M extends AnyMachine>(
  machine: M,
  mode: HistoryMode,
  { message, supplied }: RawCommand,
): Option.Option<Transition<unknown, unknown, unknown, unknown>> => {
  const routed = dispatched(
    machine.transitions,
    message,
    supplied === undefined ? undefined : { supplied },
    arm => mode !== 'client' || isClientArm(arm),
  )
  // cast: an arm of a machine is a transition, whatever its types
  return routed.ok
    ? Option.some(routed.arm as Transition<unknown, unknown, unknown, unknown>)
    : Option.none()
}

/**
 * The tag of that arm, whose Schema says what its step emits. One transition may
 * stand under two tags, and either is of the same definition.
 */
export const rawTag = <M extends AnyMachine>(
  machine: M,
  mode: HistoryMode,
  command: RawCommand,
): Option.Option<string> =>
  Option.flatMap(rawArm(machine, mode, command), reached =>
    Option.fromUndefinedOr(
      Object.keys(machine.transitions).find(tag => machine.transitions[tag] === reached),
    ),
  )

/** The tag of the arm `command` is given to. */
export const tagOf = <M extends AnyMachine>(
  machine: M,
  mode: HistoryMode,
  command: SentCommand<M> | RawCommand,
): Option.Option<string> =>
  // cast: a command of a machine names an arm, whatever the machine's types
  Match.valueTags(command as SentCommand<AnyMachine> | RawCommand, {
    Sent: ({ arm }) => Option.some<string>(arm),
    Raw: raw => rawTag(machine, mode, raw),
  })
