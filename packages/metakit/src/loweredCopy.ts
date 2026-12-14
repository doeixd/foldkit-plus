/**
 * How the lowered whole check (`loweredWritten.ts`) copies a state a page
 * holds before it reads it (`stateCopy.ts`), guided by the `PortableCheck`s
 * of each place (a union's members): plain objects and arrays, a plain
 * `Option`, a `Set`, and a keyed table. A table this copy of the package
 * made is copied through its reader: only the rows it holds that the table
 * before did not, where that one is a copy a check made; any other table's
 * rows are read once as plain data and built into a new table. A `Redacted`
 * is refused: this side imports nothing of Effect and cannot read it. It
 * imports nothing of Effect.
 */
import type { Segment } from './loweredBase.js'
import { rowKey } from './loweredBase.js'
import { holds, listPlaces } from './loweredRules.js'
import { buildTable, isTable, readerOf, type TableReader } from './loweredTable.js'
import { type ListCheck, tableRead } from './loweredWrittenTable.js'
import type { KeyedTable } from './keyedTable.js'
import {
  add,
  append,
  asText,
  descriptorOf,
  filter,
  find,
  hasOwn,
  map,
  ownKeys,
  protoOf,
  scratch,
} from './platform.js'
import {
  type Copy,
  copyOf,
  type Copying,
  type Guide,
  isObject,
  made,
  NOT_MINE,
  remember,
  settled,
  isStop,
  Stop,
} from './stateCopy.js'
import type { PortableCheck } from './valueCheck.js'

type Checks = ReadonlyArray<PortableCheck>

const NONE: Checks = []

type StructCheck = Extract<PortableCheck, { readonly _tag: 'Struct' }>

/** What a check says checks a value's parts: a struct's fields, a plain `Option`'s value, a list's places, a set's element, a union's members. */
interface Parts {
  readonly struct?: StructCheck
  readonly option?: PortableCheck
  readonly list?: ListCheck
  readonly element?: PortableCheck
  readonly members?: ReadonlyArray<PortableCheck>
}

const partsOf = (check: PortableCheck): Parts => {
  switch (check._tag) {
    case 'Struct':
      return { struct: check }
    case 'Option':
      return { option: check.value }
    case 'List':
      return { list: check }
    case 'Set':
      return { element: check.element }
    case 'Union':
      return { members: check.members }
    case 'Anything':
    case 'Literals':
    case 'Number':
    case 'Text':
    case 'Tested':
      return {}
  }
}

/** `checks` with every union replaced by its members, at any depth. */
export const flat = (checks: ReadonlyArray<PortableCheck | undefined>): Checks => {
  const out = scratch<PortableCheck>()
  const visit = (check: PortableCheck | undefined): void => {
    if (check === undefined) return
    const { members } = partsOf(check)
    if (members === undefined) add(out, check)
    else for (let at = 0; at < members.length; at++) visit(members[at])
  }
  for (let at = 0; at < checks.length; at++) visit(checks[at])
  return out
}

const structs = (checks: Checks): ReadonlyArray<StructCheck> => {
  const out = scratch<StructCheck>()
  for (let at = 0; at < checks.length; at++) {
    const { struct } = partsOf(checks[at]!)
    if (struct !== undefined) add(out, struct)
  }
  return out
}

/** The plain lists (not keyed) among `checks`, or the keyed ones. */
const lists = (checks: Checks, keyed: boolean): ReadonlyArray<ListCheck> => {
  const out = scratch<ListCheck>()
  for (let at = 0; at < checks.length; at++) {
    const { list } = partsOf(checks[at]!)
    if (list !== undefined && (list.keyed !== undefined) === keyed) add(out, list)
  }
  return out
}

const field = (name: string | symbol): Segment => ({ _tag: 'Field', name })
const key = (at: unknown): Segment => ({ _tag: 'Key', key: at })

/**
 * Whether `value` or an object on its prototype chain holds `id` as its
 * own: what `id in value` answers, read by own properties and prototypes as
 * the copy reads the rest of a value, so a proxy's `has` trap never runs.
 */
const carries = (value: object, id: string): boolean => {
  for (let at: object | null = value; at !== null; at = protoOf(at)) if (hasOwn(at, id)) return true
  return false
}

/** Whether `value` carries the type id Effect's `Redacted.isRedacted` tests. */
// reads the chain: Effect's type id sits on its prototype, as `Redacted.isRedacted` reads it
const isRedacted = (value: object): boolean => carries(value, '~effect/Redacted')

/** Whether `value` carries the type id Effect's `Option.isOption` tests. */
// reads the chain: Effect's type id sits on its prototype, as `Option.isOption` reads it
const isEffectOption = (value: object): boolean => carries(value, '~effect/Option')

/** What a `Some` holds, where its only own property is its data `value`, as the Effect side reads one. */
const heldBy = (value: object): { readonly value: unknown } | undefined => {
  const keys = ownKeys(value)
  const descriptor = descriptorOf(value, 'value')
  return keys.length === 1 && descriptor !== undefined && hasOwn(descriptor, 'value')
    ? { value: descriptor.value }
    : undefined
}

const loweredGuide: Guide<Checks, Segment> = {
  fields: checks => name => {
    const parts = scratch<PortableCheck>()
    let declared = false
    let option = false
    for (let at = 0; at < checks.length; at++) {
      const { struct, option: held } = partsOf(checks[at]!)
      const found =
        struct === undefined ? undefined : find(struct.fields, each => each.name === name)
      if (found !== undefined) {
        add(parts, found.check)
        declared = true
      }
      if (held !== undefined && name === 'value') {
        add(parts, held)
        option = true
      }
    }
    // A plain `Option` is named through the value it holds.
    const segment = declared ? field(name as string) : option ? undefined : key(name)
    return { guide: flat(parts), segment }
  },
  inherited: (checks, copy) => {
    const all = structs(checks)
    for (let at = 0; at < all.length; at++) {
      const unowned = find(
        all[at]!.fields,
        each => !hasOwn(copy, each.name) && holds(copy, each.name),
      )
      if (unowned !== undefined) return field(unowned.name)
    }
    return undefined
  },
  index: (checks, at, length) =>
    flat(
      map(
        filter(lists(checks, false), list => at < list.elements.length || list.rest.length > 0),
        list => listPlaces(list.elements, list.rest, length).placeAt(at).check,
      ),
    ),
  element: checks => flat(map(checks, check => partsOf(check).element)),
  entry: () => [NONE, NONE],
  kind: (checks, value, _proto, earlier, copy, state) => {
    if (isTable(value)) return tableCopy(checks, value, earlier, copy, state)
    if (isRedacted(value))
      return new Stop<Segment>([], 'a Redacted, whose value a page cannot read')
    // An Effect `Option` (a page holds a plain one) is refused, as no copy here rebuilds one; but
    // first where what it holds is, at that place, as the Effect side names an `Option` through it.
    const held = isEffectOption(value) ? heldBy(value) : undefined
    if (held !== undefined) {
      const part = copy(loweredGuide.fields(checks, value)('value').guide, held.value, undefined)
      if (isStop(part)) return part
    }
    return NOT_MINE
  },
  indexSegment: index => ({ _tag: 'Index', index }),
  keySegment: key,
}

/**
 * A table's copy: through its reader where this copy of the package made
 * it, only the rows since `earlier` where that is a table a check copied;
 * any other table's rows read once as plain data, copied and built into a
 * new table by its key field.
 */
const tableCopy = (
  checks: Checks,
  value: KeyedTable,
  earlier: unknown,
  copy: Copy<Checks>,
  state: Copying,
): unknown => {
  const rowGuide = flat(map(lists(checks, true), list => list.rest[0]))
  const reader = readerOf(value)
  if (reader !== undefined) {
    if (isObject(earlier) && isTable(earlier) && readerOf(earlier) !== undefined) {
      const fresh = reader.since(value, earlier)
      const since =
        fresh === undefined ? undefined : sinceCopy(value, fresh, reader, rowGuide, copy)
      if (isStop(since)) return since
      if (since !== undefined) return remember(since.table, since.deep, state)
    }
    const rows = reader.rows(value)
    const copies = rowsCopy(rows, rowGuide, copy, value.keyField)
    if (isStop(copies)) return copies
    return remember(copies.same ? value : reader.rebuild(value, copies.rows), copies.deep, state)
  }
  const read = tableRead(value)
  if (read === undefined || typeof read.keyField !== 'string') {
    return new Stop<Segment>([], 'a keyed table whose rows cannot be read')
  }
  const copies = rowsCopy(read.rows(), rowGuide, copy, read.keyField)
  if (isStop(copies)) return copies
  const built = buildTable(read.keyField, copies.rows)
  if (built === 'none')
    return new Stop<Segment>(
      [],
      'a keyed table of another copy of the package, beside none of this one',
    )
  return built === undefined
    ? new Stop<Segment>([], undefined)
    : remember(built, copies.deep, state)
}

/**
 * `table` with a copy of each of the rows `fresh` names in place of its
 * original, where each copy is held under the key the table stores it at;
 * undefined where one is not (a row a write left under another key), so the
 * table is copied whole.
 */
const sinceCopy = (
  table: KeyedTable,
  fresh: ReadonlyArray<readonly [unknown, unknown]>,
  reader: TableReader,
  guide: Checks,
  copy: Copy<Checks>,
): Stop<Segment> | { readonly table: KeyedTable; readonly deep: boolean } | undefined => {
  let out = table
  let deep = true
  for (let at = 0; at < fresh.length; at++) {
    const stored = fresh[at]![0]
    const row = fresh[at]![1]
    const part = copy(guide, row, undefined)
    if (isStop<Segment>(part)) return part.under(key(stored))
    const read =
      table.structured === undefined ? rowKey(part, table.keyField) : table.structured.rowKey(part)
    if (read !== stored) return undefined
    // frozen method: a table reader is frozen, and the table module's own
    const replaced = part === row ? out : reader.replace(out, stored, part)
    if (replaced === undefined) return undefined
    out = replaced
    deep &&= settled(part)
  }
  return { table: out, deep }
}

const rowsCopy = (
  rows: ReadonlyArray<unknown>,
  guide: Checks,
  copy: Copy<Checks>,
  keyField: unknown,
):
  | Stop<Segment>
  | { readonly rows: ReadonlyArray<unknown>; readonly deep: boolean; readonly same: boolean } => {
  const out: Array<unknown> = []
  let deep = true
  let same = true
  for (let at = 0; at < rows.length; at++) {
    const row = rows[at]
    const part = copy(guide, row, undefined)
    if (isStop<Segment>(part)) {
      const stored = isObject(row) ? descriptorOf(row, asText(keyField))?.value : undefined
      return part.under(key(stored))
    }
    append(out, part)
    deep &&= settled(part)
    same &&= part === row
  }
  return { rows: out, deep, same }
}

/** A copy of `value` under `check`, or the `Stop` that refuses it; `earlier` what its place held before the step. */
export const copyChecked = (
  check: PortableCheck,
  value: unknown,
  earlier: unknown,
  state: Copying,
): unknown => copyOf(loweredGuide, flat([check]), value, earlier, state)
