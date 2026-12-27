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
import { at, readTerm, type Segment, type SetsRead } from './loweredBase.js'
import type { OwnShape } from './plainOption.js'
import type { HeldRead } from './nodeTree.js'
import { openRead } from './loweredScreen.js'
import { Refusal, isRefusal } from './loweredRefusal.js'
import { isEffectRedacted } from './effectValue.js'
import { effectOption, stepsIntoOption } from './loweredOption.js'
import { UNDECLARED_OPTION } from './portable.js'
import { holds, listPlaces } from './loweredRules.js'
import { buildTable, claimsTable, isTable, readerOf, type TableReader } from './loweredTable.js'
import { keyReader, type ListCheck, tableRead } from './loweredWrittenTable.js'
import type { KeyedTable } from './keyedTable.js'
import {
  add,
  append,
  arrayProto,
  asText,
  create,
  descriptorOf,
  filter,
  find,
  hasOwn,
  map,
  objectProto,
  ownKeys,
  put,
  scratch,
} from './platform.js'
import {
  type Copy,
  copyOf,
  type Copying,
  fieldOnce,
  type Guide,
  isObject,
  keep,
  made,
  NOT_MINE,
  ours,
  reading,
  remember,
  settled,
  isStop,
  Stop,
} from './stateCopy.js'
import type { PortableCheck } from './valueCheck.js'
import { copyRead, leafStop, listRead, onTheWay, type Place } from './readOnce.js'

type Checks = ArrayLike<PortableCheck>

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
export const flat = (checks: ArrayLike<PortableCheck | undefined>): Checks => {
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

const structs = (checks: Checks): ArrayLike<StructCheck> => {
  const out = scratch<StructCheck>()
  for (let at = 0; at < checks.length; at++) {
    const { struct } = partsOf(checks[at]!)
    if (struct !== undefined) add(out, struct)
  }
  return out
}

/** The plain lists (not keyed) among `checks`, or the keyed ones. */
const lists = (checks: Checks, keyed: boolean): ArrayLike<ListCheck> => {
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
 * Effect's `Option`, as a host that imports Effect hands it to a step's
 * copy: the prototypes of its `Some` and its `None`, read off `Option.some(0)`
 * and `Option.none()`. A copy given them knows an Effect `Option` by those
 * prototypes, never by what the value says of itself, and rebuilds one as
 * the step's own copy does; a page that runs a printed module has none, so
 * it refuses one and holds the plain form only.
 */
export interface EffectOptions {
  readonly someProto: object
  readonly noneProto: object
}

/** How a copy reads a state: as a page does, or as a host that hands it Effect's `Option`. */
export type CopyGuide = Guide<Checks, Segment>

/** An Effect `Option` of exactly the prototypes `effect` gives, rebuilt: a `None`, or a `Some` of a copy of what it holds. */
const optionCopy = (
  effect: EffectOptions,
  checks: Checks,
  value: object,
  proto: object,
  copy: Copy<Checks>,
  state: Copying,
): unknown => {
  const keys = ownKeys(value)
  if (proto === effect.noneProto) {
    if (keys.length !== 0) return new Stop<Segment>([], undefined)
    return ours.has(value) ? value : keep(create(proto), true, state)
  }
  const held = keys.length === 1 && keys[0] === 'value' ? descriptorOf(value, 'value') : undefined
  if (held === undefined) return new Stop<Segment>([], undefined)
  if (!hasOwn(held, 'value'))
    return new Stop<Segment>([], 'an Option whose tag or value is an accessor')
  // An `Option` is named through the value it holds.
  const part = copy(pageGuide.fields(checks, value)('value').guide, held.value, undefined)
  if (isStop(part)) return part
  if (ours.has(value) && part === held.value) return value
  // Defined, not assigned: no setter a caller adds to `Object.prototype` runs.
  const out: object = create(proto)
  put(out, 'value', part)
  return keep(out, settled(part), state)
}

/** The copy's guide where a host hands it Effect's `Option` (`effect`); a page's where it hands none. */
export const copyGuide = (effect: EffectOptions | undefined): CopyGuide =>
  effect === undefined
    ? pageGuide
    : {
        fields: pageGuide.fields,
        inherited: pageGuide.inherited,
        index: pageGuide.index,
        element: pageGuide.element,
        entry: pageGuide.entry,
        indexSegment: pageGuide.indexSegment,
        keySegment: pageGuide.keySegment,
        kind: (checks, value, proto, earlier, copy, state) =>
          proto !== null && (proto === effect.someProto || proto === effect.noneProto)
            ? optionCopy(effect, checks, value, proto, copy, state)
            : pageGuide.kind(checks, value, proto, earlier, copy, state),
      }

const pageGuide: Guide<Checks, Segment> = {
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
  kind: (checks, value, proto, earlier, copy, state) => {
    // Plain objects and arrays are never keyed tables, Effect Redacted, or Effect Option instances; avoid descriptor probes on them.
    if (proto === objectProto || proto === null || proto === arrayProto) return NOT_MINE
    if (claimsTable(value)) return tableCopy(checks, value, earlier, copy, state)
    if (isEffectRedacted(value))
      return new Stop<Segment>([], 'a Redacted, whose value a page cannot read')
    // An Effect `Option` no host's prototypes name (a page holds a plain one) is refused; but
    // first where what it holds is, at that place, as the Effect side names an `Option` through it.
    const option = effectOption(value)
    if (option?.read === 'accessor')
      return new Stop<Segment>([], 'an Option whose tag or value is an accessor')
    if (option?.read === 'some') {
      const part = copy(pageGuide.fields(checks, value)('value').guide, option.held, undefined)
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
  value: object,
  earlier: unknown,
  copy: Copy<Checks>,
  state: Copying,
): unknown => {
  const rowGuide = flat(map(lists(checks, true), list => list.rest[0]))
  const reader = readerOf(value)
  if (reader !== undefined && isTable(value)) {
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
  fresh: ArrayLike<readonly [unknown, unknown]>,
  reader: TableReader,
  guide: Checks,
  copy: Copy<Checks>,
): Stop<Segment> | { readonly table: KeyedTable; readonly deep: boolean } | undefined => {
  const keyOf = keyReader(
    table.keyField,
    table.structured !== undefined || reader.kind === 'selector',
    { table, reader },
  )
  if (keyOf === undefined) return undefined
  let out = table
  let deep = true
  for (let at = 0; at < fresh.length; at++) {
    const stored = fresh[at]![0]
    const row = fresh[at]![1]
    const part = copy(guide, row, undefined)
    if (isStop<Segment>(part)) return part.under(key(stored))
    if (keyOf(part) !== stored) return undefined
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
  guide: CopyGuide = pageGuide,
): unknown => copyOf(guide, flat([check]), value, earlier, state)

/** How a compiled expression reads its environment, once (`reads`). */
export interface EnvReads {
  /** Reuse descriptors already read during this evaluation. */
  readonly shape?: OwnShape | undefined
  /** The environment a read starts from: the caller's plain record, or any other value walked once. */
  readonly root: unknown
  /** One segment of a read, `from` at `key`, or null where it holds none. */
  readonly at: (from: unknown, key: string) => unknown
  /** The value a read ends at, walked once: the caller's own where it is plain data. */
  readonly end: (value: unknown) => unknown
  /** Read the opened leaf through the descriptors the walk already saw. */
  readonly term: (value: unknown, sets?: SetsRead) => unknown
  /** Interpret a path position through the same descriptors as the walk. */
  readonly open: (value: unknown, form: HeldRead) => unknown
  /** The list a fold takes its rows from, read by its positions, its rows left to the fold. */
  readonly list: (value: unknown) => unknown
}

/**
 * The reads of one evaluation of a compiled expression over `env`, as
 * evaluation reads its environment (`readOnce.ts`): each own property on a
 * path read once by its descriptor, so an accessor is refused unrun; any
 * other object on the way and each value a read ends at walked once, and
 * given back as the caller's own where it is plain data. A part no walk
 * reads throws the `unsupported` refusal evaluation gives.
 */
export const reads = (env: unknown): EnvReads => {
  const state = reading()
  const whole = (value: unknown): unknown => {
    const copy = copyRead(value, state)
    if (isStop<Place>(copy)) throw unreadable(copy)
    const stop = leafStop(copy, state)
    if (stop !== undefined) throw unreadable(stop)
    return copy
  }
  const field = (owner: object, key: PropertyKey): unknown => {
    const read = fieldOnce<Place>(owner, key, state)
    if (isStop<Place>(read)) throw unreadable(read)
    return read === undefined ? undefined : read.value
  }
  const walked = (value: unknown): unknown => {
    const held = onTheWay(value, state)
    if (isStop<Place>(held)) throw unreadable(held)
    return held
  }
  return {
    root: walked(env),
    shape: state.reads?.shape,
    at: (from, key) => {
      const held = walked(from)
      if (!isObject(held)) return null
      if (isTable(held)) return at(held, key)
      if (stepsIntoOption(held)) throw new Refusal('unsupported', 'path', UNDECLARED_OPTION)
      const value = field(held, key)
      return value === undefined ? null : walked(value)
    },
    end: whole,
    term: (value, sets) => readTerm(value, sets, state.reads?.shape),
    open: (value, form) => {
      try {
        return openRead(value, form, state.reads?.shape)
      } catch (error) {
        if (isRefusal(error)) throw error
        throw new Refusal('unsupported', 'path', 'a value whose reading throws')
      }
    },
    list: value => {
      const read = listRead(value, state)
      if (isStop<Place>(read)) throw unreadable(read)
      return read
    },
  }
}

const unreadable = (stop: Stop<Place>): Refusal =>
  new Refusal(
    'unsupported',
    'path',
    stop.kind ?? 'an accessor or a property no decoded value holds, which no reader runs',
  )
