/**
 * How the Effect side's copies read a record's keys: what each field of the
 * structs at a place declares, a field held only by inheritance, and an own
 * property that is data. The copy of a record (`stateCopyForms.ts`) and of a
 * class (`stateCopyClass.ts`) both read by it.
 */
import type { SchemaAST } from 'effect'
import { signaturesOf } from './indexSignatures.js'
import { memoized } from './memoized.js'
import { inherited } from './loweredRules.js'
import { directShape } from './plainOption.js'
import { add, every, map, find, hasOwn, includes, scratch, type Table, table } from './platform.js'
import { flat, NONE, type Nodes, structsOf } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'

const named = (name: PropertyKey): PropertyKey => (typeof name === 'number' ? `${name}` : name)

/** The fields of `structs` and the key each is held at, read off each node once. */
const fieldsOf = (structs: ReadonlyArray<SchemaAST.Objects>) => (key: PropertyKey) => {
  const types = scratch<SchemaAST.AST>()
  let declared = false
  for (let each = 0; each < structs.length; each++) {
    const { propertySignatures } = structs[each]!
    for (let at = 0; at < propertySignatures.length; at++) {
      const property = propertySignatures[at]!
      if (named(property.name) !== key) continue
      add(types, property.type)
      declared = true
    }
    const signatures = signaturesOf(structs[each]!, key)
    for (let at = 0; at < signatures.length; at++) add(types, signatures[at]!.type)
  }
  return {
    guide: types.length === 0 ? NONE : flat(types),
    segment:
      declared && typeof key !== 'number' ? Segment.Field({ name: key }) : Segment.Key({ key }),
    declared,
  }
}

type Field = ReturnType<ReturnType<typeof fieldsOf>>

/** `read`, each declared field's answer kept. */
const kept = (read: (key: PropertyKey) => Field): ((key: PropertyKey) => Field) => {
  const answers: Table<PropertyKey, Field> = table()
  return (key: PropertyKey): Field => {
    const found = answers.get(key)
    if (found !== undefined) return found
    const field = read(key)
    // Only a declared field: a record's keys under an index signature are the caller's, and many.
    if (field.declared) answers.set(key, field)
    return field
  }
}

/** `fieldsOf` a single struct, each declared field's answer kept: the walk asks it of every row. */
const fieldsOfOne = /* @__PURE__ */ memoized((struct: SchemaAST.Objects) =>
  kept(fieldsOf([struct])),
)

// structsOf returns one stable list per place, so the union reader lives as long as the place.
const fieldsOfSeveral = /* @__PURE__ */ memoized((structs: ReadonlyArray<SchemaAST.Objects>) =>
  kept(fieldsOf(structs)),
)

/** What the structs at a place declare of each key. */
export const fieldsAt = (
  nodes: Nodes,
): ((key: PropertyKey) => Pick<Field, 'guide' | 'segment'>) => {
  const structs = structsOf(nodes)
  return structs.length === 0
    ? key => ({ guide: NONE, segment: Segment.Key({ key }) })
    : structs.length === 1
      ? fieldsOfOne(structs[0]!)
      : fieldsOfSeveral(structs)
}

// state: a struct's declared names, read once off its node; each dies with its node
const namesOf = /* @__PURE__ */ memoized((struct: SchemaAST.Objects) =>
  map(struct.propertySignatures, field => named(field.name)),
)

/** A declared field `copy` holds only by inheritance. */
export const unownedAt = (nodes: Nodes, copy: object): Segment | undefined => {
  const structs = structsOf(nodes)
  for (let at = 0; at < structs.length; at++) {
    const unowned = find(namesOf(structs[at]!), name => inherited(copy, name))
    // cast: `named` gives a number name as its text
    if (unowned !== undefined) return Segment.Field({ name: unowned as string | symbol })
  }
  return undefined
}

/** The value of an own property that is data. */
export const dataAt = (
  value: object,
  key: PropertyKey,
  shape = directShape,
): { readonly value: unknown } | undefined => {
  const descriptor = shape.descriptor(value, key)
  return descriptor !== undefined && hasOwn(descriptor, 'value')
    ? { value: descriptor.value }
    : undefined
}

/** Whether `a` and `b` hold the same keys, each once. */
export const sameKeys = (a: ReadonlyArray<PropertyKey>, b: ReadonlyArray<PropertyKey>): boolean =>
  a.length === b.length && every(a, key => includes(b, key))
