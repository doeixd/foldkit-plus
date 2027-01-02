/**
 * What a Schema says of a place, as `docs/semantics.md` ("No value" and
 * "Reading what was written") states it: which of the four ways to hold no
 * value the place has, how a held value reads, and what a write stores there.
 *
 * Part of the specification step (`./step.ts`). It is written from that page
 * alone and imports nothing of MetaKit: Effect's Schema answers every question
 * about a Schema.
 */
import { classFields, ClassMismatch, rebuildClass } from './classes.js'
import {
  snapshotPrototype,
  isAtomic,
  isDecimal,
  isOption,
  isTime,
  NotSpecified,
  optionTag,
} from './values.js'
import { BigDecimal, DateTime, Cause, Exit, Option, Result, Schema, SchemaAST } from 'effect'
import { orderedMembers, withAttachments } from './setOrder.js'

type Schemas = ReadonlyArray<SchemaAST.AST>
/** Union members are alternatives. Declarations of one key in one member apply together. */
type Choice = SchemaAST.AST | Schemas
export type Place = ReadonlyArray<Choice>
const together = (choice: Choice): Schemas => (SchemaAST.isAST(choice) ? [choice] : choice)

/** Whether Effect's parser takes `value` as one of `ast`'s, on the type side. */
export const admits = (ast: SchemaAST.AST, value: unknown): boolean =>
  Schema.is(Schema.make<Schema.Codec<unknown>>(SchemaAST.toType(ast)))(value)

/** The boolean adapter cannot tell a filter that threw from another defect. */
export const parse = (ast: SchemaAST.AST, value: unknown, disableChecks = false) =>
  Schema.decodeUnknownExit(Schema.make<Schema.Codec<unknown>>(SchemaAST.toType(ast)), {
    errors: 'all',
    disableChecks,
  })(value)

// Unknown and Any constrain no storage form in an intersection. Keep the declarations
// themselves for optionality and validation, and keep open alternatives in a union.
const formsOf = (choice: Choice): Schemas => {
  const all = together(choice)
  if (all.length < 2) return all
  const specific = all.filter(ast => !SchemaAST.isUnknown(ast) && !SchemaAST.isAny(ast))
  return specific.length ? specific : all
}

/** Every member of the unions `place` is made of, on the type side. */
const membersOf = (place: Place): Schemas =>
  place.flatMap(formsOf).flatMap(ast => {
    const type = SchemaAST.toType(ast)
    return SchemaAST.isUnion(type) ? membersOf(type.types) : [type]
  })

const parameterOf = (
  ast: SchemaAST.AST,
  id: 'effect/schema/Option' | 'effect/schema/ReadonlySet',
): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const { representation } = { ...ast.annotations }
  const matches =
    typeof representation === 'object' &&
    representation !== null &&
    Reflect.get(representation, 'id') === id
  return matches ? Option.fromUndefinedOr(ast.typeParameters[0]) : Option.none()
}

const setElements = (members: Schemas): Schemas =>
  members.flatMap(ast => Option.toArray(parameterOf(ast, 'effect/schema/ReadonlySet')))

const insideOption = (ast: SchemaAST.AST) => parameterOf(ast, 'effect/schema/Option')

const insidesOf = (place: Place): Schemas =>
  membersOf(place).flatMap(ast => Option.toArray(insideOption(ast)))

const besideOptions = (place: Place): Schemas =>
  membersOf(place).filter(ast => Option.isNone(insideOption(ast)))

/** Whether a member of `place` says nothing of what it holds, so an `Option` there is read as a read with no Schema reads it. */
const isOpen = (place: Place): boolean =>
  membersOf(place).some(
    ast => SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast) || SchemaAST.isObjectKeyword(ast),
  )

/** The structs and records a value at `place` may be. */
export const structsOf = (place: Place): ReadonlyArray<SchemaAST.Objects> =>
  membersOf(place).flatMap(ast =>
    SchemaAST.isObjects(ast) ? [ast] : Option.toArray(classFields(ast)),
  )

const fieldOf = (struct: SchemaAST.Objects, name: PropertyKey): Option.Option<SchemaAST.AST> =>
  Option.fromUndefinedOr(struct.propertySignatures.find(each => each.name === name)?.type)

export const literalOf = (struct: SchemaAST.Objects, name: string): Option.Option<unknown> =>
  Option.flatMap(fieldOf(struct, name), type =>
    SchemaAST.isLiteral(type) ? Option.some(type.literal) : Option.none(),
  )

/** The field that tells `structs` apart: one each declares as a literal of its own, `_tag` where several would do. */
export const tagOf = (structs: ReadonlyArray<SchemaAST.Objects>): Option.Option<string> => {
  const names = (structs[0]?.propertySignatures ?? [])
    .map(each => String(each.name))
    .filter(name => {
      const literals = structs.flatMap(each => Option.toArray(literalOf(each, name)))
      return literals.length === structs.length && new Set(literals).size === structs.length
    })
  return Option.fromUndefinedOr(names.find(name => name === '_tag') ?? names[0])
}

/** Only an untagged union can supply a key from outside the member that admits the record. */
const sharedFields = (members: Schemas): Schemas => {
  const structs = members.filter(SchemaAST.isObjects)
  return structs.length > 1 && Option.isNone(tagOf(structs)) ? structs : []
}

// A numeric index matches a property name through Effect's record parser, not a number parser.
const selectKey = (parameter: SchemaAST.AST, name: PropertyKey) => {
  const keys = new SchemaAST.Objects(
    [],
    [new SchemaAST.IndexSignature(parameter, SchemaAST.unknown)],
  )
  const selected = parse(keys, { [name]: true })
  if (Exit.isSuccess(selected))
    return Result.succeed(isRecord(selected.value) && Object.hasOwn(selected.value, name))
  const defect = Cause.findDefect(selected.cause)
  return Result.isSuccess(defect) ? Result.fail(defect.success) : Result.succeed(false)
}

const selectedAt = (
  struct: SchemaAST.Objects,
  name: PropertyKey,
): Result.Result<Place, unknown> => {
  const declarations = Option.toArray(fieldOf(struct, name))
  for (const signature of struct.indexSignatures) {
    const selected = selectKey(signature.parameter, name)
    if (Result.isFailure(selected)) return Result.fail(selected.failure)
    if (selected.success) declarations.push(signature.type)
  }
  return Result.succeed(declarations.length > 1 ? [declarations] : declarations)
}

export const placeUnder = (place: Place, name: PropertyKey): Place =>
  [...structsOf(place), ...structsOf(insidesOf(place))].flatMap<Choice>(struct =>
    Result.getOrThrowWith(selectedAt(struct, name), fault => fault),
  )

/** One step into a stored value: a declared field, a position, or a record's key. */
export type Segment<Key = string | symbol> =
  | { readonly _tag: 'Field'; readonly name: string | symbol }
  | { readonly _tag: 'Index'; readonly index: number }
  | { readonly _tag: 'Key'; readonly key: Key }

export const segmentIn = (container: SchemaAST.AST, key: PropertyKey): Segment => {
  if (SchemaAST.isArrays(container)) return { _tag: 'Index', index: Number(key) }
  const name = typeof key === 'number' ? String(key) : key
  return SchemaAST.isObjects(container) && Option.isSome(fieldOf(container, key))
    ? { _tag: 'Field', name }
    : { _tag: 'Key', key: name }
}

// --- Reading ---

export type Read = Result.Result<
  unknown,
  'undeclared Option' | 'colliding keys' | 'no such value' | 'unsupported'
>

/** A tuple's trailing fields follow the repeated element and count back from the end. */
const elementAt = ({ elements, rest }: SchemaAST.Arrays, index: number, length: number) => {
  const tail = length - (rest.length - 1)
  return elements[index] ?? rest[index < tail ? 0 : index - tail + 1]
}

/**
 * Open a path position without reading its siblings. A path with no Schema
 * opens an `Option` inside an `Option` too.
 */
const opened = (place: Option.Option<Place>, held: unknown): Read => {
  if (held === undefined || held === null) return Result.succeed(null)
  if (isOption(held)) {
    if (Option.exists(place, each => insidesOf(each).length === 0))
      return Result.fail('undeclared Option')
    if (Option.isNone(held)) return Result.succeed(null)
    if (Option.isNone(place)) return opened(place, held.value)
    const inside = insidesOf(place.value)
    return isOption(held.value) && insidesOf(inside).length === 0 && !isOpen(inside)
      ? Result.fail('undeclared Option')
      : Result.succeed(held.value ?? null)
  }
  return Result.succeed(held)
}

export const formedText = (text: string): string => text.replace(/\p{Surrogate}/gu, '\uFFFD')

export const fields = (value: object) =>
  Reflect.ownKeys(value).filter(name => Object.prototype.propertyIsEnumerable.call(value, name))

const formedKey = (key: PropertyKey) => (typeof key === 'string' ? formedText(key) : key)

/** `value` with its text well formed. */
const normalize = (value: unknown): Read => {
  const list = markedList(value)
  if (list) return list
  if (typeof value === 'string') return Result.succeed(formedText(value))
  if (isOption(value)) {
    if (Option.isNone(value)) return Result.succeed(value)
    const held = value.value
    return Result.map(normalize(held), part => (Object.is(part, held) ? value : Option.some(part)))
  }
  if (Array.isArray(value))
    return Result.map(Result.all(value.map(normalize)), parts => unlessSame(value, parts))
  if (!isRecord(value)) return Result.succeed(value)
  return Result.map(
    readFields(fields(value), key => normalize(value[key])),
    built => unlessSame(value, built),
  )
}

// Build entries explicitly because Result.all treats a record with Symbol.iterator as an iterable.
const readFields = (
  names: ReadonlyArray<PropertyKey>,
  at: (key: PropertyKey) => Read | undefined,
): Result.Result<object, Result.Result.Failure<Read>> => {
  const entries: Array<[PropertyKey, unknown]> = []
  const seen = new Set<PropertyKey>()
  for (const key of names) {
    const part = at(key)
    if (part === undefined) continue
    if (Result.isFailure(part)) return Result.fail(part.failure)
    const name = formedKey(key)
    if (seen.has(name)) return Result.fail('colliding keys')
    seen.add(name)
    entries.push([name, part.success])
  }
  return Result.succeed(Object.fromEntries(entries))
}

const HELD_LIST = Symbol.for('@doeixd/metakit/HeldList')
const KEYED_TABLE = Symbol.for('@doeixd/metakit/KeyedTable')

// A page table has no HeldList mark. A HeldList must be whole (§4).
// Descriptors can disprove origin but only the maker can confirm it.
const markedList = (value: unknown): Read | undefined => {
  if (!isObject(value)) return undefined
  try {
    const table = observe(() => Object.getOwnPropertyDescriptor(value, KEYED_TABLE))
    const list = observe(() => Object.getOwnPropertyDescriptor(value, HELD_LIST))
    if (!table && !list) return undefined
    if (table?.value !== true) return Result.fail('no such value')
    const proto = observe(() => Object.getPrototypeOf(value))
    if (observe(() => Array.isArray(value) || proto === null || proto === Object.prototype))
      return Result.fail('no such value')
    if (list) {
      if (list.value !== true) return Result.fail('no such value')
      const whole = observe(() => Object.getOwnPropertyDescriptor(value, 'whole'))
      if (whole?.value !== true) return Result.fail('no such value')
    }
    return Result.succeed(value)
  } catch (cause) {
    if (!(cause instanceof CopyProblem)) throw cause
    return Result.fail('no such value')
  }
}

/**
 * What a read that carries no Schema gives of the value it ends on: every
 * `Option` in it opened, every undefined a null, and a value of no kind the
 * language has refused.
 */
export const converted = (value: unknown): Read => {
  const list = markedList(value)
  if (list) return list
  if (value === undefined || value === null) return Result.succeed(null)
  if (typeof value === 'string') return Result.succeed(formedText(value))
  if (typeof value === 'number') return Result.succeed(value === 0 ? 0 : value)
  if (typeof value === 'boolean' || isAtomic(value)) return Result.succeed(value)
  if (isOption(value))
    return Option.match(value, { onNone: () => Result.succeed(null), onSome: converted })
  if (value instanceof Set)
    return Result.flatMap(Result.all([...value].map(converted)), orderedMembers)
  if (Array.isArray(value)) return Result.all(value.map(converted))
  if (!isRecord(value)) return Result.fail('no such value')
  if (Object.getPrototypeOf(value) !== Object.prototype) return Result.fail('no such value')
  return Result.flatMap(normalize(value), named =>
    Result.all(
      Object.fromEntries(Object.entries(named ?? {}).map(([key, each]) => [key, converted(each)])),
    ),
  )
}

/**
 * What a place whose Schema says nothing of it gives: the value as it is held, its text and its
 * numbers in the form a term reads. An `Option` in it stays one, and so do a set, a keyed list, an
 * undefined and an instance of any class.
 */
const asHeld = (value: unknown): Read => {
  const list = markedList(value)
  if (list) return list
  if (value === undefined || value === null) return Result.succeed(value)
  if (isOption(value))
    return Option.match(value, {
      onNone: () => Result.succeed(value),
      onSome: each => Result.map(asHeld(each), Option.some),
    })
  if (Array.isArray(value)) return Result.all(value.map(asHeld))
  if (value instanceof Set)
    return Result.map(Result.all([...value].map(asHeld)), parts => new Set(parts))
  if (typeof value === 'bigint') return Result.succeed(value)
  if (typeof value !== 'object') return converted(value)
  if (!isRecord(value)) return Result.succeed(value)
  const proto = Object.getPrototypeOf(value)
  if (proto !== null && proto !== Object.prototype) return Result.succeed(value)
  return Result.map(
    readFields(fields(value), key =>
      typeof key === 'symbol' ? Result.succeed(value[key]) : asHeld(value[key]),
    ),
    record => {
      if (proto === null) Object.setPrototypeOf(record, null)
      return withAttachments(record)
    },
  )
}

/**
 * What a read of `place` gives of the whole value it ends on, at every depth: an `Option` its
 * value or null, a record its declared fields, null where one holds nothing, and a part no
 * Schema describes as it is held.
 */
export const readWhole = (place: Place, held: unknown): Read =>
  Result.flatMap(opened(Option.some(place), held), value => {
    // After opening a Some, its payload might fit a different, unwrapped member too.
    const declared = besideOptions(isOption(held) ? insidesOf(place) : place)
    return Result.map(wholeOf(declared, value), read => {
      if (isObject(read) && isObject(value))
        readFrom.set(read, { stored: visibleStorage(value, read) })
      return read
    })
  })

/** A plain record beside an Option can look exactly like the Option on a page. */
const ambiguous = (place: Place, held: unknown): boolean =>
  isObject(held) &&
  insidesOf(place).length > 0 &&
  besideOptions(place).some(ast => looksHeld([ast]))

/** A nested part the Schema leaves open retains its storage form even where a direct read would open it. */
const readPart = (place: Place, held: unknown): Read => {
  if (ambiguous(place, held)) return Result.fail('no such value')
  if (
    isOpen(place) &&
    insidesOf(place).length === 0 &&
    (held === undefined || held instanceof Set || isOption(held))
  )
    return asHeld(held)
  return readWhole(place, held)
}

/** Whether a plain value of `place` may be a record tagged as an `Option` is. */
const looksHeld = (place: Place): boolean =>
  isOpen(place) ||
  structsOf(place).some(struct =>
    Option.exists(fieldOf(struct, '_tag'), tag => admits(tag, 'Some') || admits(tag, 'None')),
  )

/** Whether plain data holds an `Option` at any depth. */
const holdsOption = (value: unknown): boolean =>
  isOption(value) ||
  (isRecord(value) ? Object.values(value) : isList(value) ? value : []).some(holdsOption)

export const isList = (value: unknown): value is ReadonlyArray<unknown> => Array.isArray(value)

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/** A term may carry stored data, omitted fields or the position a list edit replaced. */
type Origin =
  | { readonly stored: object }
  | { readonly omitted: ReadonlySet<unknown> }
  | { readonly edited: number }
const readFrom = new WeakMap<object, Origin>()

export const editedList = (value: ReadonlyArray<unknown>, edited: number): void => {
  readFrom.set(value, { edited })
}

export const constructed = (value: unknown, fields: unknown): unknown => {
  if (!isRecord(value) || !isList(fields)) return value
  const omitted = fields.filter(isList).flat()
  if (omitted.length > 0) readFrom.set(value, { omitted: new Set(omitted) })
  return value
}

/** A wider destination must not recover a key the source never read. */
const visibleStorage = (stored: object, read: object): object => {
  const part = (original: unknown, logical: unknown): unknown => {
    if (!isObject(logical)) return original
    const origin = readFrom.get(logical)
    if (origin === undefined || !('stored' in origin)) return original
    if (!isOption(original) || Option.isNone(original)) return origin.stored
    return original.value === origin.stored ? original : Option.some(origin.stored)
  }
  if (isList(stored) && isList(read))
    return unlessSame(
      stored,
      stored.map((each, index) => part(each, read[index])),
    )
  if (!isRecord(stored) || !isRecord(read)) return stored
  const prototype = Object.getPrototypeOf(stored)
  if (prototype !== Object.prototype && prototype !== null) return stored
  const entries = fields(stored)
    .filter(key => Object.hasOwn(read, formedKey(key)))
    .map(key => [key, part(stored[key], read[formedKey(key)])])
  return unlessSame(stored, Object.fromEntries(entries))
}

const wholeOf = (declared: Schemas, value: unknown): Read => {
  const marked = markedList(value)
  if (marked) return marked
  if (value === null) return Result.succeed(null)
  // A set that is itself the value read is its list, declared or not.
  const undescribed = !isOpen(declared)
    ? (each: unknown): Read =>
        holdsOption(each) ? Result.fail('undeclared Option') : converted(each)
    : asHeld
  // What the one member of a place does not admit is still read by it, so an `Option` in it is refused.
  const members =
    declared.length === 1 && isObject(value) ? declared : declared.filter(ast => admits(ast, value))
  if (value instanceof Set) {
    const elements = setElements(members)
    const read = (each: unknown) => (elements.length ? readPart(elements, each) : asHeld(each))
    return Result.flatMap(Result.all([...value].map(read)), orderedMembers)
  }
  if (Array.isArray(value)) {
    const list = members.find(SchemaAST.isArrays)
    if (list === undefined) return undescribed(value)
    return Result.all(
      value.map((each: unknown, at) => {
        const element = elementAt(list, at, value.length)
        return element === undefined ? converted(each) : readPart([element], each)
      }),
    )
  }
  if (!isRecord(value)) return undescribed(value)
  const structs = members.filter(SchemaAST.isObjects)
  const keys = fields(value)
  // The member that declares all it holds, where one does.
  const complete = structs.find(each => keys.every(name => placeUnder([each], name).length > 0))
  const struct = complete ?? structs[0]
  if (struct === undefined) return undescribed(value)
  const shared = complete === undefined ? sharedFields(declared) : []
  // A whole read fills absent declarations after the supplied keys, in declaration order.
  const names = [...new Set([...keys, ...struct.propertySignatures.map(({ name }) => name)])]
  return readFields(names, name => {
    const admitted = placeUnder(complete === undefined ? structs : [struct], name)
    const under = admitted.length > 0 ? admitted : placeUnder(shared, name)
    return under.length === 0 ? undefined : readPart(under, Option.getOrNull(ownOf(value, name)))
  })
}

/** `built`, or `from` itself where it was built from `from` and no part differs by identity. */
export const unlessSame = (from: object, built: object): object => {
  const before = fields(from)
  const after = fields(built)
  const isSame =
    before.length === after.length &&
    before.every(
      (key, at) => key === after[at] && Object.is(Reflect.get(from, key), Reflect.get(built, key)),
    )
  return isSame ? from : built
}

export const isRecord = (value: unknown): value is Readonly<Record<PropertyKey, unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !isOption(value) &&
  !isAtomic(value)

/**
 * Where `held`, which `ast` admits, is not in its declared form: an `Option`
 * stands where a plain object, list or field of one is declared. Effect's
 * parser takes any object for a struct whose keys may all be left out.
 */
export const outOfForm = (
  ast: SchemaAST.AST,
  held: unknown,
): Option.Option<ReadonlyArray<Segment>> => {
  const members = membersOf([ast])
  if (isOption(held)) {
    const isDeclared = members.some(
      each =>
        Option.isSome(insideOption(each)) || (!SchemaAST.isObjects(each) && admits(each, held)),
    )
    return isDeclared ? Option.none() : Option.some([])
  }
  const member = members.find(each => admits(each, held))
  if (member === undefined) return Option.none()
  return Option.firstSomeOf(
    partsOf(member, held).flatMap(([key, each, place]) =>
      place
        .flatMap(together)
        .map(ast => Option.map(outOfForm(ast, each), at => [segmentIn(member, key), ...at])),
    ),
  )
}

const partsOf = (
  member: SchemaAST.AST,
  held: unknown,
): ReadonlyArray<readonly [PropertyKey, unknown, Place]> =>
  Array.isArray(held)
    ? SchemaAST.isArrays(member)
      ? held.map((each: unknown, at) => {
          const element = elementAt(member, at, held.length)
          return [at, each, element === undefined ? [] : [element]] as const
        })
      : []
    : isRecord(held)
      ? fields(held).map(name => [name, held[name], placeUnder([member], name)] as const)
      : []

/** What `name` holds in `held`: nothing where the key is left out, or where `held` has no keys. */
export const ownOf = (held: unknown, name: PropertyKey): Option.Option<unknown> =>
  isRecord(held) && Object.hasOwn(held, name) ? Option.some(held[name]) : Option.none()

/**
 * The value at `segments` of `held`, opened at every position; a step into nothing is null.
 * `place` describes the first `described` positions, the one `held` stands at first.
 */
export const readAt = (
  place: Option.Option<Place>,
  held: unknown,
  segments: ReadonlyArray<string>,
  described = segments.length + 1,
): Read => {
  const [name, ...rest] = segments
  const here = described > 0 ? place : Option.none()
  if (name === undefined && Option.isSome(here)) return readWhole(here.value, held)
  return Result.flatMap(opened(here, held), value =>
    name === undefined
      ? converted(value)
      : readAt(
          Option.map(here, each => placeUnder(each, name)),
          Option.getOrNull(ownOf(value, name)),
          rest,
          described - 1,
        ),
  )
}

/**
 * The list at `segments` as an operator that reads only positions takes it:
 * its rows as they are stored, none of them read. Any other value is read whole.
 */
export const listAt = (
  place: Option.Option<Place>,
  held: unknown,
  segments: ReadonlyArray<string>,
  described = segments.length + 1,
): Read => {
  const [name, ...rest] = segments
  const here = described > 0 ? place : Option.none()
  return Result.flatMap(opened(here, held), value => {
    if (name !== undefined)
      return listAt(
        Option.map(here, each => placeUnder(each, name)),
        Option.getOrNull(ownOf(value, name)),
        rest,
        described - 1,
      )
    if (value instanceof Set) return readAt(here, held, [])
    if (Array.isArray(value)) return markedList(value) ?? Result.succeed(value)
    return normalize(value === 0 ? 0 : value)
  })
}

/** One stored row of the list at `segments` of `place`, read. */
export const rowOf = (
  place: Place,
  segments: ReadonlyArray<string>,
  index: number,
  rows: ReadonlyArray<unknown>,
  row: unknown,
  shallow: boolean,
): Read => {
  const list = segments.reduce(placeUnder, place)
  const members = [...membersOf(list), ...membersOf(insidesOf(list))]
  const origin = readFrom.get(rows)
  if (origin && 'stored' in origin && origin.stored instanceof Set) {
    // A set has already read its members for ordering. An open member stayed as held.
    const each = setElements(members)
    if (each.length > 0) return isOpen(each) ? readWhole(each, row) : Result.succeed(row)
  }
  const elements = members.filter(SchemaAST.isArrays).flatMap(member => {
    const at = elementAt(member, index, rows.length)
    return at === undefined ? [] : [at]
  })
  if (elements.length === 0) {
    if (!isOpen(list)) return converted(row)
    // No Schema declares the row itself. Open its storage, then keep the open
    // list's treatment of nested parts (§1). Array(Unknown) has a declared row.
    return Result.flatMap(opened(Option.none(), row), value => readWhole(list, value))
  }
  if (ambiguous(elements, row)) return Result.fail('no such value')
  return shallow ? opened(Option.some(elements), row) : readWhole(elements, row)
}

// --- Writing ---

/** What a write leaves at a place: a value, or the key left out (`Option.none()`). */
export type Stored = Option.Option<unknown>
type Before = Stored | 'fresh'
type PlacementFailure =
  | 'no absence'
  | 'ambiguous absence'
  | 'key selection'
  | 'competing placements'
type Placement<A> = Result.Result<A, PlacementFailure>

type Admission = 'yes' | 'no' | 'throws'

const acceptsAbsence = (ast: SchemaAST.AST, value: unknown): Admission => {
  const members = membersOf([ast])
  const spelled = isOption(value)
    ? insidesOf([ast]).length > 0
    : members.some(value === null ? SchemaAST.isNull : SchemaAST.isUndefined)
  if (isOption(value) && !spelled) return 'no'
  const parsed = parse(ast, value)
  if (Exit.isSuccess(parsed)) return 'yes'
  if (Cause.hasDies(parsed.cause)) return 'throws'
  return spelled ? 'yes' : 'no'
}

const admission = (place: Place, value: unknown): Admission => {
  let fallback: Admission = 'no'
  for (const choice of place) {
    const answers = together(choice).map(ast => acceptsAbsence(ast, value))
    if (answers.includes('no')) continue
    if (!answers.includes('throws')) return 'yes'
    fallback = 'throws'
  }
  return fallback
}

/**
 * What a write of `null` stores: the form the place holds, where its Schema
 * admits that form, else the first it admits of a none, a `null`, the key left
 * out and a held `undefined`. Fails where the place holds no absence.
 */
const holdNull = (place: Place, held: Before): Placement<Stored> => {
  // An open payload may admit null too. Only an explicit second absence makes the choice ambiguous.
  const payload = membersOf(insidesOf(place))
  if (
    payload.some(
      ast =>
        SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) || Option.isSome(insideOption(ast)),
    )
  )
    return Result.fail('ambiguous absence')
  const isNone = (value: unknown) => isOption(value) && Option.isNone(value)
  const forms: ReadonlyArray<{
    readonly stored: Stored
    readonly admitted: Admission
    readonly isHeld: boolean
  }> = [
    {
      stored: Option.some(Option.none()),
      admitted: admission(place, Option.none()),
      isHeld: held !== 'fresh' && Option.exists(held, isNone),
    },
    {
      stored: Option.some(null),
      admitted: admission(place, null),
      isHeld: held !== 'fresh' && Option.exists(held, value => value === null),
    },
    {
      stored: Option.none(),
      admitted: place.flatMap(together).some(SchemaAST.isOptional) ? 'yes' : 'no',
      isHeld: held !== 'fresh' && Option.isNone(held),
    },
    {
      stored: Option.some(undefined),
      admitted: admission(place, undefined),
      isHeld: held !== 'fresh' && Option.exists(held, value => value === undefined),
    },
  ]
  const admitted = forms.filter(form => form.admitted === 'yes')
  const chosen =
    admitted.find(form => form.isHeld) ??
    admitted[0] ??
    forms.find(form => form.admitted === 'throws')
  return chosen === undefined ? Result.fail('no absence') : Result.succeed(chosen.stored)
}

const previous = (before: Before, key: PropertyKey): Before =>
  before !== 'fresh' && Option.isSome(before) && isRecord(before.value)
    ? ownOf(before.value, key)
    : 'fresh'

type Form = 'stored' | 'given'
interface Source {
  readonly value: unknown
  readonly form: Form
  readonly omitted?: ReadonlySet<unknown>
}

/** Only a fixed tuple prefix has a predecessor by index. */
const declaredOnly = (
  ast: SchemaAST.AST,
  { value, form, omitted }: Source,
  before: Before,
): Placement<unknown> => {
  if (SchemaAST.isArrays(ast) && Array.isArray(value)) {
    const origin = readFrom.get(value)
    const edit = origin !== undefined && 'edited' in origin ? origin : undefined
    const items: Array<unknown> = []
    for (const [at, each] of value.entries()) {
      if (edit !== undefined && at !== edit.edited) {
        items.push(each)
        continue
      }
      const element = elementAt(ast, at, value.length)
      if (element === undefined) {
        items.push(each)
        continue
      }
      const old =
        at < ast.elements.length &&
        before !== 'fresh' &&
        Option.isSome(before) &&
        Array.isArray(before.value) &&
        Object.hasOwn(before.value, at)
          ? Option.some(before.value[at])
          : 'fresh'
      const item = holdWritten([element], each, old, form)
      if (Result.isFailure(item)) return Result.fail(item.failure)
      if (Option.isNone(item.success)) return Result.fail('no absence')
      items.push(item.success.value)
    }
    return Result.succeed(unlessSame(value, items))
  }
  if (!SchemaAST.isObjects(ast) || !isRecord(value)) return Result.succeed(value)
  const place = (name: PropertyKey): Placement<Stored> => {
    const selected = selectedAt(ast, name)
    if (Result.isFailure(selected)) return Result.fail('key selection')
    const under = selected.success
    if (under.length === 0) return Result.succeed(Option.none())
    const each = value[name]
    if (
      form === 'given' &&
      (each === undefined || omitted?.has(name)) &&
      under.flatMap(together).some(SchemaAST.isOptional)
    )
      return Result.succeed(Option.none())
    return holdWritten(under, each, previous(before, name), form)
  }
  // Order placement, including key selection, without changing the record
  // construction order that Effect's subsequent validation will see.
  const names = fields(value)
  const text = names.filter(name => typeof name === 'string').sort()
  const symbols = names.filter(name => typeof name === 'symbol')
  const stored = new Map<PropertyKey, unknown>()
  let failure = Option.none<PlacementFailure>()
  for (const name of [...text, ...symbols]) {
    const field = place(name)
    if (Result.isFailure(field)) {
      if (typeof name === 'string') return Result.fail(field.failure)
      if (Option.isSome(failure) && failure.value !== field.failure)
        return Result.fail('competing placements')
      failure = Option.some(field.failure)
    } else if (Option.isSome(field.success)) stored.set(name, field.success.value)
  }
  if (Option.isSome(failure)) return Result.fail(failure.value)
  const entries = names.filter(name => stored.has(name)).map(name => [name, stored.get(name)])
  return Result.succeed(unlessSame(value, Object.fromEntries(entries)))
}

// A defect in a sibling filter does not erase an explicit stored absence. Only
// use the unchecked shape to select storage. Whole validation uses the original Schema.
const canCarry = (ast: SchemaAST.AST, original: unknown): boolean => {
  const result = parse(ast, original)
  if (Exit.isSuccess(result)) return true
  return Cause.hasDies(result.cause) && Exit.isSuccess(parse(ast, original, true))
}

/** Where both the wrapped and bare form fit, keep the form of the place. */
const holdValue = (place: Place, given: unknown, held: Before, form: Form): Placement<unknown> => {
  if (given === undefined || given === null) return Result.succeed(given)
  const value = given === 0 && !isOpen(place) ? 0 : given
  const inside = insidesOf(place)
  const before =
    held !== 'fresh' && Option.isSome(held) && isOption(held.value) ? held.value : 'fresh'
  if (inside.length > 0 && isOption(value)) {
    // A stored Some(null) is not a request to choose a new absence.
    if (Option.isNone(value) || value.value === null) return Result.succeed(value)
    return Result.map(holdValue(inside, value.value, before, form), part =>
      Object.is(part, value.value) ? value : Option.some(part),
    )
  }
  const bareMembers = besideOptions(place)
  const beside = bareMembers.filter(ast => !SchemaAST.isNull(ast) && !SchemaAST.isUndefined(ast))
  const origin = isObject(value) ? readFrom.get(value) : undefined
  // Repair the projected storage itself. The logical read has already opened Some(null).
  const original = origin !== undefined && 'stored' in origin ? origin.stored : undefined
  const carried = original === undefined ? undefined : Result.getOrUndefined(normalize(original))
  /** Prefer a member that keeps more of the keys. A refusal in a different member cannot veto it. */
  const heldBy = (members: Schemas, before: Before): Placement<Stored> => {
    let best: Stored = Option.none()
    let kept = -1
    const records: Array<Readonly<Record<PropertyKey, unknown>>> = []
    const shared = sharedFields(members)
    const partial: Array<Readonly<Record<PropertyKey, unknown>>> = []
    let refused = Option.none<PlacementFailure>()
    for (const ast of members) {
      // Reuse is optional. A failed probe cannot preempt placement or whole validation.
      const source: Source =
        original !== undefined && carried !== undefined && canCarry(ast, original)
          ? { value: carried, form: 'stored' }
          : { value, form, ...(origin !== undefined && 'omitted' in origin ? origin : {}) }
      const stored = declaredOnly(ast, source, before)
      if (Result.isFailure(stored)) {
        if (Option.isNone(refused)) refused = Option.some(stored.failure)
        continue
      }
      // Only a choice needs admission here. A sole member is checked after placement, never on the raw input.
      if (inside.length + beside.length > 1 && !admits(ast, stored.success)) {
        if (SchemaAST.isObjects(ast) && isRecord(stored.success)) partial.push(stored.success)
        continue
      }
      if (SchemaAST.isObjects(ast) && isRecord(stored.success)) records.push(stored.success)
      const count = isRecord(stored.success)
        ? fields(stored.success).filter(name => !source.omitted?.has(name)).length
        : 0
      if (count > kept) {
        best = Option.some(stored.success)
        kept = count
      }
    }
    // Admission decides the member, but a missing sibling does not erase a supplied key.
    if (
      records.length > 0 &&
      shared.length > 0 &&
      Option.isSome(best) &&
      isRecord(best.value) &&
      isRecord(value)
    ) {
      const parts = new Map<PropertyKey, unknown>()
      for (const record of [...partial, ...records, best.value]) {
        for (const key of fields(record)) parts.set(key, record[key])
      }
      if (!records.some(record => fields(record).length === parts.size)) {
        const entries = fields(value)
          .filter(key => parts.has(key))
          .map(key => [key, parts.get(key)])
        return Result.succeed(
          Option.some(unlessSame(original ?? value, Object.fromEntries(entries))),
        )
      }
    }
    return Option.isSome(refused) && Option.isNone(best)
      ? Result.fail(refused.value)
      : Result.succeed(best)
  }

  const wrapped = heldBy(inside, before)
  const plain = heldBy(beside, held)
  const some = Result.getOrElse(wrapped, () => Option.none())
  const bare = Result.getOrElse(plain, () => Option.none())
  if (Option.isSome(some) && Option.isSome(bare)) {
    if (held === 'fresh' || Option.isNone(held)) return Result.succeed(bare.value)
    return Result.succeed(isOption(held.value) ? some : bare.value)
  }
  if (Option.isSome(some)) return Result.succeed(some)
  if (Option.isSome(bare)) return Result.succeed(bare.value)
  if (Result.isFailure(wrapped)) return Result.fail(wrapped.failure)
  if (Result.isFailure(plain)) return Result.fail(plain.failure)
  return Result.succeed(bareMembers.length === 0 && inside.length > 0 ? Option.some(value) : value)
}

/** Whether two stored values are one: by identity, an `Option` by what it holds. */
export const isSameStored = (held: Stored, stored: Stored): boolean =>
  Option.match(held, {
    onNone: () => Option.isNone(stored),
    onSome: before =>
      Option.exists(stored, after =>
        isOption(before) && isOption(after)
          ? isSameStored(before, after)
          : Object.is(before, after),
      ),
  })

// Only the snapshot's own operations can produce this failure. A trap may
// throw anything, including an error that looks like one of our own.
class CopyProblem {
  constructor(
    readonly reason:
      | Option.Option<unknown>
      | ClassMismatch['kind']
      | 'an object of a kind no copy rebuilds'
      | 'an array whose length cannot be read'
      | 'an array whose own keys disagree with its index descriptors',
  ) {}
}

const observe = <A>(read: () => A): A => {
  try {
    return read()
  } catch (cause) {
    throw new CopyProblem(Option.some(cause))
  }
}

// A map key names both halves of its entry, even when the key is a number
// or an object. Keep it distinct from array positions and record fields.
type CopyKey = PropertyKey | { readonly mapKey: unknown }

// Resolve only a class or failure path. No key filter runs to diagnose a copy.
const copyPath = (schema: Schema.Top, keys: ReadonlyArray<CopyKey>) => {
  let place: Place = [schema.ast]
  const at = keys.map((key): Segment<unknown> => {
    if (typeof key === 'object') {
      place = []
      return { _tag: 'Key', key: key.mapKey }
    }
    const members = [...membersOf(place), ...membersOf(insidesOf(place))]
    if (typeof key === 'number') {
      place = members.filter(SchemaAST.isArrays).flatMap(list => {
        const element = list.elements[key] ?? list.rest[0]
        return element === undefined ? [] : [element]
      })
      return { _tag: 'Index', index: key }
    }
    const structs = structsOf(members)
    place = structs.flatMap(struct => Option.toArray(fieldOf(struct, key)))
    const owner = structs.find(struct => Option.isSome(fieldOf(struct, key)))
    return owner === undefined ? { _tag: 'Key', key } : segmentIn(owner, key)
  })
  return { at, place }
}

// The maker can itself supply extra fields. Matching its result alone
// would then treat undeclared state as if the Schema had authorized it.
const classAt = (members: Schemas) => {
  const owners = members.flatMap(declaration =>
    Option.toArray(classFields(declaration)).map(owner => ({ declaration, owner })),
  )
  const [candidate] = owners
  if (!candidate || owners.length !== 1 || candidate.owner.indexSignatures.length)
    throw new NotSpecified('no unique class field struct')
  return candidate
}

const checkClassKey = (owner: SchemaAST.Objects, key: PropertyKey) => {
  if (Option.isNone(fieldOf(owner, key)))
    throw new ClassMismatch('a class whose maker changes its fields')
}

/** Only an instance rebuilt at admission needs its declaration on the way back up a write. */
export const editedRecord = (
  schema: Schema.Top,
  path: ReadonlyArray<string>,
  held: object,
  fields: object,
): object => {
  const proto: object | null = Object.getPrototypeOf(held)
  if (proto === null || proto === Object.prototype) return fields
  const members = membersOf(copyPath(schema, path).place)
  const { declaration, owner } = classAt(members)
  for (const key of Reflect.ownKeys(fields)) checkClassKey(owner, key)
  return rebuildClass(declaration, proto, fields)
}

// A step shares copies between roots. A repeated reference to an unfinished
// value is a cycle, outside the acyclic inputs this comparison covers.
export const snapshot = () => {
  const active = Symbol()
  const copies = new WeakMap<object, unknown>()
  const path: CopyKey[] = []
  let root: Schema.Top
  // A cached container can hide a class too. Reuse it only under the same
  // declaration, without reading a caller's fields a second time.
  const declarations = new WeakMap<object, SchemaAST.AST>()
  let classUses = 0
  const declarationAtPath = () => {
    const members = membersOf(copyPath(root, path).place).filter(
      ast => !SchemaAST.isNull(ast) && !SchemaAST.isUndefined(ast),
    )
    if (members.length !== 1) throw new NotSpecified('ambiguous class placement')
    return members[0]!
  }
  const copyOf = (value: unknown): unknown => {
    if (typeof value === 'function') throw new NotSpecified('function in step input')
    if (!isObject(value)) return value
    if (copies.has(value)) {
      const prior = copies.get(value)
      if (prior === active) throw new NotSpecified('cyclic step input')
      const required = declarations.get(value)
      if (required !== undefined && required !== declarationAtPath())
        throw new NotSpecified('class alias across different declarations')
      if (required !== undefined) classUses++
      return prior
    }
    copies.set(value, active)
    const before = classUses
    const copy = rebuild(value)
    if (classUses !== before) declarations.set(value, declarationAtPath())
    copies.set(value, copy)
    return copy
  }
  const invalidAt = (part: PropertyKey): never => {
    path.push(part)
    throw new CopyProblem(Option.none())
  }
  const inconsistentAt = (index: number): never => {
    path.push(index)
    throw new CopyProblem('an array whose own keys disagree with its index descriptors')
  }
  const child = (value: object, key: PropertyKey, owner?: SchemaAST.Objects): unknown => {
    // A failed descriptor trap belongs to the container. An accessor belongs to its key.
    const entry = observe(() => Object.getOwnPropertyDescriptor(value, key))
    if (entry === undefined && typeof key === 'number') return inconsistentAt(key)
    if (!entry?.enumerable || !Object.hasOwn(entry, 'value')) return invalidAt(key)
    if (owner) checkClassKey(owner, key)
    path.push(key)
    const copied = copyOf(entry.value)
    path.pop()
    return copied
  }
  const rebuild = (value: object): unknown => {
    const proto = observe(() => Object.getPrototypeOf(value))
    if (observe(() => Array.isArray(value))) {
      const length: unknown = observe(() => Object.getOwnPropertyDescriptor(value, 'length')?.value)
      if (
        typeof length !== 'number' ||
        !Number.isInteger(length) ||
        length < 0 ||
        Object.is(length, -0) ||
        length > 0xffff_ffff
      )
        throw new CopyProblem('an array whose length cannot be read')
      const keys = observe(() => Reflect.ownKeys(value))
      const positions = new Set<number>()
      for (const key of keys) {
        if (key === 'length') continue
        if (typeof key !== 'string') return invalidAt(key)
        const index = Number(key)
        if (!Number.isInteger(index) || index < 0 || index >= length || String(index) !== key)
          return invalidAt(key)
        positions.add(index)
      }
      // Read only the disclosed prefix, even for a long sparse array or reordered keys.
      const result: unknown[] = []
      for (let index = 0; index < length; index++) {
        if (!positions.has(index)) {
          if (observe(() => Object.getOwnPropertyDescriptor(value, index)) !== undefined)
            return inconsistentAt(index)
          return invalidAt(index)
        }
        result[index] = child(value, index)
      }
      return Object.freeze(result)
    }
    if (proto === Object.prototype || proto === null) {
      const keys = observe(() => Reflect.ownKeys(value))
      const result = Object.fromEntries(keys.map(key => [key, child(value, key)]))
      if (proto === null) Object.setPrototypeOf(result, null)
      return Object.freeze(result)
    }
    if (
      proto === Date.prototype ||
      proto === Set.prototype ||
      proto === Map.prototype ||
      proto === RegExp.prototype
    ) {
      const rejectExtras = (except?: string) => {
        for (const key of observe(() => Reflect.ownKeys(value))) {
          if (key !== except) invalidAt(key)
        }
      }
      // A proxy can report a prototype without carrying the slot. Ask the
      // intrinsic first, but only read flags after excluding shadowing fields.
      if (proto === RegExp.prototype) {
        const source = observe(() => Reflect.get(RegExp.prototype, 'source', value))
        rejectExtras('lastIndex')
        return observe(() => {
          const flags = Reflect.get(RegExp.prototype, 'flags', value)
          return new RegExp(source, flags)
        })
      }
      if (proto === Date.prototype) {
        const millis = observe(() => Date.prototype.getTime.call(value))
        rejectExtras()
        return new Date(millis)
      }
      rejectExtras()
      // Capture membership before any nested descriptor trap can change it.
      if (proto === Map.prototype) {
        const entries: Iterable<readonly [unknown, unknown]> = observe(() =>
          Array.from(Map.prototype.entries.call(value)),
        )
        const out = new Map<unknown, unknown>()
        for (const [key, item] of entries) {
          path.push({ mapKey: key })
          out.set(copyOf(key), copyOf(item))
          path.pop()
        }
        return out
      }
      const members = observe(() => Set.prototype.values.call(value))
      const member = (item: unknown, index: number) => {
        path.push(index)
        const copied = copyOf(item)
        path.pop()
        return copied
      }
      return new Set(Array.from(members).map(member))
    }
    const kind = snapshotPrototype(proto, observe)
    if (kind === 'derived') throw new CopyProblem('an object of a kind no copy rebuilds')
    if (kind === 'other') {
      const { declaration, owner } = classAt(membersOf(copyPath(root, path).place))
      const keys = observe(() => Reflect.ownKeys(value))
      try {
        const fields = Object.fromEntries(keys.map(key => [key, child(value, key, owner)]))
        classUses++
        const rebuilt = rebuildClass(declaration, proto, fields)
        for (const { name } of owner.propertySignatures) {
          if (!Object.hasOwn(rebuilt, name) && name in rebuilt) return invalidAt(name)
        }
        return rebuilt
      } catch (cause) {
        if (cause instanceof ClassMismatch) throw new CopyProblem(cause.kind)
        throw cause
      }
    }
    // Effect's guards and the copy must see the same fields, even if a
    // descriptor trap changes them. Keep accessors inert for the guards.
    const descriptors = observe(() => Object.getOwnPropertyDescriptors(value))
    const captured: object = Object.create(proto, descriptors)
    const tag = optionTag(captured)
    if (tag !== undefined) {
      // The payload is an intrinsic part of Some, not a record field. Its
      // enumerability is immaterial and any defect belongs to the Option.
      const count = Reflect.ownKeys(descriptors).length
      if (tag === 'None' && count === 0) return Option.none()
      const payload = Object.getOwnPropertyDescriptor(captured, 'value')
      if (tag !== 'Some' || count !== 1 || !payload || !Object.hasOwn(payload, 'value'))
        throw new CopyProblem(Option.none())
      return Option.some(copyOf(payload.value))
    }
    if (isDecimal(captured)) {
      const coefficient = ownData(captured, 'value')
      const scale = ownData(captured, 'scale')
      if (typeof coefficient !== 'bigint' || typeof scale !== 'number')
        throw new NotSpecified('malformed decimal')
      const amount = BigDecimal.make(coefficient, scale)
      // Effect memoizes normalization. Populate that cache before freezing the copy.
      BigDecimal.normalize(amount)
      return Object.freeze(amount)
    }
    if (isTime(captured) && DateTime.isUtc(captured)) {
      const millis = ownData(captured, 'epochMilliseconds')
      if (typeof millis !== 'number') throw new NotSpecified('malformed instant')
      return DateTime.makeUnsafe(millis)
    }
    throw new NotSpecified('unrecognized Effect value')
  }
  return (schema: Schema.Top, value: unknown) => {
    try {
      root = schema
      return Result.succeed(copyOf(value))
    } catch (problem) {
      if (!(problem instanceof CopyProblem)) throw problem
      const at = copyPath(schema, path).at
      return Result.fail(
        typeof problem.reason === 'string'
          ? { at, kind: problem.reason }
          : { at, thrown: problem.reason },
      )
    }
  }
}

const ownData = (value: object, key: PropertyKey): unknown => {
  const entry = Object.getOwnPropertyDescriptor(value, key)
  if (!entry?.enumerable || !('value' in entry))
    throw new NotSpecified('step property without a stored value')
  return entry.value
}

/** What writing `value` stores at `place`, which holds `held` now; fails for a null no absence of the place takes. */
export const holdWritten = (
  place: Place,
  value: unknown,
  held: Before = 'fresh',
  form: Form = 'given',
): Placement<Stored> => {
  if (place.length === 0) return Result.succeed(Option.some(value))
  // The unchanged arm of a conditional edit gives the stored list itself.
  if (
    form === 'given' &&
    isList(value) &&
    held !== 'fresh' &&
    Option.exists(held, old => old === value)
  )
    return Result.succeed(held)
  return value === null && form === 'given'
    ? holdNull(place, held)
    : Result.map(holdValue(place, value, held, form), Option.some)
}
