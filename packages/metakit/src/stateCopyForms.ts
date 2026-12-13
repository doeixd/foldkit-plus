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
  Data,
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
import { create, facts, put } from './platform.js'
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
    if (proto !== null && priorAt(proto, decimalId) !== undefined)
      return decimalAt(nodes, value, proto, state)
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
  return ours.has(value) && part === held.value ? value : keep(someOf(part), settled(part), state)
}

/**
 * `Option.some(value)` as Effect builds one, its `value` defined rather than
 * assigned, so no setter a caller adds to `Object.prototype` runs.
 */
export const someOf = <A>(value: A): Option.Option<A> => {
  // cast: an object of Effect's `Some` prototype holding `value`, which is what `Option.some` makes
  const out = create(someProto) as Option.Option<A>
  put(out, 'value', value)
  return out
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

const decimalId = '~effect/BigDecimal'

/** The own keys a `BigDecimal` holds: its value and scale, and the normalized form Effect caches in it. */
const decimalKeys: ReadonlyArray<PropertyKey> = ['value', 'scale', 'normalized']

/** What a declaration teaches of a `BigDecimal` at its places: nothing (it declares none), the prototype to rebuild one on, or why it teaches none. */
type Taught = Data.TaggedEnum<{
  NotDecimal: {}
  Proto: { readonly proto: object }
  Untaught: { readonly why: string }
}>

const Taught = /* @__PURE__ */ Data.taggedEnum<Taught>()

const taughtBy = facts<SchemaAST.Declaration, Taught>() // state: what each declaration teaches, learned the first time a BigDecimal meets it; each dies with its node

/**
 * The prototype a `BigDecimal` at a place of `node` is rebuilt on, learned
 * from `node` alone and used only at its places: a declaration claiming
 * Effect's BigDecimal representation carries its JSON codec, whose decode
 * of `"0"` gives a `BigDecimal` its module made, so no step page bundles
 * that module. MetaKit cannot ask Effect's `BigDecimal.make` without
 * bundling it, so it refuses a prototype that holds what Effect's does not:
 * a property named `value`, `scale` or `normalized` anywhere on its chain
 * (a copy holds its own value and scale, and none of the three may be
 * answered for by what it inherits). Past that, a declaration that claims
 * the representation can teach its own prototype, but only to its own
 * places, whose check is its own code anyway.
 */
const taught = (node: SchemaAST.Declaration): Taught => {
  const known = taughtBy.get(node)
  if (known !== undefined) return known
  const learned = learn(node)
  taughtBy.set(node, learned)
  return learned
}

const learn = (node: SchemaAST.Declaration): Taught => {
  const { representation, toCodecJson } = node.annotations ?? {}
  if (!Predicate.isObject(representation) || representation['id'] !== 'effect/schema/BigDecimal')
    return Taught.NotDecimal()
  const link: unknown = typeof toCodecJson === 'function' ? toCodecJson([]) : undefined
  if (
    !(link instanceof SchemaAST.Link) ||
    !(link.transformation instanceof SchemaTransformation.Transformation)
  )
    return Taught.Untaught({
      why: 'a BigDecimal whose Schema gives no JSON codec to learn its prototype from',
    })
  const codec = SchemaAST.decodeTo(link.to, SchemaAST.unknown, link.transformation)
  // cast: a JSON codec's decode, run on a string, asks no service
  const exit = SchemaParser.decodeUnknownExit(
    Schema.make(codec) as Schema.ConstraintDecoder<unknown, never>,
  )('0')
  if (Exit.isFailure(exit) || !isObject(exit.value))
    return Taught.Untaught({
      why: 'a BigDecimal whose Schema\'s JSON codec does not decode "0" into one, so no prototype is known to rebuild it on',
    })
  const proto: unknown = Object.getPrototypeOf(exit.value)
  if (!isObject(proto) || decimalKeys.some(key => key in proto))
    return Taught.Untaught({
      why: "a BigDecimal whose Schema's JSON codec makes one on a prototype that answers for its value, scale or normalized form, as Effect's does not",
    })
  return Taught.Proto({ proto })
}

/** A `BigDecimal` at a place of `nodes`: copied on the prototype a declaration of that place teaches, or refused, named. */
const decimalAt = (nodes: Nodes, value: object, proto: object, state: Copying): unknown => {
  const all = declarationsOf(nodes).map(taught)
  if (all.some(each => Taught.$is('Proto')(each) && each.proto === proto))
    return bigDecimalCopy(value, proto, state)
  const untaught = all.find(Taught.$is('Untaught'))
  if (untaught !== undefined) return new Stop<Segment>([], untaught.why)
  return new Stop<Segment>(
    [],
    all.some(Taught.$is('Proto'))
      ? "a BigDecimal whose prototype is not the one its Schema's JSON codec makes"
      : 'a BigDecimal at a place whose Schema declares none',
  )
}

/** A `BigDecimal`'s value and scale, where each is an own data property of the type Effect gives it. */
const decimalParts = (
  value: object,
): { readonly digits: bigint; readonly scale: number } | undefined => {
  const digits = dataAt(value, 'value')?.value
  const scale = dataAt(value, 'scale')?.value
  return typeof digits === 'bigint' && typeof scale === 'number' ? { digits, scale } : undefined
}

/**
 * Whether the normalized form `value` caches (none, or Effect's
 * `normalize` of it) is the one Effect would make of its value and scale
 * now: a plain decimal of the same prototype without trailing zeros,
 * caching itself where it caches anything.
 */
const cachesRightly = (value: object, digits: bigint, scale: number, proto: object): boolean => {
  const cached = dataAt(value, 'normalized')
  if (Object.hasOwn(value, 'normalized') && cached === undefined) return false
  if (cached === undefined) return true
  const form = cached.value
  if (!isObject(form) || Object.getPrototypeOf(form) !== proto) return false
  const parts = decimalParts(form)
  const text = `${digits}`
  let end = text.length
  while (end > 1 && text[end - 1] === '0') end--
  const zero = digits === 0n
  return (
    parts !== undefined &&
    Reflect.ownKeys(form).every(key => decimalKeys.includes(key)) &&
    (!Object.hasOwn(form, 'normalized') || dataAt(form, 'normalized')?.value === form) &&
    parts.digits === (zero ? 0n : BigInt(text.slice(0, end))) &&
    parts.scale === (zero ? 0 : scale - (text.length - end))
  )
}

/**
 * A `BigDecimal`'s copy: its value and scale read once into a new object of
 * Effect's own prototype (`proto`, one its place's declaration taught). A
 * normalized form it caches is dropped, so none a caller forged is read.
 * Not frozen: Effect caches its normalized form in it. Never trusted: a
 * caller can write into it, so one a copy made is read again at every
 * check and given back as it is only where it reads as Effect would hold it.
 */
const bigDecimalCopy = (value: object, proto: object, state: Copying): unknown => {
  const other = Reflect.ownKeys(value).find(key => !decimalKeys.includes(key))
  if (other !== undefined) return new Stop<Segment>([Segment.Key({ key: other })], undefined)
  const parts = decimalParts(value)
  if (parts === undefined) {
    return new Stop<Segment>([], 'a BigDecimal whose value and scale cannot be read')
  }
  if (ours.has(value) && cachesRightly(value, parts.digits, parts.scale, proto)) {
    state.fresh.add(value)
    return value
  }
  const out: object = create(proto)
  put(out, 'value', parts.digits)
  put(out, 'scale', parts.scale)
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
    put(input, key, part)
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
    rebuilt = create(proto) as object
    for (const key of Reflect.ownKeys(input)) put(rebuilt, key, input[key])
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
