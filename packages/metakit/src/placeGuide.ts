/**
 * How the value a Schema's place holds is read whole, to every depth: the
 * guide the one conversion (`logicalWalk.ts`) follows, written from the Schema
 * once. A record is read as exactly the fields it declares, one that holds
 * nothing as null, and an alternative of a union as the member that takes the
 * value. `literalGuideOf` is the same guide for a value a program writes
 * beside such a place: what is left out is filled where the place may hold
 * nothing, and refused by name where it may not.
 *
 * Unlike the guide a page is given (`passes/logicalGuide.ts`), which says
 * where Options are and is printed as data, this one asks the Schema's own
 * tests and stays in the process that made it.
 */
import { Option, Result, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { toLogicalValue } from './logicalDomain.js'
import type { Guide, GuideEntry, Guided, GuideRef } from './logicalGuide.js'
import { effectOption } from './loweredOption.js'
import { isTable, tableRows } from './loweredTable.js'
import { mayHold } from './mayHold.js'
import { MEMBERS_APART } from './nodeOrder.js'
import { isRefusal } from './nodeOps.js'
import { same } from './nodeText.js'
import { keyedListOf, positionOf } from './pathSchemaLists.js'
import { resolvePlace } from './pathSchema.js'
import {
  facts,
  hasOwn,
  isArray,
  listOf,
  ownKeys,
  protoOf,
  put,
  setItems,
  setProto,
} from './platform.js'
import type { OwnShape } from './plainOption.js'
import { canonicalMembers } from './placeMake.js'
import { seenBy, type Seen } from './placeSeen.js'
import { matchesTag, wellFormed } from './portable.js'
import { flatUnion } from './schemaUnion.js'
import { setElementOf } from './setElement.js'
import { tagsOfStructs } from './variantTags.js'
import { checkData, parse } from './wholeCheck.js'
import { classFields } from './wholeCheckForms.js'

type Chosen = ReturnType<NonNullable<GuideEntry['choose']>>
type Finish = NonNullable<GuideEntry['finish']>

const APART = 'two alternatives of a union take it and read it apart'

/** What a guide is for: a value a state holds, or one a program writes beside the place. */
type For = 'read' | 'literal'

type Entry = { -readonly [K in keyof GuideEntry]: GuideEntry[K] }

/** A Schema whose Suspends give a new Schema each time has no last entry. */
const ENTRIES = 4096

/** How well a member describes a value, the better the greater. */
type Description = 0 | 1 | 2
const NOT = 0
const PARTLY = 1
const FULLY = 2

const max = (all: ReadonlyArray<Description>): Description =>
  all.includes(FULLY) ? FULLY : all.includes(PARTLY) ? PARTLY : NOT

/** The least of them: what holds nothing is described fully. */
const min = (all: ReadonlyArray<Description>): Description =>
  all.includes(NOT) ? NOT : all.includes(PARTLY) ? PARTLY : FULLY

/** One member of a union beside a value: how to read by it, and how well it describes the value. */
interface Case {
  readonly ref: GuideRef
  readonly read: () => unknown
  readonly as: Description
}

/** What a read has seen of the value it chooses an alternative for, and how it sees the rest. */
interface View {
  readonly seen: Seen
  readonly shape: OwnShape
}

/** The alternative a part of a copy is. */
type ChooseIn = (value: object, view: View) => Chosen

const isPart = (value: unknown): value is object => typeof value === 'object' && value !== null

/** `ask` of a part of a copy, once in a read; of a scalar, each time. */
const onceOf = <A>(view: View, about: object, value: unknown, ask: () => A): A =>
  isPart(value) ? view.seen.once(about, value, ask) : ask()

/** A Schema that takes an object and says nothing of what is inside. */
const declaresNothing = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast) || SchemaAST.isObjectKeyword(ast)

/** What a literal written for `member` is: a list, a record, or either where it declares neither. */
const kindOf = (member: SchemaAST.AST): 'list' | 'record' | 'any' =>
  declaresNothing(member)
    ? 'any'
    : SchemaAST.isArrays(member) ||
        Option.isSome(setElementOf(member)) ||
        Option.isSome(keyedListOf(member))
      ? 'list'
      : 'record'

/** The rows of a list, as an array or as the table a keyed one is held in. */
const listed = (value: object): ReadonlyArray<unknown> | undefined =>
  isArray(value) ? value : isTable(value) ? tableRows(value) : undefined

/** The members of a set as a state holds it. */
const membersOf = (value: object): ReadonlyArray<unknown> | undefined =>
  protoOf(value) === setProto ? listOf(setItems(value)) : undefined

const said = (value: unknown): string => JSON.stringify(value) ?? String(value)

/** The types of one key, for each key a record's guide was asked for. */
interface Declared {
  /** The declared fields, as well-formed text. */
  readonly names: ReadonlySet<string>
  readonly refAt: (key: string) => GuideRef | undefined
  readonly mayMiss: (name: string) => boolean
}

/** Whether a value of `ast`, a member of no union, may be an object: no other is read by a guide. */
const mayBeObject = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isObjects(ast) ||
  SchemaAST.isArrays(ast) ||
  SchemaAST.isDeclaration(ast) ||
  SchemaAST.isUnknown(ast) ||
  SchemaAST.isAny(ast) ||
  SchemaAST.isObjectKeyword(ast)

/** A record as its Schema declares it: each field, null where it holds nothing, and no other key. */
const onlyDeclared =
  ({ names, refAt }: Declared): Finish =>
  record => {
    const held = ownKeys(record)
    const extra = new Set(
      held.filter(key => typeof key === 'string' && !takes({ names, refAt }, key)),
    )
    const missing = [...names].filter(name => !hasOwn(record, name))
    if (extra.size === 0 && missing.length === 0) return record
    const out: Record<PropertyKey, unknown> = {}
    for (const key of held) if (!extra.has(key)) put(out, key, Reflect.get(record, key))
    for (const name of missing) put(out, name, null)
    return out
  }

const takes = ({ names, refAt }: Pick<Declared, 'names' | 'refAt'>, key: string): boolean =>
  names.has(key) || refAt(key) !== undefined

/** A literal with null for each field it leaves out that may hold nothing. */
const filled =
  (declared: Declared): Finish =>
  record => {
    for (const key of ownKeys(record))
      if (typeof key === 'string' && !takes(declared, key))
        return `it has "${key}", which its Schema does not declare`
    for (const name of declared.names)
      if (!hasOwn(record, name) && !declared.mayMiss(name))
        return `it leaves out "${name}", which may not hold nothing`
    return onlyDeclared(declared)(record)
  }

const guideOf = (root: SchemaAST.AST, purpose: For): Guided => {
  const guide: Array<Entry> = []
  const known = new Map<SchemaAST.AST, GuideRef>()
  const refused = new Map<string, GuideRef>()

  /** Each member's check, a question of its own beside the member's description. */
  const checks = new Map<SchemaAST.AST, { readonly type: SchemaAST.AST }>()
  const passes = (member: SchemaAST.AST, value: unknown, view: View): boolean => {
    const check = checks.get(member) ?? { type: SchemaAST.toType(member) }
    checks.set(member, check)
    return onceOf(view, check, value, () => Result.isSuccess(checkData(check.type, value)))
  }

  /** What a value of `ast` may be, its Suspends and unions opened; for a literal, an Option is what it holds. */
  const alternatives = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
    flatUnion(ast).flatMap(member =>
      purpose === 'read'
        ? [member]
        : Option.match(optionInner(member), { onNone: () => [member], onSome: alternatives }),
    )

  const refOf = (ast: SchemaAST.AST): GuideRef => {
    const written = known.get(ast)
    if (written !== undefined) return written
    const members = alternatives(ast).filter(mayBeObject)
    const only = members[0]
    if (only === undefined) {
      known.set(ast, null)
      return null
    }
    if (members.length === 1 && only !== ast) {
      const ref = refOf(only)
      known.set(ast, ref)
      return ref
    }
    if (guide.length >= ENTRIES)
      throw new Error('[metakit] a Schema that never ends has no reading')
    const entry: Entry = { of: only !== undefined && members.length === 1 ? only : ast }
    const at = guide.length
    guide.push(entry)
    known.set(ast, at)
    if (members.length === 1) describe(entry, only)
    else {
      const choose = purpose === 'read' ? takenBy(members) : completedBy(members)
      // A literal is plain data, and a list in it may stand for a set: it is copied as what it is.
      const type = purpose === 'read' ? SchemaAST.toType(ast) : SchemaAST.unknown
      entry.choose = (value, shape) => {
        const view = { seen: seenBy(shape), shape }
        const copy = view.seen.copyOf(type, value)
        return typeof copy === 'string'
          ? copy
          : view.seen.once(entry, copy, () => choose(copy, view))
      }
    }
    return at
  }

  /** A place no path is built through: its scalars have one reading, and all else is refused with the path's reason. */
  const refusing = (detail: string): GuideRef => {
    const known = refused.get(detail)
    if (known !== undefined) return known
    const at = guide.length
    guide.push({ choose: () => detail })
    refused.set(detail, at)
    return at
  }

  const describe = (entry: Entry, member: SchemaAST.AST): void => {
    const held = optionInner(member)
    if (Option.isSome(held)) {
      entry.option = refOf(held.value)
      return
    }
    const element = setElementOf(member)
    if (Option.isSome(element)) {
      entry.each = refOf(element.value)
      // A literal lists a set's members in any order.
      if (purpose === 'literal')
        entry.finish = list => (isArray(list) && canonicalMembers(list)) || MEMBERS_APART
      return
    }
    const list = Option.match(keyedListOf(member), {
      onNone: () => member,
      onSome: keyed => keyed.list,
    })
    if (SchemaAST.isArrays(list)) {
      describeList(entry, list)
      return
    }
    const fields = Option.filter(classFields(member), SchemaAST.isObjects)
    if (Option.isSome(fields) && purpose === 'read') {
      const type = SchemaAST.toType(member)
      const own = {}
      // Effect's check of a class asks whether the value is an instance, and its fields are read by their own guides.
      entry.admits = (value, shape) => {
        const seen = seenBy(shape)
        const copy = seen.copyOf(type, value)
        return (
          typeof copy !== 'string' &&
          seen.once(own, copy, () => Result.isSuccess(parse(type, copy)))
        )
      }
    }
    const record = Option.getOrElse(fields, () => member)
    if (SchemaAST.isObjects(record)) describeRecord(entry, record)
  }

  const describeList = (entry: Entry, list: SchemaAST.Arrays): void => {
    // What a row of a keyed list is, whatever its position.
    const each = positionOf(list, Infinity, list.elements.length)
    entry.each = Option.match(each, { onNone: () => null, onSome: refOf })
    entry.child = (owner, key) =>
      Option.getOrUndefined(
        Option.map(positionOf(list, isArray(owner) ? owner.length : Infinity, Number(key)), refOf),
      )
  }

  const declaredBy = (record: SchemaAST.Objects): Declared => {
    const fields = new Map<string, SchemaAST.AST>()
    for (const { name, type } of record.propertySignatures)
      if (typeof name === 'string') fields.set(name, type)
    const byText = new Map([...fields].map(([name, type]) => [wellFormed(name), type] as const))
    const refs = new Map<string, GuideRef | undefined>()
    return {
      names: new Set(byText.keys()),
      mayMiss: name =>
        Option.exists(Option.fromUndefinedOr(byText.get(name)), type => mayHold(type).noValue),
      refAt: key => {
        if (refs.has(key)) return refs.get(key)
        const place = resolvePlace(record, [key])
        const ref =
          place.kind === 'described'
            ? refOf(place.raw)
            : place.kind === 'unsupported'
              ? refusing(place.detail)
              : undefined
        // A dictionary's keys are the caller's, and many.
        if (fields.has(key)) refs.set(key, ref)
        return ref
      },
    }
  }

  const describeRecord = (entry: Entry, record: SchemaAST.Objects): void => {
    const declared = declaredBy(record)
    entry.child = (_, key) => declared.refAt(key)
    const finish = purpose === 'read' ? onlyDeclared(declared) : filled(declared)
    entry.finish = made =>
      isArray(made) ? 'it is a list, where its Schema declares a record' : finish(made)
  }

  /**
   * How well a member of a union describes a value it takes: fully, admitting
   * more than it declares at some depth, or not at all.
   */
  const describes = (ast: SchemaAST.AST, value: unknown, view: View): Description => {
    if (purpose === 'literal' && value === null) return mayHold(ast).noValue ? FULLY : NOT
    const members = alternatives(ast)
    return max(
      members.map(member =>
        // A union above took the value by one member, and that says nothing of the others here.
        members.length > 1 && purpose === 'read' && !passes(member, value, view)
          ? NOT
          : isPart(value)
            ? describesInside(member, value, view)
            : passes(member, value, view)
              ? FULLY
              : NOT,
      ),
    )
  }

  const describesInside = (member: SchemaAST.AST, value: object, view: View): Description =>
    view.seen.once(member, value, () => describing(member, value, view))

  const describing = (member: SchemaAST.AST, value: object, view: View): Description => {
    const held = optionInner(member)
    if (Option.isSome(held)) {
      const option = effectOption(value)
      if (option === undefined || option.read === 'accessor') return NOT
      return option.read === 'none' ? FULLY : describes(held.value, option.held, view)
    }
    const element = setElementOf(member)
    if (Option.isSome(element)) {
      const items = purpose === 'literal' ? listed(value) : membersOf(value)
      return items === undefined
        ? NOT
        : min(items.map(item => describes(element.value, item, view)))
    }
    const list = Option.match(keyedListOf(member), {
      onNone: () => member,
      onSome: keyed => keyed.list,
    })
    if (SchemaAST.isArrays(list)) {
      const items = listed(value)
      if (items === undefined) return NOT
      return min(
        items.map((item, at) =>
          Option.match(positionOf(list, items.length, at), {
            onNone: () => NOT,
            onSome: type => describes(type, item, view),
          }),
        ),
      )
    }
    const record = Option.getOrElse(classFields(member), () => member)
    if (!SchemaAST.isObjects(record))
      return passes(member, value, view) ? (declaresNothing(member) ? PARTLY : FULLY) : NOT
    return min(
      Object.entries(value).map(([key, inside]) => {
        const place = resolvePlace(record, [key])
        return place.kind === 'described' ? describes(place.raw, inside, view) : PARTLY
      }),
    )
  }

  /**
   * The one member that takes a stored value. Members that describe all it
   * holds go before those that admit it with more than they declare, and those
   * left must read it alike.
   */
  const takenBy = (members: ReadonlyArray<SchemaAST.AST>): ChooseIn => {
    const cases = members.map(member => ({ member, ref: refOf(member) }))
    return (value, view) =>
      agreed(
        cases.map(({ member, ref }) => ({
          ref,
          read: () => readAt(ref, value, view),
          as: passes(member, value, view) ? describesInside(member, value, view) : NOT,
        })),
      )
  }

  /**
   * The member a literal is of: by its tag, else any that describes what it
   * completes it to, where all of them complete it alike. The better
   * description does not win here: beside a struct and `Unknown`, a literal
   * without one of the struct's fields may mean the record as written.
   */
  const completedBy = (members: ReadonlyArray<SchemaAST.AST>): ChooseIn => {
    const cases = members.map(member => ({ ref: refOf(member), member, holds: kindOf(member) }))
    const records = members.filter(member => kindOf(member) === 'record')
    const tagged = tagsOfStructs(records.filter(SchemaAST.isObjects))
    return (value, view) => {
      const kind = isArray(value) ? 'list' : 'record'
      const able = cases.filter(({ holds }) => holds === kind || holds === 'any')
      if (kind === 'record' && Option.isSome(tagged) && able.length === records.length) {
        const { tag, tags } = tagged.value
        const written = hasOwn(value, tag) ? Reflect.get(value, tag) : undefined
        const at = tags.findIndex(each => matchesTag(each, written))
        return at < 0 ? `no alternative has the "${tag}" ${said(written)}` : refOf(records[at]!)
      }
      if (able.length === 1) return able[0]!.ref
      return agreed(
        able.map(({ ref, member }) => {
          const read = readAt(ref, value, view)
          const taken = completes(member, read, view)
          return { ref, read: () => read, as: taken ? FULLY : NOT }
        }),
      )
    }
  }

  const completes = (member: SchemaAST.AST, read: unknown, view: View): boolean =>
    !isRefusal(read) && isPart(read) && describesInside(member, read, view) !== NOT

  const readAt = (at: GuideRef, value: object, { seen, shape }: View): unknown => {
    const read = () =>
      toLogicalValue(value, 'path', { guide: { guide, at }, allowNonFinite: true, shape })
    return typeof at === 'number' ? seen.once(readsAt(at), value, read) : read()
  }

  /** The question what a value reads as by one entry, apart from which alternative it is. */
  const reads = new Map<number, object>()
  const readsAt = (at: number): object => {
    const known = reads.get(at) ?? {}
    reads.set(at, known)
    return known
  }

  /** The one to read by, of those that describe the value best, where they read it alike. */
  const agreed = (cases: ReadonlyArray<Case>): Chosen => {
    const best = max(cases.map(({ as }) => as))
    if (best === NOT) return 'no alternative of the union takes it'
    const [first, ...others] = cases.filter(({ as }) => as === best)
    if (others.length === 0) return first!.ref
    const read = first!.read()
    if (isRefusal(read)) return APART
    for (const other of others) {
      const also = other.read()
      if (isRefusal(also)) return APART
      if (!same(read, also))
        // A program's own literal may be shown; what a state holds may not.
        return purpose === 'read'
          ? APART
          : `two alternatives of a union take it, one as ${said(read)} and one as ${said(also)}: write all of the one it is`
    }
    return first!.ref
  }

  return { guide: guide satisfies Guide, at: refOf(root) }
}

const kept = (purpose: For): ((ast: SchemaAST.AST) => Guided) => {
  const made = facts<SchemaAST.AST, Guided>() // state: each Schema's guide, made once; each dies with its node
  return ast => {
    const known = made.get(ast)
    if (known !== undefined) return known
    const guided = guideOf(ast, purpose)
    made.set(ast, guided)
    return guided
  }
}

/** How a value held at a place of `ast` is read whole. */
export const readGuideOf = /* @__PURE__ */ kept('read')

/** How a literal written beside a place of `ast` is completed. */
export const literalGuideOf = /* @__PURE__ */ kept('literal')
