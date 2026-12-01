/**
 * `rec.make`: a record built from field expressions, the value of a write
 * that replaces a struct or a union's variant whole (`Transition.replace`).
 */
import { Option, SchemaAST } from 'effect'
import * as Node from '../node.js'

/** A list of `[name, option]` pairs: anything else, from data, is refused, never thrown on. */
const isFieldList = (value: unknown): value is ReadonlyArray<readonly [string, boolean]> =>
  Array.isArray(value) &&
  value.every(
    field =>
      Array.isArray(field) &&
      field.length === 2 &&
      typeof field[0] === 'string' &&
      typeof field[1] === 'boolean',
  )

/**
 * `rec.make(fields, ...values)`: the record of those fields to those values,
 * each field a `[name, option]` pair as `arr.append` takes them: where
 * `option` is true the Schema holds the field as an Effect `Option`, which
 * takes the value as some and null as none. A refused value refuses the
 * record; a null value is held as it is, for the Schema to take or refuse.
 */
export const recordOp: Node.Op<'rec.make'> = {
  id: 'rec.make',
  returns: 'operand',
  nulls: 'own',
  evaluate: args => {
    const refused = args.find(Node.isRefusal)
    if (refused !== undefined) return refused
    const [fields, ...values] = args
    if (!isFieldList(fields) || fields.length !== values.length) {
      return Node.illTyped('rec.make', 'a field per value', fields)
    }
    return Object.fromEntries(
      fields.map(([name, option], index) => {
        const value = values[index] ?? null
        return [name, option ? Option.fromNullOr(value) : value] as const
      }),
    )
  },
}

/**
 * The struct of `structs` a record with `fields` is a value of: the one that
 * declares every field it holds and whose literal fields (a tag) it holds as
 * those literals. `Transition.replace` builds a record of one member, so a
 * reader finds that member again from the record alone.
 */
export const memberOfRecord = (
  structs: ReadonlyArray<SchemaAST.Objects>,
  fields: ReadonlyArray<readonly [string, Node.Node]>,
): Option.Option<SchemaAST.Objects> =>
  Option.fromUndefinedOr(
    structs.find(member => {
      const declared = new Map(
        member.propertySignatures.flatMap(property =>
          typeof property.name === 'string' ? [[property.name, property.type] as const] : [],
        ),
      )
      return (
        fields.every(([name]) => declared.has(name)) &&
        [...declared].every(([name, type]) => {
          if (!SchemaAST.isLiteral(type) || SchemaAST.isOptional(type)) return true
          const held = fields.find(([each]) => each === name)?.[1]
          return held !== undefined && Node.$is('Lit')(held) && held.value === type.literal
        })
      )
    }),
  )

/** The fields and values of a `rec.make` call, where `node` is one. */
export const recordFields = (
  node: Node.Node,
): Option.Option<ReadonlyArray<readonly [string, Node.Node]>> => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.id !== 'rec.make') {
    return Option.none()
  }
  const [spec, ...values] = node.args
  if (
    spec === undefined ||
    !Node.$is('Lit')(spec) ||
    !Array.isArray(spec.value) ||
    spec.value.length !== values.length
  ) {
    return Option.none()
  }
  return Option.some(
    spec.value.map((field, index) => [
      String((field as ReadonlyArray<unknown>)[0]),
      values[index]!,
    ]),
  )
}
