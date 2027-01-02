/**
 * A literal written whole as a place declares it: null for each field it
 * leaves out that may hold nothing, at every depth, so no reader completes one
 * later. A literal is plain data of the logical domain when it comes here
 * (`dataLiteral`), so it is walked as it stands, by the parts of the place
 * (`placeParts.ts`), with no reader of a stored value and no parser.
 */
import { Option, type SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { isTable, tableRows } from './loweredTable.js'
import { mayHold } from './mayHold.js'
import { positionOf } from './listElement.js'
import { memberName } from './memberName.js'
import { canonicalMembers, MEMBERS_APART } from './nodeOrder.js'
import { isRefusal, Refusal } from './nodeOps.js'
import { same } from './nodeText.js'
import { heldAs } from './pathSchemaLists.js'
import { fieldsOf, mayBeObject, partsOf, tagOf } from './placeParts.js'
import { hasOwn, isArray, isPlainObject, ownKeys, put } from './platform.js'
import { matchesTag } from './portable.js'
import { flatUnion } from './schemaUnion.js'
import { admitsType } from './typeAdmits.js'

const refused = (detail: string): Refusal =>
  new Refusal({ reason: 'unsupported', at: 'path', detail })

const isPart = (value: unknown): value is object => typeof value === 'object' && value !== null

const said = (value: unknown): string => JSON.stringify(value) ?? String(value)

const listed = (value: object): ReadonlyArray<unknown> | undefined =>
  isArray(value) ? value : isTable(value) ? tableRows(value) : undefined

/** The names of the fields a completion gave null, by each record it made that lacked one. */
export type FilledIn = WeakMap<object, ReadonlyArray<string>>

/** What a value of `ast` may be, its Suspends, unions and Options opened. */
const alternatives = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  flatUnion(ast)
    .map(heldAs)
    .flatMap(member =>
      Option.match(optionInner(member), { onNone: () => [member], onSome: alternatives }),
    )

/** What a literal for `member` is: a list, a record, or either where it declares neither. */
const kindOf = (member: SchemaAST.AST): 'list' | 'record' | 'any' => {
  const parts = partsOf(member)
  if (parts.kind === 'none') return parts.any ? 'any' : 'record'
  return parts.kind === 'record' ? 'record' : 'list'
}

/** Whether a completed literal is a value of a place of `ast`, a key it does not declare aside. */
const takes = (ast: SchemaAST.AST, value: unknown): boolean =>
  value === null
    ? mayHold(ast).noValue
    : alternatives(ast).some(member =>
        isPart(value) ? takesInside(member, value) : admitsType(member, value),
      )

const takesInside = (member: SchemaAST.AST, value: object): boolean => {
  const parts = partsOf(member)
  if (parts.kind === 'record') {
    const { placeAt } = fieldsOf(parts.record)
    return (
      !isArray(value) &&
      Object.entries(value).every(([key, inside]) => {
        const place = placeAt(key)
        return place.kind !== 'described' || takes(place.raw, inside)
      })
    )
  }
  if (parts.kind === 'set') return listed(value)?.every(item => takes(parts.element, item)) ?? false
  if (parts.kind === 'list') {
    const items = listed(value)
    return (
      items?.every((item, at) =>
        Option.exists(positionOf(parts.list, items.length, at), type => takes(type, item)),
      ) ?? false
    )
  }
  return admitsType(member, value)
}

/**
 * One completion. Where it `drops`, a key the place does not declare is left out, as a read of what
 * is stored leaves it out; else it is refused. Where it `keeps`, a list two alternatives read apart
 * (a set and an array) stays as written, for the write to store by the record around it. Alternatives nested in alternatives ask of one part once for each way down, so each is answered once.
 */
const completing = (drops: boolean, keeps = false, filledIn?: FilledIn) => {
  const answers = new Map<SchemaAST.AST, Map<object, unknown>>()

  const at = (ast: SchemaAST.AST, value: unknown): unknown => {
    if (!isPart(value) || !(isPlainObject(value) || listed(value) !== undefined)) return value
    const known = answers.get(ast) ?? new Map<object, unknown>()
    answers.set(ast, known)
    if (!known.has(value)) known.set(value, among(alternatives(ast).filter(mayBeObject), value))
    return known.get(value)
  }

  /** `items` completed, or the first refusal. */
  const each = (
    items: ReadonlyArray<unknown>,
    place: (index: number) => Option.Option<SchemaAST.AST>,
  ): ReadonlyArray<unknown> | Refusal => {
    const out: Array<unknown> = []
    for (const [index, item] of items.entries()) {
      const type = place(index)
      const next = Option.isSome(type) ? at(type.value, item) : item
      if (isRefusal(next)) return next
      out.push(next)
    }
    return out
  }

  const inside = (member: SchemaAST.AST, value: object): unknown => {
    const parts = partsOf(member)
    if (parts.kind === 'none' || parts.kind === 'option') return value
    const items = listed(value)
    if (parts.kind === 'record')
      return items === undefined
        ? record(parts.record, value)
        : refused('it is a list, where its Schema declares a record')
    if (items === undefined) return refused('it is a record, where its Schema declares a list')
    if (parts.kind === 'list')
      return each(items, index => positionOf(parts.list, items.length, index))
    const members = each(items, () => Option.some(parts.element))
    if (isRefusal(members)) return members
    return canonicalMembers(members) ?? refused(MEMBERS_APART)
  }

  const record = (ast: SchemaAST.Objects, value: object): unknown => {
    const { names, mayMiss, placeAt } = fieldsOf(ast)
    const out: Record<PropertyKey, unknown> = {}
    for (const key of ownKeys(value)) {
      const held: unknown = Reflect.get(value, key)
      if (typeof key === 'symbol') {
        put(out, key, held)
        continue
      }
      const place = placeAt(key)
      if (place.kind === 'undeclared') {
        if (drops) continue
        return refused(`it has "${key}", which its Schema does not declare`)
      }
      if (place.kind === 'unsupported' && isPart(held)) return refused(place.detail)
      const next = place.kind === 'described' ? at(place.raw, held) : held
      if (isRefusal(next)) return next
      put(out, key, next)
    }
    const filled: Array<string> = []
    for (let index = 0; index < names.length; index++) {
      const name = names[index]!
      if (hasOwn(out, name)) continue
      if (!mayMiss(name)) return refused(`it leaves out "${name}", which may not hold nothing`)
      put(out, name, null)
      filled.push(name)
    }
    if (filled.length > 0) filledIn?.set(out, filled)
    return out
  }

  /**
   * `value` as the one of `members` it is: by its tag, else any that takes what
   * it completes it to, where all of them complete it alike. The one that says
   * most does not win here: beside a struct and `Unknown`, a literal without one
   * of the struct's fields may mean the record as written.
   */
  const among = (members: ReadonlyArray<SchemaAST.AST>, value: object): unknown => {
    if (members.length === 0) return value
    if (members.length === 1) return inside(members[0]!, value)
    const kind = listed(value) === undefined ? 'record' : 'list'
    const able = members.filter(member => [kind, 'any'].includes(kindOf(member)))
    const tagged = kind === 'record' ? tagOf(able) : Option.none()
    if (Option.isSome(tagged)) {
      const { tag, tags } = tagged.value
      const written: unknown = hasOwn(value, tag) ? Reflect.get(value, tag) : undefined
      const named = tags.findIndex(one => matchesTag(one, written))
      return named < 0
        ? refused(`no alternative has the "${tag}" ${said(written)}`)
        : inside(able[named]!, value)
    }
    if (able.length === 1) return inside(able[0]!, value)
    const [first, ...others] = able.flatMap(member => {
      const whole = inside(member, value)
      return isPart(whole) && !isRefusal(whole) && takesInside(member, whole)
        ? [{ member, whole }]
        : []
    })
    if (first === undefined) return refused('no alternative of the union takes it')
    const other = others.find(({ whole }) => !same(first.whole, whole))
    if (other !== undefined && keeps && kind === 'list') return value
    // Completion decides admission. Leave supplied sibling fields for the
    // union writer to place, including conflicts it must refuse at the write.
    if (drops && other === undefined && kind === 'record' && first.whole !== value) {
      for (const key of ownKeys(value)) {
        if (hasOwn(first.whole, key)) continue
        for (const member of able) {
          const parts = partsOf(member)
          if (parts.kind !== 'record') continue
          const field = fieldsOf(parts.record).placeAt(key)
          if (field.kind === 'undeclared') continue
          put(first.whole, key, Reflect.get(value, key))
          break
        }
      }
    }
    return other === undefined
      ? first.whole
      : refused(
          `two alternatives of a union take it: ${memberName(first.member)} as ${said(first.whole)}, and ${memberName(other.member)} as ${said(other.whole)}; write all of the one it is`,
        )
  }
  return at
}

/**
 * `literal`, written beside a place of `ast`, with null for each field it
 * leaves out that may hold nothing, at every depth. A field that may not is
 * refused by name, as is one the Schema does not declare and a literal no one
 * alternative of a union completes. A list written for a set is its canonical
 * list. A dictionary and a place of any value keep
 * theirs as written: a key left out of one is another value.
 */
export const completedBy = (ast: SchemaAST.AST, literal: unknown, filledIn?: FilledIn): unknown =>
  completing(false, false, filledIn)(ast, literal)

/**
 * As `completedBy`, for a literal given to a write: a key the place does not declare is left out, as
 * the read of what is stored leaves it out. The strict completion is asked first, so beside `{ x }`
 * and `{ x, y? }` a literal with a `y` is the second and loses nothing.
 */
export const writtenBy = (ast: SchemaAST.AST, literal: unknown, filledIn?: FilledIn): unknown => {
  const whole = completedBy(ast, literal, filledIn)
  return isRefusal(whole) ? completing(true, false, filledIn)(ast, literal) : whole
}

/**
 * As `writtenBy`, for a literal a step stores: at a field of a record whose tag the state holds, only
 * the step knows whether a list is a set, so there the list stays as written, as a term of it does.
 */
export const storedBy = (ast: SchemaAST.AST, literal: unknown, filledIn?: FilledIn): unknown => {
  const whole = completedBy(ast, literal, filledIn)
  return isRefusal(whole) ? completing(true, true, filledIn)(ast, literal) : whole
}
