/**
 * How the Effect side's copies read a record's keys: what each field of the
 * structs at a place declares, a field held only by inheritance, and an own
 * property that is data. The copy of a record (`stateCopyForms.ts`) and of a
 * class (`stateCopyClass.ts`) both read by it.
 */
import type { SchemaAST } from 'effect'
import { signaturesForCopy } from './indexSignatures.js'
import { memoized } from './memoized.js'
import { inherited } from './loweredRules.js'
import { directShape } from './plainOption.js'
import { add, every, map, find, hasOwn, includes, scratch, table } from './platform.js'
import { flat, NONE, type Nodes, structsOf, rootOf } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'

const named = (name: PropertyKey): PropertyKey => (typeof name === 'number' ? `${name}` : name)

interface Field {
  readonly guide: Nodes
  readonly segment: Segment
}

/** Only declared names can be cached. Index signatures admit unbounded caller keys. */
export const fieldsAt = /* @__PURE__ */ memoized((nodes: Nodes) => {
  const structs = structsOf(nodes)
  // A speculative selector failure must not change the guide for a later copy.
  const fixed = every(structs, node => node.indexSignatures.length === 0)
  const answers = table<PropertyKey, Field>()
  return (key: PropertyKey): Field => {
    const found = answers.get(key)
    if (found !== undefined) return found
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
      const signatures = signaturesForCopy(structs[each]!, key)
      for (let at = 0; at < signatures.length; at++) add(types, signatures[at]!.type)
    }
    if (types.length === 0) return { guide: NONE, segment: Segment.Key({ key }) }
    const field = {
      guide: types.length === 1 ? rootOf(types[0]!) : flat(types),
      segment:
        declared && typeof key !== 'number' ? Segment.Field({ name: key }) : Segment.Key({ key }),
    }
    if (declared && fixed) answers.set(key, field)
    return field
  }
})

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
