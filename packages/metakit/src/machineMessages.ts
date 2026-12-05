/**
 * A machine's Messages as one Schema: the union of `{ _tag, input }`, one
 * member per arm, each input the arm's own Schema. A server decodes a posted
 * form into it, a journal entry and an agent's call hold one of its values,
 * and a devtool's event stream carries them. Code names a transition by
 * value; the tag is its name on the wire.
 */
import { Option, Schema, SchemaAST } from 'effect'
import type { InputServicesOf, Machine, MessageOf } from './machineTypes.js'

/** The services decoding any of a machine's Messages needs: the union of its arms' input services. */
export type MessageServicesOf<Transitions extends Readonly<Record<string, unknown>>> = {
  readonly [K in keyof Transitions & string]: InputServicesOf<Transitions[K]>
}[keyof Transitions & string]

/** The Schema of a machine's Messages: it decodes a value of unknown shape into a `MessageOf<Transitions>`. */
export type Messages<Transitions extends Readonly<Record<string, unknown>>> = Schema.Codec<
  MessageOf<Transitions>,
  unknown,
  MessageServicesOf<Transitions>,
  MessageServicesOf<Transitions>
>

type ArmSchemas = {
  readonly inputSchema: Option.Option<Schema.Top>
  readonly suppliedSchema: Option.Option<Schema.Top>
}

const inputOf = (tag: string, arm: ArmSchemas, reader: string): Schema.Top =>
  Option.getOrThrowWith(
    arm.inputSchema,
    () =>
      new Error(
        `[metakit] ${reader}: transition "${tag}" has no input Schema (it was loaded from a bundle), so no Message of it can be decoded; build the machine from its definitions`,
      ),
  )

/** The `{ _tag, input }` a client sends for the arm under `tag`: no supplied values, which the host adds. */
export const inputMessageOf = (tag: string, arm: ArmSchemas, reader: string) =>
  Schema.TaggedStruct(tag, { input: inputOf(tag, arm, reader) })

// `Transition.make` records `Struct({})` for a transition with no supplied values, which `MessageOf` gives no `supplied` field.
const declaredSupplied = (arm: ArmSchemas): Option.Option<Schema.Top> =>
  Option.filter(
    arm.suppliedSchema,
    schema => !SchemaAST.isObjects(schema.ast) || schema.ast.propertySignatures.length > 0,
  )

const memberOf = (tag: string, arm: ArmSchemas) =>
  Option.match(declaredSupplied(arm), {
    onNone: () => inputMessageOf(tag, arm, 'Machine.messages'),
    onSome: supplied =>
      Schema.TaggedStruct(tag, { input: inputOf(tag, arm, 'Machine.messages'), supplied }),
  })

const built = new WeakMap<object, Schema.Top>()

/**
 * The Schema of `machine`'s Messages, derived from its arms and built once
 * per machine. A placed child's arms (`Machine.lift`, `Machine.each`) are
 * the machine's own, so a row's Message carries the row's key. An arm that
 * declares supplied values carries them in its Message, as `dispatch` takes
 * it; a client must not be trusted for them, so a server fills them before
 * it decodes a posted body. A Schema keeps an extra key unless the decode
 * call refuses it: decode with `{ onExcessProperty: 'error' }`. Throws for a
 * machine with an arm loaded from a bundle, which keeps no input Schema.
 */
export const messages = <State, Transitions extends Readonly<Record<string, unknown>>>(
  machine: Machine<State, Transitions>,
): Messages<Transitions> => {
  const known = built.get(machine)
  if (known !== undefined) return known as Messages<Transitions>
  const arms = machine.transitions as Readonly<Record<string, ArmSchemas>>
  const schema = Schema.Union(Object.entries(arms).map(([tag, arm]) => memberOf(tag, arm)))
  built.set(machine, schema)
  // cast: one member per arm, tagged by its key, with the arm's own input (and supplied) Schema, is MessageOf's union
  return schema as unknown as Messages<Transitions>
}
