/**
 * What one place of a Schema is made of: an Option, a set, a list, a record
 * with its fields, or nothing a term has parts for. The reader of a stored
 * value (`placeGuide.ts`), the guide written for a page (`placeGuideData.ts`)
 * and the completion of a literal (`literalWhole.ts`) each ask here, and each
 * says for itself what it does with a value there. It asks no check of a
 * value, so a page that only builds terms keeps none of Effect's parser.
 */
import { memoized } from './memoized.js'
import { Option, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { classFields } from './classFields.js'
import { declaresNothing } from './declaresNothing.js'
import { settledAt, signaturesOf } from './indexSignatures.js'
import { mayHold } from './mayHold.js'
import { oneOfAsts, resolvePlace } from './pathSchema.js'
import { keyedListOf } from './pathSchemaLists.js'
import { absenceOf } from './absence.js'
import { append, every, filter, find, includes, joined, map, table } from './platform.js'
import { wellFormed } from './portable.js'
import { flatUnion } from './schemaUnion.js'
import { setElementOf } from './setElement.js'
import { type Tagged, tagsOfStructs } from './variantTags.js'

/** What a member of no union is made of. */
export type Parts =
  | { readonly kind: 'option'; readonly inner: SchemaAST.AST }
  | { readonly kind: 'set'; readonly element: SchemaAST.AST }
  /** An array, or the list of a keyed one. */
  | { readonly kind: 'list'; readonly list: SchemaAST.Arrays }
  /** A record, or the fields of a class where `instance`. */
  | { readonly kind: 'record'; readonly record: SchemaAST.Objects; readonly instance: boolean }
  /** A scalar, a value a term has no parts for, or, where `any`, a Schema that takes an object and says nothing of it. */
  | { readonly kind: 'none'; readonly any: boolean }

/** Whether a value of `ast`, a member of no union, may be an object. */
export const mayBeObject = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isObjects(ast) ||
  SchemaAST.isArrays(ast) ||
  SchemaAST.isDeclaration(ast) ||
  declaresNothing(ast)

export const partsOf = (member: SchemaAST.AST): Parts => {
  if (SchemaAST.isObjects(member)) return { kind: 'record', record: member, instance: false }
  if (SchemaAST.isArrays(member)) return { kind: 'list', list: member }
  const inner = optionInner(member)
  if (Option.isSome(inner)) return { kind: 'option', inner: inner.value }
  const element = setElementOf(member)
  if (Option.isSome(element)) return { kind: 'set', element: element.value }
  const keyed = keyedListOf(member)
  if (Option.isSome(keyed)) return { kind: 'list', list: keyed.value.list }
  const fields = Option.filter(classFields(member), SchemaAST.isObjects)
  return Option.isSome(fields)
    ? { kind: 'record', record: fields.value, instance: true }
    : { kind: 'none', any: declaresNothing(member) }
}

/** The fields of a record, by the keys a value holds them under. */
export interface Fields {
  /** The declared ones, as well-formed text. */
  readonly names: ReadonlyArray<string>
  /** The declared ones that are symbols: fields as the others are, which no path has a segment for. */
  readonly symbols: ReadonlyArray<symbol>
  readonly declares: (name: string | symbol) => boolean
  /** Whether a declared one may hold nothing, so that a record without it reads as null there. */
  readonly mayMiss: (name: string) => boolean
  readonly placeAt: (key: string | symbol) => ReturnType<typeof resolvePlace>
}

/** `record` with what it declares at the symbol `key` alone, under a text, for the one answer to what a key holds. */
const NAMED = 'symbol'
const symbolAsText = (record: SchemaAST.Objects, key: symbol): SchemaAST.Objects =>
  new SchemaAST.Objects(
    map(
      filter(record.propertySignatures, ({ name }) => name === key),
      ({ type }) => new SchemaAST.PropertySignature(NAMED, type),
    ),
    map(
      signaturesOf(record, key),
      ({ type }) => new SchemaAST.IndexSignature(SchemaAST.string, type),
    ),
  )

export const fieldsOf = /* @__PURE__ */ memoized((record: SchemaAST.Objects): Fields => {
  // state: one field index per immutable record declaration
  const byText = table<string, SchemaAST.AST>()
  const names: Array<string> = []
  const symbols: Array<symbol> = []
  for (let at = 0; at < record.propertySignatures.length; at++) {
    const { name, type } = record.propertySignatures[at]!
    if (typeof name === 'symbol') append(symbols, name)
    if (typeof name !== 'string') continue
    const text = wellFormed(name)
    if (byText.get(text) === undefined) append(names, text)
    byText.set(text, type)
  }
  const settled = table<string, SchemaAST.Objects>()
  const fields: Fields = {
    names,
    symbols,
    declares: name =>
      typeof name === 'symbol' ? includes(symbols, name) : byText.get(name) !== undefined,
    mayMiss: name =>
      Option.exists(Option.fromUndefinedOr(byText.get(name)), type => mayHold(type).noValue),
    // A path does not ask a caller's check of a key, since it has no key to ask of; here there is
    // one, and the signatures it falls under are read as they stand.
    placeAt: key => {
      if (typeof key === 'symbol') return resolvePlace(symbolAsText(record, key), [NAMED])
      if (settledAt(record, key).unsettled.length === 0) return resolvePlace(record, [key])
      const under = signaturesOf(record, key)
      const which = joined(
        map(record.indexSignatures, signature => (includes(under, signature) ? '1' : '0')),
        '',
      )
      const as =
        settled.get(which) ??
        new SchemaAST.Objects(
          record.propertySignatures,
          map(under, ({ type }) => new SchemaAST.IndexSignature(SchemaAST.string, type)),
        )
      settled.set(which, as)
      return resolvePlace(as, [key])
    },
  }
  return fields
})

/** The field that tells `members` apart, where each is a record or a class of one that holds it. */
export const tagOf = (members: ReadonlyArray<SchemaAST.AST>): Option.Option<Tagged> => {
  const structs: Array<SchemaAST.Objects> = []
  for (let at = 0; at < members.length; at++) {
    const parts = partsOf(members[at]!)
    if (parts.kind !== 'record') return Option.none()
    append(structs, parts.record)
  }
  return tagsOfStructs(structs)
}

/** What stands at a place of `ast` once the Option there is opened: what the Option holds, or what the place may hold beside it. */
export const inOption = /* @__PURE__ */ memoized((ast: SchemaAST.AST): SchemaAST.AST => {
  // Preserve the original place unless a member actually opens. A mixed union needs a stable guide key.
  let opened = false
  const members = map(flatUnion(ast), member => {
    const inner = optionInner(member)
    if (Option.isNone(inner)) return member
    opened = true
    return inner.value
  })
  return opened ? oneOfAsts(members) : ast
})

/** The literals a place takes, where it takes nothing else (a tag). */
const literalsOf = (place: SchemaAST.AST): Option.Option<ReadonlyArray<unknown>> => {
  const members = flatUnion(inOption(place))
  const literals: Array<unknown> = []
  for (let at = 0; at < members.length; at++) {
    const member = members[at]!
    if (!SchemaAST.isLiteral(member)) return Option.none()
    append(literals, member.literal)
  }
  return literals.length > 0 ? Option.some(literals) : Option.none()
}

/**
 * The place of a record written field by field: the members of `place` whose tags the literals among
 * `fields` do not contradict, and of those the ones that declare every field where any does. So a
 * field is asked of the members the whole record may be, never of one its own tag rules out.
 */
export const placeOfFields = (
  place: Option.Option<SchemaAST.AST>,
  fields: ReadonlyArray<readonly [string, unknown]>,
): Option.Option<SchemaAST.AST> =>
  Option.map(place, ast => {
    const members = flatUnion(inOption(ast))
    const placeIn = (member: SchemaAST.AST, name: string) => {
      const parts = partsOf(member)
      return parts.kind === 'record'
        ? Option.some(fieldsOf(parts.record).placeAt(name))
        : Option.none()
    }
    const mayBe = filter(members, member =>
      every(fields, field => {
        const value = field[1]
        if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
          return true
        const at = Option.getOrUndefined(placeIn(member, field[0]))
        return (
          at?.kind !== 'described' ||
          !Option.exists(literalsOf(at.raw), literals => !includes(literals, value))
        )
      }),
    )
    const whole = filter(mayBe, member =>
      every(
        fields,
        field => !Option.exists(placeIn(member, field[0]), at => at.kind === 'undeclared'),
      ),
    )
    const kept = whole.length > 0 ? whole : mayBe
    return kept.length === 0 || kept.length === members.length ? ast : oneOfAsts(kept)
  })

/**
 * Whether a record made of `given` and stored at `place` leaves out the key `name`, which its own
 * Schema declares and its author gave nothing for: it does wherever the place lets the key be left
 * out, and where no Schema of the place declares it. A place that needs the key holds null there.
 * Each of `given` is a field and its value where a literal says it, by which a member is told.
 */
export const leavesOut = (
  place: Option.Option<SchemaAST.AST>,
  given: ReadonlyArray<readonly [string, unknown]>,
  name: string,
): boolean => {
  if (Option.isNone(place)) return true
  const members = flatUnion(
    inOption(Option.getOrElse(placeOfFields(place, given), () => place.value)),
  )
  let needed = false
  for (let at = 0; at < members.length; at++) {
    const parts = partsOf(members[at]!)
    if (parts.kind !== 'record') continue
    const field = find(parts.record.propertySignatures, own => own.name === name)
    if (field === undefined || absenceOf(field.type).forms.omitted) return true
    needed = true
  }
  return !needed
}

/** The place of the field `name` of a record at `place`. */
export const fieldPlace = (
  place: Option.Option<SchemaAST.AST>,
  name: string,
): Option.Option<SchemaAST.AST> =>
  Option.flatMap(place, ast => {
    const at = resolvePlace(inOption(ast), [name])
    return at.kind === 'described' ? Option.some(at.raw) : Option.none()
  })
