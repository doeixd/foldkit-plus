/**
 * How the Effect side copies a state (`stateCopy.ts`) by its Schema: the
 * candidate type nodes of each place (a union's members, each unwrapped),
 * and the kinds only this side knows, each rebuilt from what was read of it
 * once: an `Option`, a `Schema.Class` instance (through its own class, from
 * copies of its fields), a keyed list (from copies of its rows, or of only
 * the rows a step added, where the list before was one MetaKit made), a
 * `Redacted`, and Effect's `BigDecimal`, `HashMap`, `HashSet` and `Chunk`.
 */
import {
  Exit,
  Option,
  Predicate,
  Redacted,
  Schema,
  SchemaAST,
  SchemaParser,
  SchemaTransformation,
} from 'effect'
import { optionInner } from './absenceShape.js'
import { inherited } from './loweredRules.js'
import { setListOf } from './pathSchema.js'
import { marks } from './platform.js'
import {
  type Copy,
  copyOf,
  type Copying,
  type Guide,
  isObject,
  keep,
  made,
  NOT_MINE,
  ours,
  priorAt,
  settled,
  Stop,
} from './stateCopy.js'
import { declarationsOf, flat, kindCopiers, NONE, type Nodes, structsOf } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'
import { classFields, mapOf, redactedInner } from './wholeCheckForms.js'
import { indexKeys, positionAst, unwrap } from './wholeCheckPath.js'

const named = (name: PropertyKey): PropertyKey => (typeof name === 'number' ? String(name) : name)

/** The fields of `structs` and the key each is held at, read off each node once. */
const fieldsOf = (structs: ReadonlyArray<SchemaAST.Objects>) => (key: PropertyKey) => {
  const types: Array<SchemaAST.AST> = []
  let declared = false
  for (const struct of structs) {
    for (const property of struct.propertySignatures) {
      if (named(property.name) !== key) continue
      types.push(property.type)
      declared = true
    }
    for (const signature of struct.indexSignatures) {
      // Asked of a record holding only `key`, so the caller's value is not read again.
      if (indexKeys({ [key]: 0 }, signature.parameter).length > 0) types.push(signature.type)
    }
  }
  return {
    guide: types.length === 0 ? NONE : flat(types),
    segment:
      declared && typeof key !== 'number' ? Segment.Field({ name: key }) : Segment.Key({ key }),
  }
}

const someProto: object = Object.getPrototypeOf(Option.some(0))
const noneProto: object = Object.getPrototypeOf(Option.none())
const redactedProto: object = Object.getPrototypeOf(Redacted.make(0))
// Effect's one `none`: nothing in it to change through Effect's API.
made.add(Option.none())

const effectGuide: Guide<Nodes, Segment> = {
  fields: nodes => {
    const structs = structsOf(nodes)
    return structs.length === 0
      ? key => ({ guide: NONE, segment: Segment.Key({ key }) })
      : fieldsOf(structs)
  },
  inherited: (nodes, copy) => {
    for (const struct of structsOf(nodes)) {
      const unowned = struct.propertySignatures.find(each => inherited(copy, named(each.name)))
      if (unowned !== undefined) return Segment.Field({ name: String(named(unowned.name)) })
    }
    return undefined
  },
  index: (nodes, at, length) =>
    flat(
      nodes
        .filter(SchemaAST.isArrays)
        .flatMap(list => Option.toArray(positionAst(list, at, length))),
    ),
  element: nodes =>
    flat(
      declarationsOf(nodes).flatMap(each =>
        Option.toArray(Option.map(setListOf(each), set => set.element)),
      ),
    ),
  entry: nodes => {
    const maps = declarationsOf(nodes).flatMap(each => Option.toArray(mapOf(each)))
    return [flat(maps.map(each => each.key)), flat(maps.map(each => each.value))]
  },
  kind: (nodes, value, proto, earlier, copy, state) => {
    if (proto === someProto || proto === noneProto)
      return optionCopy(nodes, value, proto, earlier, copy, state)
    if (proto === redactedProto) return redactedCopy(nodes, value, copy, state)
    if (proto !== null && priorAt(proto, '~effect/BigDecimal') !== undefined) {
      declarationsOf(nodes).forEach(learnDecimal)
      return decimalProtos.has(proto)
        ? bigDecimalCopy(value, proto, state)
        : new Stop<Segment>(
            [],
            'a BigDecimal whose prototype is not the one a BigDecimal Schema met so far makes',
          )
    }
    const registered = proto === null ? undefined : kindCopiers.get(proto)
    if (registered !== undefined) return registered(nodes, value, earlier, copy, state)
    return classCopy(value, proto, earlier, copy, state)
  },
  indexSegment: index => Segment.Index({ index }),
  keySegment: key => Segment.Key({ key }),
}

/** The keys of `value`'s own properties, where they are exactly `keys`. */
const ownExactly = (value: object, keys: ReadonlyArray<PropertyKey>): boolean => {
  const own = Reflect.ownKeys(value)
  return own.length === keys.length && own.every(key => keys.includes(key))
}

const dataAt = (value: object, key: PropertyKey): { readonly value: unknown } | undefined => {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  return descriptor !== undefined && 'value' in descriptor ? { value: descriptor.value } : undefined
}

const optionCopy = (
  nodes: Nodes,
  value: object,
  proto: object,
  earlier: unknown,
  copy: Copy<Nodes>,
  state: Copying,
): unknown => {
  if (proto === noneProto) {
    return ownExactly(value, []) ? Option.none() : new Stop<Segment>([], undefined)
  }
  const held = ownExactly(value, ['value']) ? dataAt(value, 'value') : undefined
  // An `Option` is named through the value it holds.
  if (held === undefined) return new Stop<Segment>([], undefined)
  const inner = flat(declarationsOf(nodes).flatMap(each => Option.toArray(optionInner(each))))
  const part = copy(inner, held.value, priorAt(earlier, 'value'))
  if (part instanceof Stop) return part
  return ours.has(value) && part === held.value
    ? value
    : keep(Option.some(part), settled(part), state)
}

const redactedCopy = (nodes: Nodes, value: object, copy: Copy<Nodes>, state: Copying): unknown => {
  const label = dataAt(value, 'label')
  if (!ownExactly(value, label === undefined ? [] : ['label']))
    return new Stop<Segment>([], undefined)
  let hidden: unknown
  try {
    // cast: its prototype is a Redacted's; Effect's registry answers for a Redacted it made
    hidden = Redacted.value(value as Redacted.Redacted<unknown>)
  } catch {
    return new Stop<Segment>([], 'a Redacted whose value cannot be read')
  }
  const inner = flat(declarationsOf(nodes).flatMap(each => Option.toArray(redactedInner(each))))
  const part = copy(inner, hidden, undefined)
  if (part instanceof Stop) return part
  // Never `made`: `Redacted.unsafeWipe` changes one.
  const out =
    ours.has(value) && part === hidden
      ? value
      : Redacted.make(part, typeof label?.value === 'string' ? { label: label.value } : undefined)
  ours.add(out)
  state.fresh.add(out)
  return out
}

/** Effect's own `BigDecimal` prototypes (one per copy of Effect), each learned from a BigDecimal Schema's declaration. */
const decimalProtos = marks() // state: grows as BigDecimal Schemas are met; never shrinks

const decimalAsked = marks() // state: the declarations `learnDecimal` has read; each dies with its node

/**
 * Learns Effect's `BigDecimal` prototype from a BigDecimal Schema's
 * declaration: its own JSON codec decodes `"0"` into a `BigDecimal` Effect
 * made. So only a state that declares a `BigDecimal` reaches Effect's
 * `BigDecimal` module, and every step page bundles none of it.
 */
const learnDecimal = (node: SchemaAST.Declaration): void => {
  if (decimalAsked.has(node)) return
  decimalAsked.add(node)
  const { representation, toCodecJson } = node.annotations ?? {}
  if (!Predicate.isObject(representation) || representation['id'] !== 'effect/schema/BigDecimal')
    return
  const link: unknown = typeof toCodecJson === 'function' ? toCodecJson([]) : undefined
  if (
    !(link instanceof SchemaAST.Link) ||
    !(link.transformation instanceof SchemaTransformation.Transformation)
  )
    return
  const codec = SchemaAST.decodeTo(link.to, SchemaAST.unknown, link.transformation)
  // cast: Effect's own string-to-BigDecimal codec asks no service
  const exit = SchemaParser.decodeUnknownExit(
    Schema.make(codec) as Schema.ConstraintDecoder<unknown, never>,
  )('0')
  if (Exit.isSuccess(exit) && isObject(exit.value)) {
    const proto: unknown = Object.getPrototypeOf(exit.value)
    if (isObject(proto)) decimalProtos.add(proto)
  }
}

/** The own keys a `BigDecimal` holds: its value and scale, and the normalized form Effect caches in it. */
const decimalKeys: ReadonlyArray<PropertyKey> = ['value', 'scale', 'normalized']

/**
 * A `BigDecimal`'s copy, rebuilt at every check: its value and scale read
 * once into a new object of Effect's own prototype (`proto`, one
 * `learnDecimal` found). A normalized form it caches is dropped, so none a
 * caller forged is read. Not frozen: Effect caches its normalized form in
 * it. Never trusted: a caller can write into it.
 */
const bigDecimalCopy = (value: object, proto: object, state: Copying): unknown => {
  const other = Reflect.ownKeys(value).find(key => !decimalKeys.includes(key))
  if (other !== undefined) return new Stop<Segment>([Segment.Key({ key: other })], undefined)
  const digits = dataAt(value, 'value')?.value
  const scale = dataAt(value, 'scale')?.value
  if (typeof digits !== 'bigint' || typeof scale !== 'number') {
    return new Stop<Segment>([], 'a BigDecimal whose value and scale cannot be read')
  }
  const out: object = Object.create(proto)
  Object.defineProperty(out, 'value', {
    value: digits,
    enumerable: true,
    writable: true,
    configurable: true,
  })
  Object.defineProperty(out, 'scale', {
    value: scale,
    enumerable: true,
    writable: true,
    configurable: true,
  })
  ours.add(out)
  state.fresh.add(out)
  return out
}

/**
 * A `Schema.Class` instance's copy: the class is found by the instance's
 * prototype and must be a Schema class (its `ast` a class declaration);
 * its own properties are read once, copied under that class's fields, and
 * handed to its constructor, which rebuilds it as it builds any (its checks
 * left to the whole check, which asks the place's own class of it). An
 * instance whose own properties its rebuild does not hold, the same, is
 * refused: it held state its fields do not give. State the class keeps
 * where no property shows it (`#private`) is what its constructor makes
 * from the fields; its methods can change it later, so the copy is frozen
 * but never trusted, and is checked again at every step.
 */
const classCopy = (
  value: object,
  proto: object | null,
  earlier: unknown,
  copy: Copy<Nodes>,
  state: Copying,
): unknown => {
  if (proto === null) return NOT_MINE
  const ctor = priorAt(proto, 'constructor')
  if (typeof ctor !== 'function' || priorAt(ctor, 'prototype') !== proto) return NOT_MINE
  const ast: unknown = Reflect.get(ctor, 'ast')
  if (!SchemaAST.isAST(ast)) return NOT_MINE
  const own = classFields(SchemaAST.toType(ast))
  if (Option.isNone(own)) return NOT_MINE
  const fields = flat([own.value])
  const fieldOf = effectGuide.fields(fields, value)
  const input: Record<PropertyKey, unknown> = {}
  let same = ours.has(value)
  for (const key of Reflect.ownKeys(value)) {
    const { guide, segment } = fieldOf(key)
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) {
      return new Stop<Segment>([segment ?? Segment.Key({ key })], undefined)
    }
    const part = copy(guide, descriptor.value, priorAt(earlier, key))
    if (part instanceof Stop) return part.under(segment)
    input[key] = part
    same &&= part === descriptor.value
  }
  if (same) return value
  const name = String(priorAt(ctor, 'identifier') ?? priorAt(ctor, 'name'))
  let rebuilt: object
  try {
    // cast: a Schema.Class constructor takes its fields and its make options
    rebuilt = new (ctor as new (fields: object, options: object) => object)(input, {
      disableChecks: true,
    })
  } catch {
    // Its constructor refuses the fields (a `oneOf` both members now match): the copy holds
    // them as an instance does, for the whole check to refuse at the field that fails.
    rebuilt = Object.create(proto) as object
    for (const key of Reflect.ownKeys(input)) {
      Object.defineProperty(rebuilt, key, {
        value: input[key],
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
  }
  const keys = Reflect.ownKeys(input)
  if (
    Object.getPrototypeOf(rebuilt) !== proto ||
    !ownExactly(rebuilt, keys) ||
    keys.some(key => !Object.is(dataAt(rebuilt, key)?.value, input[key]))
  ) {
    return new Stop<Segment>(
      [],
      `an instance of ${name} whose own properties its fields do not rebuild`,
    )
  }
  const unowned = effectGuide.inherited(fields, rebuilt)
  if (unowned !== undefined) return new Stop<Segment>([unowned], undefined)
  // Never `made`: its methods can change what no freeze reaches (`#private`), so its checks run at every step.
  return keep(rebuilt, false, state)
}

/**
 * A copy of `value` under the type-side `ast`, or the `Stop` that refuses
 * it; `earlier` the value its place held before a step, read only where
 * MetaKit made it.
 */
export const copyUnder = (
  ast: SchemaAST.AST,
  value: unknown,
  earlier: unknown,
  state: Copying,
): unknown => copyOf(effectGuide, flat([ast]), value, earlier, state)
