/**
 * What a Schema says of a place, as `docs/semantics.md` ("No value" and
 * "Reading what was written") states it: which of the four ways to hold no
 * value the place has, how a held value reads, and what a write stores there.
 *
 * Part of the specification step (`./step.ts`). It is written from that page
 * alone and imports nothing of MetaKit: Effect's Schema answers every question
 * about a Schema.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'

/** The Schemas a place may have: one, or one for each union member that declares it. */
export type Place = ReadonlyArray<SchemaAST.AST>

/** A question `semantics.md` does not answer, met by a run: thrown, so the document is fixed and not guessed at. */
export class DocumentSilent extends Error {
  override readonly name = 'DocumentSilent'
}

/** Whether Effect's parser takes `value` as one of `ast`'s, on the type side. */
export const admits = (ast: SchemaAST.AST, value: unknown): boolean =>
  Schema.is(Schema.make<Schema.Codec<unknown>>(SchemaAST.toType(ast)))(value)

/** Every member of the unions `place` is made of, on the type side. */
const membersOf = (place: Place): Place =>
  place.flatMap(ast => {
    const type = SchemaAST.toType(ast)
    return SchemaAST.isUnion(type) ? membersOf(type.types) : [type]
  })

/** The Schema inside an `Option`'s, where `ast` declares one. */
const insideOption = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isDeclaration(ast)) return Option.none()
  const { representation } = { ...ast.annotations }
  const isOption =
    typeof representation === 'object' &&
    representation !== null &&
    Reflect.get(representation, 'id') === 'effect/schema/Option'
  return isOption ? Option.fromUndefinedOr(ast.typeParameters[0]) : Option.none()
}

const insidesOf = (place: Place): Place =>
  membersOf(place).flatMap(ast => Option.toArray(insideOption(ast)))

const besideOptions = (place: Place): Place =>
  membersOf(place).filter(ast => Option.isNone(insideOption(ast)))

/** Whether a member of `place` says nothing of what it holds, so an `Option` there is read as a read with no Schema reads it. */
const isOpen = (place: Place): boolean =>
  membersOf(place).some(
    ast => SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast) || SchemaAST.isObjectKeyword(ast),
  )

/** The structs and records a value at `place` may be. */
export const structsOf = (place: Place): ReadonlyArray<SchemaAST.Objects> =>
  membersOf(place).filter(SchemaAST.isObjects)

export const fieldOf = (struct: SchemaAST.Objects, name: string): Option.Option<SchemaAST.AST> =>
  Option.fromUndefinedOr(struct.propertySignatures.find(each => each.name === name)?.type)

/** The place `name` is under `place`: a declared field, else a record's entry. */
export const placeUnder = (place: Place, name: string): Place =>
  [...structsOf(place), ...structsOf(insidesOf(place))].flatMap(struct =>
    Option.match(fieldOf(struct, name), {
      onNone: () => struct.indexSignatures.map(each => each.type),
      onSome: type => [type],
    }),
  )

/** One step into a stored value: a declared field, a position, or a record's key. */
export type Segment =
  | { readonly _tag: 'Field'; readonly name: string }
  | { readonly _tag: 'Index'; readonly index: number }
  | { readonly _tag: 'Key'; readonly key: string }

export const segmentIn = (container: SchemaAST.AST, key: PropertyKey): Segment => {
  if (SchemaAST.isArrays(container)) return { _tag: 'Index', index: Number(key) }
  const name = String(key)
  return SchemaAST.isObjects(container) && Option.isSome(fieldOf(container, name))
    ? { _tag: 'Field', name }
    : { _tag: 'Key', key: name }
}

// --- Reading ---

export type Read = Result.Result<unknown, 'undeclared Option' | 'colliding keys' | 'no such value'>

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
  if (Option.isOption(held)) {
    if (Option.exists(place, each => insidesOf(each).length === 0))
      return Result.fail('undeclared Option')
    if (Option.isNone(held)) return Result.succeed(null)
    if (Option.isNone(place)) return opened(place, held.value)
    const inside = insidesOf(place.value)
    return Option.isOption(held.value) && insidesOf(inside).length === 0 && !isOpen(inside)
      ? Result.fail('undeclared Option')
      : Result.succeed(held.value ?? null)
  }
  return Result.succeed(held)
}

export const formedText = (text: string): string => text.replace(/\p{Surrogate}/gu, '\uFFFD')

/** `value` with its text well formed. */
const normalize = (value: unknown): Read => {
  if (typeof value === 'string') return Result.succeed(formedText(value))
  if (Option.isOption(value)) {
    if (Option.isNone(value)) return Result.succeed(value)
    const held = value.value
    return Result.map(normalize(held), part => (Object.is(part, held) ? value : Option.some(part)))
  }
  if (Array.isArray(value))
    return Result.map(Result.all(value.map(normalize)), parts => unlessSame(value, parts))
  if (!isRecord(value)) return Result.succeed(value)
  const entries: Array<[string, unknown]> = []
  const seen = new Set<string>()
  for (const [key, each] of Object.entries(value)) {
    const name = formedText(key)
    if (seen.has(name)) return Result.fail('colliding keys')
    seen.add(name)
    const part = normalize(each)
    if (Result.isFailure(part)) return part
    entries.push([name, part.success])
  }
  return Result.succeed(unlessSame(value, Object.fromEntries(entries)))
}

/** The mark the document says a keyed list carries. */
const LIST_MARKS = [
  Symbol.for('@doeixd/metakit/HeldList'),
  Symbol.for('@doeixd/metakit/KeyedTable'),
]

/**
 * What a read that carries no Schema gives of the value it ends on: every
 * `Option` in it opened, every undefined a null, and a value of no kind the
 * language has refused.
 */
export const converted = (value: unknown): Read => {
  if (value === undefined || value === null) return Result.succeed(null)
  if (typeof value === 'string') return Result.succeed(formedText(value))
  if (typeof value === 'number') return Result.succeed(value === 0 ? 0 : value)
  if (typeof value === 'boolean') return Result.succeed(value)
  if (Option.isOption(value))
    return Option.match(value, { onNone: () => Result.succeed(null), onSome: converted })
  if (Array.isArray(value)) return Result.all(value.map(converted))
  if (!isRecord(value)) return Result.fail('no such value')
  // Its rows are not looked into: where a reader changes one, the two answers differ and the sweep says so.
  if (LIST_MARKS.some(mark => mark in value)) return Result.succeed(value)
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
  if (value === undefined || value === null) return Result.succeed(value)
  if (Option.isOption(value))
    return Option.match(value, {
      onNone: () => Result.succeed(value),
      onSome: each => Result.map(asHeld(each), Option.some),
    })
  if (Array.isArray(value)) return Result.all(value.map(asHeld))
  if (value instanceof Set)
    return Result.map(Result.all([...value].map(asHeld)), parts => new Set(parts))
  if (typeof value !== 'object') return converted(value)
  if (!isRecord(value) || Object.getPrototypeOf(value) !== Object.prototype)
    return Result.succeed(value)
  return Result.flatMap(normalize(value), named =>
    Result.all(
      Object.fromEntries(Object.entries(named ?? {}).map(([key, each]) => [key, asHeld(each)])),
    ),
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
    const declared = besideOptions(Option.isOption(held) ? insidesOf(place) : place)
    return Result.map(wholeOf(declared, value), read => {
      if (isObject(read) && isObject(value)) readFrom.set(read, value)
      return read
    })
  })

/** A part of a whole: an `Option` is held as one where the Schema says nothing, and refused where it declares something else. */
const readPart = (place: Place, held: unknown): Read => {
  // Beside an `Option`, a record of the same shape could be either, so the place is refused by name.
  if (
    isObject(held) &&
    insidesOf(place).length > 0 &&
    besideOptions(place).some(ast => looksHeld([ast]))
  )
    return Result.fail('no such value')
  if (isOpen(place) && insidesOf(place).length === 0 && Option.isOption(held)) return asHeld(held)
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
  Option.isOption(value) ||
  (isRecord(value) ? Object.values(value) : isList(value) ? value : []).some(holdsOption)

export const isList = (value: unknown): value is ReadonlyArray<unknown> => Array.isArray(value)

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null

/** The stored value each whole read was made from, which a write that only passes it on stores again. */
const readFrom = new WeakMap<object, object>()

const wholeOf = (declared: Place, value: unknown): Read => {
  if (value === null) return Result.succeed(null)
  // A set that is itself the value read is its list, declared or not.
  const undescribed = !isOpen(declared)
    ? (each: unknown): Read =>
        holdsOption(each) ? Result.fail('undeclared Option') : converted(each)
    : value instanceof Set
      ? converted
      : asHeld
  // What the one member of a place does not admit is still read by it, so an `Option` in it is refused.
  const members =
    declared.length === 1 && isObject(value) ? declared : declared.filter(ast => admits(ast, value))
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
  const keys = Object.keys(value)
  // The member that declares all it holds, where one does.
  const struct =
    structs.find(each => keys.every(name => placeUnder([each], name).length > 0)) ?? structs[0]
  if (struct === undefined) return undescribed(value)
  const names = [
    ...struct.propertySignatures.flatMap(({ name }) => (typeof name === 'string' ? [name] : [])),
    ...keys.filter(name => Option.isNone(fieldOf(struct, name))),
  ]
  return Result.all(
    Object.fromEntries(
      names.flatMap(name => {
        const under = placeUnder([struct], name)
        return under.length === 0
          ? []
          : [[formedText(name), readPart(under, Option.getOrNull(ownOf(value, name)))] as const]
      }),
    ),
  )
}

/** `built`, or `from` itself where it was built from `from` and no part differs by identity. */
export const unlessSame = (from: object, built: object): object => {
  const before = Object.entries(from)
  const after = Object.entries(built)
  const isSame =
    before.length === after.length &&
    before.every(([key, part], at) => key === after[at]?.[0] && Object.is(part, after[at]?.[1]))
  return isSame ? from : built
}

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !Option.isOption(value)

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
  if (Option.isOption(held)) {
    const isDeclared = members.some(
      each =>
        Option.isSome(insideOption(each)) || (!SchemaAST.isObjects(each) && admits(each, held)),
    )
    return isDeclared ? Option.none() : Option.some([])
  }
  const member = members.find(each => admits(each, held))
  if (member === undefined) return Option.none()
  const parts: ReadonlyArray<readonly [string | number, unknown, Place]> = Array.isArray(held)
    ? SchemaAST.isArrays(member)
      ? held.map((each: unknown, at) => {
          const element = elementAt(member, at, held.length)
          return [at, each, element === undefined ? [] : [element]] as const
        })
      : []
    : isRecord(held)
      ? Object.entries(held).map(
          ([name, each]) => [name, each, placeUnder([member], name)] as const,
        )
      : []
  return Option.firstSomeOf(
    parts.map(([key, each, place]) =>
      place[0] === undefined
        ? Option.none()
        : Option.map(outOfForm(place[0], each), at => [segmentIn(member, key), ...at]),
    ),
  )
}

/** What `name` holds in `held`: nothing where the key is left out, or where `held` has no keys. */
export const ownOf = (held: unknown, name: string): Option.Option<unknown> =>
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
  return Result.flatMap(opened(here, held), value =>
    name === undefined
      ? Array.isArray(value)
        ? Result.succeed(value)
        : normalize(value === 0 ? 0 : value)
      : listAt(
          Option.map(here, each => placeUnder(each, name)),
          Option.getOrNull(ownOf(value, name)),
          rest,
          described - 1,
        ),
  )
}

/** One stored row of the list at `segments` of `place`, read. */
export const rowOf = (
  place: Place,
  segments: ReadonlyArray<string>,
  index: number,
  length: number,
  row: unknown,
  shallow: boolean,
): Read => {
  const list = segments.reduce(placeUnder, place)
  const elements = [...membersOf(list), ...membersOf(insidesOf(list))]
    .filter(SchemaAST.isArrays)
    .flatMap(member => {
      const at = elementAt(member, index, length)
      return at === undefined ? [] : [at]
    })
  if (elements.length === 0) return converted(row)
  return shallow ? opened(Option.some(elements), row) : readWhole(elements, row)
}

// --- Writing ---

/** What a write leaves at a place: a value, or the key left out (`Option.none()`). */
export type Stored = Option.Option<unknown>

/**
 * What a write of `null` stores: the form the place holds, where its Schema
 * admits that form, else the first it admits of a none, a `null`, the key left
 * out and a held `undefined`. Fails where the place holds no absence.
 */
const holdNull = (place: Place, held: Stored): Result.Result<Stored, 'no absence'> => {
  const isNone = (value: unknown) => Option.isOption(value) && Option.isNone(value)
  const forms: ReadonlyArray<{
    readonly stored: Stored
    readonly admitted: boolean
    readonly isHeld: boolean
  }> = [
    {
      stored: Option.some(Option.none()),
      admitted: insidesOf(place).length > 0,
      isHeld: Option.exists(held, isNone),
    },
    {
      stored: Option.some(null),
      admitted: place.some(ast => admits(ast, null)),
      isHeld: Option.exists(held, value => value === null),
    },
    {
      stored: Option.none(),
      admitted: place.some(SchemaAST.isOptional),
      isHeld: Option.isNone(held),
    },
    {
      stored: Option.some(undefined),
      admitted: place.some(ast => admits(ast, undefined)),
      isHeld: Option.exists(held, value => value === undefined),
    },
  ]
  const admitted = forms.filter(form => form.admitted)
  const chosen = admitted.find(form => form.isHeld) ?? admitted[0]
  return chosen === undefined ? Result.fail('no absence') : Result.succeed(chosen.stored)
}

/** `value` with only the fields `ast` declares, at every depth: an undeclared key is never stored. */
const declaredOnly = (ast: SchemaAST.AST, value: unknown): unknown => {
  if (SchemaAST.isArrays(ast) && Array.isArray(value))
    return unlessSame(
      value,
      value.map((each: unknown, at) => {
        const element = elementAt(ast, at, value.length)
        return element === undefined ? each : holdValue([element], each, Option.none())
      }),
    )
  if (!SchemaAST.isObjects(ast) || !isRecord(value)) return value
  const entries = Object.entries(value).flatMap(([name, each]) => {
    const type = Option.orElse(fieldOf(ast, name), () =>
      Option.fromUndefinedOr(ast.indexSignatures[0]?.type),
    )
    return Option.toArray(
      Option.map(type, found => [name, holdValue([found], each, Option.none())] as const),
    )
  })
  return unlessSame(value, Object.fromEntries(entries))
}

/** Project the stored parts where possible so repairing a number preserves an absent sibling. */
const passedOn = (ast: SchemaAST.AST, value: unknown): unknown => {
  const from = isObject(value) ? readFrom.get(value) : undefined
  const source =
    from !== undefined && admits(ast, from) && Result.getOrUndefined(normalize(from)) === from
      ? from
      : value
  return declaredOnly(ast, source)
}

/** The value, held by the first of `place`'s members that admits it so. */
const heldBy = (place: Place, value: unknown): Option.Option<unknown> =>
  Option.fromUndefinedOr(
    place
      .map(ast => ({ ast, stored: passedOn(ast, value) }))
      .find(({ ast, stored }) => admits(ast, stored)),
  ).pipe(Option.map(({ stored }) => stored))

/**
 * What a write of a value stores: inside an `Option` where only that admits
 * it, as it is where only another member does, and where both do in the form
 * the place holds. A value no member admits is stored for the check of the
 * whole state to refuse.
 */
const holdValue = (place: Place, given: unknown, held: Stored): unknown => {
  if (given === null || given === undefined) return given
  const value = given === 0 && !isOpen(place) ? 0 : given
  const inside = insidesOf(place)
  // A part of a value already held in its place's form.
  if (inside.length > 0 && Option.isOption(value)) {
    if (Option.isNone(value)) return value
    const part = holdValue(inside, value.value, Option.none())
    return Object.is(part, value.value) ? value : Option.some(part)
  }
  const beside = besideOptions(place)
  const some = heldBy(inside, value)
  const bare = heldBy(beside, value)
  if (Option.isSome(some) && Option.isSome(bare)) {
    if (Option.isNone(held))
      throw new DocumentSilent('a value two members admit, written where the place holds nothing')
    return Option.isOption(held.value) ? Option.some(some.value) : bare.value
  }
  if (Option.isSome(some)) return Option.some(some.value)
  if (Option.isSome(bare)) return bare.value
  return beside.length === 0 ? Option.some(value) : value
}

/** Whether two stored values are one: by identity, an `Option` by what it holds. */
export const isSameStored = (held: Stored, stored: Stored): boolean =>
  Option.match(held, {
    onNone: () => Option.isNone(stored),
    onSome: before =>
      Option.exists(stored, after =>
        Option.isOption(before) && Option.isOption(after)
          ? isSameStored(before, after)
          : Object.is(before, after),
      ),
  })

/** A copy of plain data and `Option`s, sharing no part with `value`. */
export const copyOf = (value: unknown): unknown => {
  if (Option.isOption(value)) return Option.map(value, copyOf)
  if (Array.isArray(value)) return value.map(copyOf)
  return isRecord(value)
    ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, copyOf(each)]))
    : value
}

/** What writing `value` stores at `place`, which holds `held` now; fails for a null no absence of the place takes. */
export const holdWritten = (
  place: Place,
  value: unknown,
  held: Stored,
): Result.Result<Stored, 'no absence'> =>
  value === null
    ? holdNull(place, held)
    : Result.succeed(Option.some(holdValue(place, value, held)))
