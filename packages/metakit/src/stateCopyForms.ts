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
  Exit,
  Option,
  Redacted,
  Schema,
  SchemaAST,
  SchemaParser,
  SchemaTransformation,
} from 'effect'
import { optionInner } from './absenceShape.js'
import { signaturesOf } from './indexSignatures.js'
import { inherited } from './loweredRules.js'
import { setListOf } from './pathSchema.js'
import {
  add,
  create,
  descriptorOf,
  errorProto,
  every,
  facts,
  hasOwn,
  filter,
  find,
  includes,
  ownKeys,
  protoOf,
  put,
  same,
  type Scratch,
  scratch,
  type Table,
  table,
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
  rebuiltBy,
  settled,
  isStop,
  Stop,
} from './stateCopy.js'
import { dateTimeAt, dateTimeId, decimalAt, decimalId } from './stateCopyDecimal.js'
import { declarationsOf, flat, kindCopiers, NONE, type Nodes, structsOf } from './stateCopyNodes.js'
import { Segment } from './storedPath.js'
import { classFields, mapOf, redactedInner } from './wholeCheckForms.js'
import { positionAst } from './wholeCheckPath.js'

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

const fieldReaders = facts<SchemaAST.Objects, (key: PropertyKey) => Field>() // state: a struct's reading of its fields, made once; each dies with its node

/** `fieldsOf` a single struct, each declared field's answer kept: the walk asks it of every row. */
const fieldsOfOne = (struct: SchemaAST.Objects): ((key: PropertyKey) => Field) => {
  const known = fieldReaders.get(struct)
  if (known !== undefined) return known
  const answers: Table<PropertyKey, Field> = table()
  const read = fieldsOf([struct])
  const reader = (key: PropertyKey): Field => {
    const found = answers.get(key)
    if (found !== undefined) return found
    const field = read(key)
    // Only a declared field: a record's keys under an index signature are the caller's, and many.
    if (field.declared) answers.set(key, field)
    return field
  }
  fieldReaders.set(struct, reader)
  return reader
}

/** The prototypes of Effect's `Some` and `None`, by which a copy knows an `Option` without asking it. */
export const someProto: object = protoOf(Option.some(0))
export const noneProto: object = protoOf(Option.none())
const redactedProto: object = protoOf(Redacted.make(0))

/** The type nodes `read` gives of each of `nodes` that gives one. */
const gathered = <N>(
  nodes: ArrayLike<N>,
  read: (node: N) => Option.Option<SchemaAST.AST>,
): Nodes => {
  let out: Scratch<SchemaAST.AST> | undefined
  for (let at = 0; at < nodes.length; at++) {
    const found = read(nodes[at]!)
    if (Option.isSome(found)) add((out ??= scratch()), found.value)
  }
  return out === undefined ? NONE : flat(out)
}

const effectGuide: Guide<Nodes, Segment> = {
  fields: nodes => {
    const structs = structsOf(nodes)
    return structs.length === 0
      ? key => ({ guide: NONE, segment: Segment.Key({ key }) })
      : structs.length === 1
        ? fieldsOfOne(structs[0]!)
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
    if (proto !== null && priorAt(proto, dateTimeId) !== undefined)
      return dateTimeAt(nodes, value, proto, state)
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
  return descriptor !== undefined && hasOwn(descriptor, 'value')
    ? { value: descriptor.value }
    : undefined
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
    if (!ownExactly(value, [])) return new Stop<Segment>([], undefined)
    // A `None` of the copy's own, frozen and `made`, as the lowered copy keeps one: Effect's
    // shared `Option.none()` can be given an own key by anyone, so a state holding it would never
    // be `made` and every step would check it again whole.
    return ours.has(value) ? value : keep(noneOf(), true, state)
  }
  const held = ownExactly(value, ['value']) ? dataAt(value, 'value') : undefined
  // An `Option` is named through the value it holds.
  if (held === undefined) return new Stop<Segment>([], undefined)
  const inner = gathered(declarationsOf(nodes), optionInner)
  const part = copy(inner, held.value, priorAt(earlier, 'value'))
  if (isStop(part)) return part
  return ours.has(value) && part === held.value ? value : keep(someOf(part), settled(part), state)
}

/** A `None` of Effect's prototype, of the copy's own. */
export const noneOf = (): object => create(noneProto)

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
  if (isStop(part)) return part
  // Never `made`: `Redacted.unsafeWipe` changes one.
  const out =
    ours.has(value) && part === hidden
      ? value
      : Redacted.make(part, typeof label?.value === 'string' ? { label: label.value } : undefined)
  ours.add(out)
  state.fresh.add(out)
  return out
}

/**
 * What a `Schema.Class` declaration teaches its places: its fields, Effect's
 * own build of an instance from them (the declaration's class, run as
 * Effect's decode runs it, never a class read off a value; undefined where it
 * builds none), and the
 * prototype that build gives, once one has run.
 */
interface ClassForm {
  readonly name: string
  readonly fields: Nodes
  readonly build: (input: object) => unknown
  proto: object | undefined // state: learned from the first build that gives an object; a declaration's class never changes
}

const classForms = facts<SchemaAST.Declaration, ClassForm | false>() // state: each declaration's class form, read once off its node; each dies with its node

/** What decoding by `schema` gives of an input; undefined where it refuses it. */
const builtBy = (schema: Schema.ConstraintDecoder<unknown, never>) => {
  const decode = SchemaParser.decodeUnknownExit(schema)
  return (input: object): unknown => {
    const exit = decode(input)
    return Exit.isSuccess(exit) ? exit.value : undefined
  }
}

/** The class form of a declaration, read off its own annotations (Effect's constructor descriptor); false for any other node. */
const classFormOf = (node: SchemaAST.Declaration): ClassForm | false => {
  const known = classForms.get(node)
  if (known !== undefined) return known
  const own = classFields(node)
  // Own keys only: a key `Object.prototype` holds is no annotation of this node.
  const identifier = priorAt(node.annotations, 'identifier')
  const describe = priorAt(node.annotations, '~constructor')
  const link: unknown =
    Option.isSome(own) && typeof describe === 'function'
      ? priorAt(describe(node.typeParameters), 'link')
      : undefined
  const form: ClassForm | false =
    Option.isSome(own) &&
    link instanceof SchemaAST.Link && // at definition: once per declaration, of Effect's own AST
    link.transformation instanceof SchemaTransformation.Transformation // at definition
      ? {
          name: typeof identifier === 'string' ? identifier : 'a class',
          fields: flat([own.value]),
          // cast: the class's own decode, run on an object, asks no service
          build: builtBy(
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

const protoOfBuild = (built: unknown): object | undefined => {
  if (!isObject(built)) return undefined
  const proto: unknown = protoOf(built)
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
  const forms = scratch<ClassForm>()
  const declarations = declarationsOf(nodes)
  for (let at = 0; at < declarations.length; at++) {
    const form = classFormOf(declarations[at]!)
    if (form !== false) add(forms, form)
  }
  let form: ClassForm | undefined
  let untaught: ClassForm | undefined
  let ancestor: ClassForm | undefined
  for (let at = 0; at < forms.length; at++) {
    const each = forms[at]!
    if (each.proto === proto) form = each
    else if (each.proto === undefined) untaught = each
    else if (inheritsFrom(proto, each.proto)) ancestor = each
  }
  // The exact class wins: an instance is refused as a subclass only where no form at its place is
  // its own class. One whose class cannot be built from no fields is taught by the
  // first instance it rebuilds.
  form ??= untaught
  if (form === undefined) return ancestor === undefined ? NOT_MINE : subclassOf(proto, ancestor)
  const fieldOf = effectGuide.fields(form.fields, value)
  const input: Record<PropertyKey, unknown> = {}
  let unchanged = ours.has(value)
  const declares = (key: PropertyKey): boolean => fieldOf(key).guide.length > 0
  const keys = builtKeys(value, proto, declares)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    const { guide, segment } = fieldOf(key)
    const descriptor = descriptorOf(value, key)
    if (
      descriptor === undefined ||
      !hasOwn(descriptor, 'value') ||
      (descriptor.enumerable !== true && !constructs(proto, key, declares))
    ) {
      return new Stop<Segment>([segment ?? Segment.Key({ key })], undefined)
    }
    // Effect builds an instance of its fields alone: a key none declares is state they do not give.
    if (guide.length === 0) return unrebuilt(proto)
    const part = copy(guide, descriptor.value, priorAt(earlier, key))
    if (isStop(part)) return part.under(segment)
    put(input, key, part)
    unchanged &&= part === descriptor.value
  }
  if (unchanged && form.proto === proto) return value
  const rebuilt = form.build(input)
  if (!isObject(rebuilt))
    return new Stop<Segment>([], `an instance of ${form.name} its class does not rebuild`)
  form.proto ??= protoOf(rebuilt)
  if (form.proto !== proto) {
    if (isObject(form.proto) && inheritsFrom(proto, form.proto)) return subclassOf(proto, form)
    return ancestor === undefined ? NOT_MINE : subclassOf(proto, ancestor)
  }
  if (
    protoOf(rebuilt) !== proto ||
    !sameKeys(builtKeys(rebuilt, proto, declares), keys) ||
    !constructedAlike(value, rebuilt, proto, declares) ||
    !sameAt(rebuilt, input, keys)
  )
    return unrebuilt(proto)
  const unowned = effectGuide.inherited(form.fields, rebuilt)
  if (unowned !== undefined) return new Stop<Segment>([unowned], undefined)
  // Never `made`: its methods can change what no freeze reaches (`#private`), so its checks run at every step.
  rebuiltBy(rebuilt, keys, form.build)
  return keep(rebuilt, false, state)
}

/**
 * The own keys of an instance of the class at `proto` that its fields give:
 * for an `Error` class, its enumerable ones and those its fields declare
 * (`declares`). The rest (the `stack`, and the `message` and `cause` `Error`
 * sets where no field declares them, the arguments Effect's `Data.Error`
 * keeps) are what its own construction sets: Effect's decode builds the
 * instance from its fields alone, so they are no state its Schema describes,
 * and the copy reads none of the caller's (`constructedAlike` holds that they
 * are the same keys).
 */
const builtKeys = (
  value: object,
  proto: object,
  declares: (key: PropertyKey) => boolean,
): ReadonlyArray<PropertyKey> => {
  const keys = ownKeys(value)
  if (!inheritsFrom(proto, errorProto)) return keys
  return filter(keys, key => descriptorOf(value, key)?.enumerable === true || declares(key))
}

/** Whether `key` of an instance of the class at `proto` is a field it declares that its `Error` construction sets, not enumerable (a `message`, a `cause`). */
const constructs = (
  proto: object,
  key: PropertyKey,
  declares: (key: PropertyKey) => boolean,
): boolean => inheritsFrom(proto, errorProto) && declares(key)

/**
 * Whether every own key of `value` that `builtKeys` leaves out is one
 * `rebuilt`'s own construction set too, not enumerable: no other state rides
 * on an `Error` class's instance unread.
 */
const constructedAlike = (
  value: object,
  rebuilt: object,
  proto: object,
  declares: (key: PropertyKey) => boolean,
): boolean =>
  every(
    ownKeys(value),
    key =>
      descriptorOf(value, key)?.enumerable === true ||
      constructs(proto, key, declares) ||
      (inheritsFrom(proto, errorProto) && descriptorOf(rebuilt, key)?.enumerable === false),
  )

/** Whether `a` and `b` hold the same keys, each once. */
const sameKeys = (a: ReadonlyArray<PropertyKey>, b: ReadonlyArray<PropertyKey>): boolean =>
  a.length === b.length && every(a, key => includes(b, key))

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
