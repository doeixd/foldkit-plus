/**
 * A machine's wire Messages as Schemas: the union of `{ _tag, input }`, one
 * member per arm, each input the arm's own Schema, with no `supplied` field.
 * `Machine.messages(machine)` decodes only the arms a client may send (excluding
 * arms declared to answer a named state's running work via `state.<Name>.answers`),
 * and `Machine.answers(machine)` decodes those answer arms for the runner alone.
 * Neither accepts a `supplied` property from the wire: a body carrying one is
 * refused at decode, and the host passes supplied values separately when stepping.
 */
import { Option, Schema } from 'effect'
import {
  isAnswerArm,
  type AnswerTransitions,
  type ClientTransitions,
  type InputServicesOf,
  type Machine,
  type WireMessageOf,
} from './machineTypes.js'

/** The services decoding any of a machine's Messages needs: the union of its arms' input services. */
export type MessageServicesOf<Transitions extends Readonly<Record<string, unknown>>> = {
  readonly [K in keyof Transitions & string]: InputServicesOf<Transitions[K]>
}[keyof Transitions & string]

/** The wire Message of the one arm `K`: the Schema of `{ _tag: K, input }` (no `supplied` field). */
export type MessageCase<
  Transitions extends Readonly<Record<string, unknown>>,
  K extends string,
> = Schema.Codec<
  Extract<WireMessageOf<Transitions>, { readonly _tag: K }>,
  unknown,
  InputServicesOf<Transitions[K]>,
  InputServicesOf<Transitions[K]>
>

/**
 * The Schema of a set of arms' wire Messages: it decodes a value of unknown
 * shape into a `WireMessageOf<Transitions>` (refusing any `supplied` field).
 * `cases` holds the Schema of each arm's own Message by the arm's name, so a
 * route or an agent's tool for one transition decodes it without narrowing
 * the union.
 */
export type Messages<Transitions extends Readonly<Record<string, unknown>>> = Schema.Codec<
  WireMessageOf<Transitions>,
  unknown,
  MessageServicesOf<Transitions>,
  MessageServicesOf<Transitions>
> & {
  readonly members: ReadonlyArray<MessageCase<Transitions, keyof Transitions & string>>
  readonly cases: {
    readonly [K in keyof Transitions & string]: MessageCase<Transitions, K>
  }
}

type ArmSchemas = {
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
}

const forbidSupplied = /*#__PURE__*/ Schema.Never.annotate({
  message: 'supplied values come from the host, not the wire',
})

const inputOf = (tag: string, arm: ArmSchemas, reader: string): Schema.Top =>
  Option.getOrThrowWith(
    arm.inputSchema,
    () =>
      new Error(
        `[metakit] ${reader}: transition "${tag}" has no input Schema (it was loaded from a bundle), so no Message of it can be decoded; build the machine from its definitions`,
      ),
  )

/**
 * The `{ _tag, input }` accepted from the wire for the arm under `tag`: no
 * supplied values, and any body carrying a `supplied` key is refused by the
 * Schema itself even without `onExcessProperty: 'error'`.
 */
export const inputMessageOf = (tag: string, arm: ArmSchemas, reader: string) =>
  Schema.TaggedStruct(tag, {
    input: inputOf(tag, arm, reader),
    supplied: Schema.optionalKey(forbidSupplied),
  })

const builtMessages = new WeakMap<object, Schema.Top>()
const builtAnswers = new WeakMap<object, Schema.Top>()

const buildSchema = (
  entries: ReadonlyArray<readonly [string, ArmSchemas]>,
  reader: string,
): Schema.Top =>
  Schema.Union(entries.map(([tag, arm]) => inputMessageOf(tag, arm, reader))).pipe(
    Schema.toTaggedUnion('_tag'),
  )

/**
 * The Schema of `machine`'s client-callable Messages, derived from its non-answer
 * arms and built once per machine, with each arm's own member by name (`cases`).
 * Arms declared to answer a state's running work (`state.<Name>.answers(...)`)
 * are excluded by construction — use `Machine.answers(machine)` for the runner.
 * No arm accepts a `supplied` field from the wire: a body carrying one is
 * refused at decode, and the host passes supplied values separately to
 * `Machine.dispatch` / `Machine.update` (or `Transition.step`). A Schema keeps
 * other extra keys unless the decode call refuses them (`{ onExcessProperty: 'error' }`).
 * Throws for a client arm loaded from a bundle, which keeps no input Schema.
 */
export const messages = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): Messages<ClientTransitions<Transitions>> => {
  const known = builtMessages.get(machine)
  if (known !== undefined) return known as Messages<ClientTransitions<Transitions>>
  const arms = machine.transitions as Readonly<Record<string, ArmSchemas>>
  const entries = Object.entries(arms).filter(([, arm]) => !isAnswerArm(arm))
  const schema = buildSchema(entries, 'Machine.messages')
  builtMessages.set(machine, schema)
  // cast: one member per client arm, tagged by its key, with the arm's own input Schema and no supplied field
  return schema as unknown as Messages<ClientTransitions<Transitions>>
}

/**
 * The Schema of `machine`'s effect-answer Messages — ONLY the arms declared to
 * answer a named state's running work (`state.<Name>.answers(...)`) — for the
 * effect runner alone, never for untrusted client input. Built once per machine,
 * with each answer arm by name (`cases`). Refuses any `supplied` field on the
 * wire; a machine with no answer arms gives a Schema that decodes nothing.
 * Throws for an answer arm loaded from a bundle, which keeps no input Schema.
 */
export const answers = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): Messages<AnswerTransitions<Transitions>> => {
  const known = builtAnswers.get(machine)
  if (known !== undefined) return known as Messages<AnswerTransitions<Transitions>>
  const arms = machine.transitions as Readonly<Record<string, ArmSchemas>>
  const entries = Object.entries(arms).filter(([, arm]) => isAnswerArm(arm))
  const schema = buildSchema(entries, 'Machine.answers')
  builtAnswers.set(machine, schema)
  // cast: one member per answer arm, tagged by its key, with the arm's own input Schema and no supplied field
  return schema as unknown as Messages<AnswerTransitions<Transitions>>
}
