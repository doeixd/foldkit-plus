/**
 * The field names a Schema may declare: text that a read gives back as it is.
 * A read gives a lone surrogate as U+FFFD, so a record read from a place that
 * declares `\ud800` holds another name than the place does, and no reader or
 * writer could say which one is meant. Every door that takes a Schema asks
 * here; a key of a dictionary is data and is read as any text is.
 */
import { SchemaAST } from 'effect'
import { append, asJson, asText, every, marks } from './platform.js'
import { holdsLoneSurrogate } from './portable.js'

/** Whether copying or checking just the named text fields covers the whole record. */
export const fieldsComplete = (member: SchemaAST.Objects): boolean =>
  member.indexSignatures.length === 0 &&
  every(member.propertySignatures, property => typeof property.name === 'string')

type Part = readonly [ast: SchemaAST.AST, place: string]

const held = marks() // state: the Schemas whose names were asked down to their suspended parts, each once; each dies with its AST
const whole = marks() // state: the same with the suspended parts opened; each dies with its AST

/**
 * `ast`, once every field it declares has a name that a read gives back;
 * throws for one that has not, naming where it is. A suspended part is opened
 * where `opens` says so: a path asks it when it gets there, since one built
 * inside a recursive Schema may come before what the part names.
 */
export const readableNames = <A extends SchemaAST.AST>(ast: A, opens = false): A => {
  const known = opens ? whole : held
  const asked: Array<SchemaAST.AST> = []
  const parts: Array<Part> = []
  const add = (part: SchemaAST.AST, place: string): void => {
    if (known.has(part)) return
    known.add(part)
    append(asked, part)
    append(parts, [part, place])
  }
  const addAll = (types: ReadonlyArray<SchemaAST.AST>, place: string): void => {
    for (let at = 0; at < types.length; at++) add(types[at]!, place)
  }
  try {
    add(ast, '')
    for (let at = 0; at < parts.length; at++) {
      const part = parts[at]![0]
      const place = parts[at]![1]
      if (SchemaAST.isSuspend(part)) {
        if (opens) add(part.thunk(), place)
      } else if (SchemaAST.isUnion(part)) addAll(part.types, place)
      else if (SchemaAST.isDeclaration(part)) addAll(part.typeParameters, place)
      else if (SchemaAST.isArrays(part)) {
        addAll(part.elements, `${place}[]`)
        addAll(part.rest, `${place}[]`)
      } else if (SchemaAST.isObjects(part)) {
        for (let each = 0; each < part.propertySignatures.length; each++) {
          const { name, type } = part.propertySignatures[each]!
          if (typeof name === 'string' && holdsLoneSurrogate(name)) {
            throw new Error(
              `[metakit] a Schema declares the field ${asJson(name)}${place === '' ? '' : ` at ${place}`}: the name holds a lone surrogate, which a read gives as U+FFFD, so the field could not be read back. Give it another name`,
            )
          }
          add(type, place === '' ? asText(name) : `${place}.${asText(name)}`)
        }
        for (let each = 0; each < part.indexSignatures.length; each++)
          add(part.indexSignatures[each]!.type, place === '' ? '*' : `${place}.*`)
      }
    }
  } catch (thrown) {
    // Nothing stays marked of one refused, so it is refused each time it is taken.
    for (let at = 0; at < asked.length; at++) known.delete(asked[at]!)
    throw thrown
  }
  return ast
}
