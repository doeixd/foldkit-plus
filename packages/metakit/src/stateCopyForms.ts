/**
 * How the Effect side copies a state (`stateCopy.ts`) by its Schema: the
 * candidate type nodes of each place (a union's members, each unwrapped),
 * and the kinds only this side knows, each rebuilt from what was read of it
 * once: an `Option`, a `Schema.Class` instance (through the class its
 * place declares, from copies of its fields), a keyed list (from copies of
 * its rows, or of only the rows a step added, where the list before was one
 * MetaKit made), a `Redacted`, and Effect's `BigDecimal`.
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
import {
  append,
  create,
  descriptorOf,
  every,
  facts,
  filter,
  find,
  freeze,
  includes,
  map,
  marks,
  ownKeys,
  protoOf,
  put,
  same,
  some,
} from './platform.js'
import {
  type Copy,
  copyOf,
  type Copying,
  type Guide,
  isObject,
  keep,
  NOT_MINE,
  ours,
  priorAt,
  settled,
  Stop,
} from './stateCopy.js'
import { declarationsOf, flat, kindCopiers, NONE, type Nodes, structsOf } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'
import { classFields, mapOf, redactedInner } from './wholeCheckForms.js'
import { indexKeys, positionAst } from './wholeCheckPath.js'

const named = (name: PropertyKey): PropertyKey => (typeof name === 'number' ? `${name}` : name)

/** The fields of `structs` and the key each is held at, read off each node once. */
const fieldsOf = (structs: ReadonlyArray<SchemaAST.Objects>) => (key: PropertyKey) => {
  const types: Array<SchemaAST.AST> = []
  let declared = false
  for (let each = 0; each < structs.length; each++) {
    const { propertySignatures, indexSignatures } = structs[each]!
    for (let at = 0; at < propertySignatures.length; at++) {
      const property = propertySignatures[at]!
      if (named(property.name) !== key) continue
      append(types, property.type)
      declared = true
    }
    for (let at = 0; at < indexSignatures.length; at++) {
      const signature = indexSignatures[at]!
      // Asked of a record holding only `key`, so the caller's value is not read again.
      if (indexKeys({ [key]: 0 }, signature.parameter).length > 0) append(types, signature.type)
    }
  }
  return {
    guide: types.length === 0 ? NONE : flat(types),
    segment:
      declared && typeof key !== 'number' ? Segment.Field({ name: key }) : Segment.Key({ key }),
  }
}

const someProto: object = protoOf(Option.some(0))
const noneProto: object = protoOf(Option.none())
const redactedProto: object = protoOf(Redacted.make(0))

/** The type nodes `read` gives of each of `nodes` that gives one. */
const gathered = <N>(
  nodes: ReadonlyArray<N>,
  read: (node: N) => Option.Option<SchemaAST.AST>,
): Nodes => {
  const out: Array<SchemaAST.AST> = []
  for (let at = 0; at < nodes.length; at++) {
    const found = read(nodes[at]!)
    if (Option.isSome(found)) append(out, found.value)
  }
  return flat(out)
}

const effectGuide: Guide<Nodes, Segment> = {
  fields: nodes => {
    const structs = structsOf(nodes)
    return structs.length === 0
      ? key => ({ guide: NONE, segment: Segment.Key({ key }) })
      : fieldsOf(structs)
  },
  inherited: (nodes, copy) => {
    const structs = structsOf(nodes)
    for (let at = 0; at < structs.length; at++) {
      const unowned = find(structs[at]!.propertySignatures, each =>
        inherited(copy, named(each.name)),
      )
      // cast: `named` gives a number name as its text
      if (unowned !== undefined)
        return Segment.Field({ name: named(unowned.name) as string | symbol })
    }
    return undefined
  },
  index: (nodes, at, length) =>
    gathered(filter(nodes, SchemaAST.isArrays), list => positionAst(list, at, length)),
  element: nodes =>
    gathered(declarationsOf(nodes), each => Option.map(setListOf(each), set => set.element)),
  entry: nodes => {
    const declarations = declarationsOf(nodes)
    return [
      gathered(declarations, each => Option.map(mapOf(each), map => map.key)),
      gathered(declarations, each => Option.map(mapOf(each), map => map.value)),
    ]
  },
  kind: (nodes, value, proto, earlier, copy, state) => {
    if (proto === someProto || proto === noneProto)
      return optionCopy(nodes, value, proto, earlier, copy, state)
    if (proto === redactedProto) return redactedCopy(nodes, value, copy, state)
    if (proto !== null && priorAt(proto, decimalId) !== undefined)
      return decimalAt(nodes, value, proto, state)
    const registered = proto === null ? undefined : kindCopiers.get(proto)
    if (registered !== undefined) return registered(nodes, value, earlier, copy, state)
    return classCopy(nodes, value, proto, earlier, copy, state)
  },
  indexSegment: index => Segment.Index({ index }),
  keySegment: key => Segment.Key({ key }),
}

/** The keys of `value`'s own properties, where they are exactly `keys`. */
const ownExactly = (value: object, keys: ReadonlyArray<PropertyKey>): boolean => {
  const own = ownKeys(value)
  return own.length === keys.length && every(own, key => includes(keys, key))
}

const dataAt = (value: object, key: PropertyKey): { readonly value: unknown } | undefined => {
  const descriptor = descriptorOf(value, key)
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
  const inner = gathered(declarationsOf(nodes), optionInner)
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
  const inner = gathered(declarationsOf(nodes), redactedInner)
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
  const proto: unknown = protoOf(exit.value)
  if (!isObject(proto) || some(decimalKeys, key => key in proto))
    return Taught.Untaught({
      why: "a BigDecimal whose Schema's JSON codec makes one on a prototype that answers for its value, scale or normalized form, as Effect's does not",
    })
  return Taught.Proto({ proto })
}

/** A `BigDecimal` at a place of `nodes`: copied on the prototype a declaration of that place teaches, or refused, named. */
const decimalAt = (nodes: Nodes, value: object, proto: object, state: Copying): unknown => {
  const all = map(declarationsOf(nodes), each => taught(each))
  if (some(all, each => Taught.$is('Proto')(each) && each.proto === proto))
    return bigDecimalCopy(value, proto, state)
  const untaught = find(all, Taught.$is('Untaught'))
  if (untaught !== undefined) return new Stop<Segment>([], untaught.why)
  return new Stop<Segment>(
    [],
    some(all, Taught.$is('Proto'))
      ? "a BigDecimal whose prototype is not the one its Schema's JSON codec makes"
      : 'a BigDecimal at a place whose Schema declares none',
  )
}

const decimals = marks() // state: the BigDecimal copies a check made, each frozen with its normalized form; each dies with its value

/** A frozen decimal of `proto` holding `digits` and `scale`, and `normal` as its normalized form (itself where none is given). */
const decimalOf = (proto: object, digits: bigint, scale: number, normal?: object): object => {
  const out: object = create(proto)
  put(out, 'value', digits)
  put(out, 'scale', scale)
  put(out, 'normalized', normal ?? out)
  return freeze(out)
}

/** The normalized form Effect's `normalize` makes of `digits` and `scale` (zero at scale 0, else no trailing zeros); none where they are it already. */
const normalOf = (proto: object, digits: bigint, scale: number): object | undefined => {
  if (digits === 0n) return scale === 0 ? undefined : decimalOf(proto, 0n, 0)
  let kept = digits
  let at = scale
  while (kept % 10n === 0n) {
    kept /= 10n
    at--
  }
  return kept === digits ? undefined : decimalOf(proto, kept, at)
}

/**
 * A `BigDecimal`'s copy, on the prototype its place's declaration taught
 * (`proto`): its value and scale read once, and the normalized form
 * Effect's `normalize` would cache of them (no trailing zeros) put beside
 * them, so Effect never writes into the copy and it is frozen whole. A
 * normalized form the value caches is dropped, so none a caller forged is
 * read. One a check made is given back as it is, once its place's
 * prototype is its own; never `made`, since that would carry it to a
 * place whose declaration teaches another prototype.
 */
const bigDecimalCopy = (value: object, proto: object, state: Copying): unknown => {
  if (decimals.has(value)) {
    state.fresh.add(value)
    return value
  }
  const other = find(ownKeys(value), key => !includes(decimalKeys, key))
  if (other !== undefined) return new Stop<Segment>([Segment.Key({ key: other })], undefined)
  const digits = dataAt(value, 'value')?.value
  const scale = dataAt(value, 'scale')?.value
  if (typeof digits !== 'bigint' || typeof scale !== 'number') {
    return new Stop<Segment>([], 'a BigDecimal whose value and scale cannot be read')
  }
  const out = decimalOf(proto, digits, scale, normalOf(proto, digits, scale))
  decimals.add(out)
  ours.add(out)
  state.fresh.add(out)
  return out
}

/**
 * What a `Schema.Class` declaration teaches its places: its fields, Effect's
 * own build of an instance from them (the declaration's class, run as
 * Effect's decode runs it, never a class read off a value), and the
 * prototype that build gives, once one has run.
 */
interface ClassForm {
  readonly name: string
  readonly fields: Nodes
  readonly build: (input: object) => Exit.Exit<unknown, unknown>
  proto: object | undefined // state: learned from the first build that gives an object; a declaration's class never changes
}

const classForms = facts<SchemaAST.Declaration, ClassForm | false>() // state: each declaration's class form, read once off its node; each dies with its node

/** The class form of a declaration, read off its own annotations (Effect's constructor descriptor); false for any other node. */
const classFormOf = (node: SchemaAST.Declaration): ClassForm | false => {
  const known = classForms.get(node)
  if (known !== undefined) return known
  const own = classFields(node)
  const identifier: unknown = node.annotations?.identifier
  const describe: unknown = node.annotations?.['~constructor']
  const link: unknown =
    Option.isSome(own) && typeof describe === 'function'
      ? priorAt(describe(node.typeParameters), 'link')
      : undefined
  const form: ClassForm | false =
    Option.isSome(own) &&
    link instanceof SchemaAST.Link &&
    link.transformation instanceof SchemaTransformation.Transformation
      ? {
          name: typeof identifier === 'string' ? identifier : 'a class',
          fields: flat([own.value]),
          // cast: the class's own decode, run on an object, asks no service
          build: SchemaParser.decodeUnknownExit(
            Schema.make(
              SchemaAST.decodeTo(SchemaAST.unknown, SchemaAST.unknown, link.transformation),
            ) as Schema.ConstraintDecoder<unknown, never>,
          ),
          proto: undefined,
        }
      : false
  // Taught at once where its class builds from no fields; else by the first instance it rebuilds.
  if (form !== false) form.proto = protoOfBuild(form.build({}))
  classForms.set(node, form)
  return form
}

const protoOfBuild = (exit: Exit.Exit<unknown, unknown>): object | undefined => {
  if (Exit.isFailure(exit) || !isObject(exit.value)) return undefined
  const proto: unknown = protoOf(exit.value)
  return isObject(proto) ? proto : undefined
}

/** Whether `proto`'s chain, below itself, holds `ancestor`. */
const inheritsFrom = (proto: object, ancestor: object): boolean => {
  for (let at: unknown = protoOf(proto); isObject(at); at = protoOf(at))
    if (at === ancestor) return true
  return false
}

/**
 * A `Schema.Class` instance's copy, by its place's declaration: the class
 * and its fields are those the declaration teaches, never a class found by
 * the instance's prototype (which a caller's subclass, its static `ast` or
 * its constructor would answer for). The instance's prototype must be
 * exactly the prototype Effect's own build of that class gives: a
 * subclass's instance is refused, named. Its own properties are read once,
 * copied under the declaration's fields, and built into an instance by
 * Effect's own decode of the class (its checks left to the whole check). An
 * instance whose own properties its rebuild does not hold, the same, is
 * refused: it held state its fields do not give. State the class keeps
 * where no property shows it (`#private`) is what its constructor makes
 * from the fields; its methods can change it later, so the copy is frozen
 * but never trusted, and is checked again at every step.
 */
const classCopy = (
  nodes: Nodes,
  value: object,
  proto: object | null,
  earlier: unknown,
  copy: Copy<Nodes>,
  state: Copying,
): unknown => {
  if (proto === null) return NOT_MINE
  const forms: Array<ClassForm> = []
  const declarations = declarationsOf(nodes)
  for (let at = 0; at < declarations.length; at++) {
    const form = classFormOf(declarations[at]!)
    if (form !== false) append(forms, form)
  }
  let form: ClassForm | undefined
  let untaught: ClassForm | undefined
  for (let at = 0; at < forms.length; at++) {
    const each = forms[at]!
    if (each.proto === proto) form = each
    else if (each.proto === undefined) untaught = each
    else if (inheritsFrom(proto, each.proto)) return subclassOf(proto, each)
  }
  // A declaration whose class cannot be built from no fields is taught by the first instance it rebuilds.
  form ??= untaught
  if (form === undefined) return NOT_MINE
  const fieldOf = effectGuide.fields(form.fields, value)
  const input: Record<PropertyKey, unknown> = {}
  let same = ours.has(value)
  const keys = ownKeys(value)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    const { guide, segment } = fieldOf(key)
    const descriptor = descriptorOf(value, key)
    if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) {
      return new Stop<Segment>([segment ?? Segment.Key({ key })], undefined)
    }
    // Effect builds an instance of its fields alone: a key none declares is state they do not give.
    if (guide.length === 0) return unrebuilt(proto)
    const part = copy(guide, descriptor.value, priorAt(earlier, key))
    if (part instanceof Stop) return part.under(segment)
    put(input, key, part)
    same &&= part === descriptor.value
  }
  if (same && form.proto === proto) return value
  const built = form.build(input)
  const rebuilt: unknown = Exit.isSuccess(built) ? built.value : undefined
  if (!isObject(rebuilt))
    return new Stop<Segment>([], `an instance of ${form.name} its class does not rebuild`)
  form.proto ??= protoOf(rebuilt)
  if (form.proto !== proto) {
    return isObject(form.proto) && inheritsFrom(proto, form.proto)
      ? subclassOf(proto, form)
      : NOT_MINE
  }
  if (protoOf(rebuilt) !== proto || !ownExactly(rebuilt, keys) || !sameAt(rebuilt, input, keys))
    return unrebuilt(proto)
  const unowned = effectGuide.inherited(form.fields, rebuilt)
  if (unowned !== undefined) return new Stop<Segment>([unowned], undefined)
  // Never `made`: its methods can change what no freeze reaches (`#private`), so its checks run at every step.
  return keep(rebuilt, false, state)
}

/** Whether `rebuilt` holds at each of `keys` the very value `input` does. */
const sameAt = (
  rebuilt: object,
  input: Record<PropertyKey, unknown>,
  keys: ReadonlyArray<PropertyKey>,
): boolean => {
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    if (!same(dataAt(rebuilt, key)?.value, input[key])) return false
  }
  return true
}

const unrebuilt = (proto: object): Stop<Segment> =>
  new Stop<Segment>(
    [],
    `an instance of ${className(proto)} whose own properties its fields do not rebuild`,
  )

const subclassOf = (proto: object, form: ClassForm): Stop<Segment> =>
  new Stop<Segment>(
    [],
    `an instance of ${className(proto)}, a subclass of ${form.name}, which its place does not declare`,
  )

/** A class's name read off its prototype's own data, so no getter runs. */
const className = (proto: object): string => {
  const ctor = priorAt(proto, 'constructor')
  const name = typeof ctor === 'function' ? priorAt(ctor, 'name') : undefined
  return typeof name === 'string' && name !== '' ? name : 'a class'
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
