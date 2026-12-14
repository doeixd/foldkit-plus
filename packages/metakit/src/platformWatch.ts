/**
 * Whether the platform a check ran on is the one MetaKit loaded on. Effect's
 * parse, MetaKit's filters and its evaluator call built-ins as they find
 * them; a proxy's trap read while a state is copied could replace one and
 * make the check after the copy answer wrongly. No caller's code runs once
 * the copy is made (a check reads MetaKit's copy, and the copy calls only
 * built-ins `platform.ts` captured), so a built-in a trap replaced is still
 * replaced when the check ends.
 *
 * Each check is a frame: `watchStart` reads the fingerprint (`watched`, each
 * built-in such a check calls, by identity), and `watchEnd` reads it again
 * and names the first built-in that differs, which refuses the check. A
 * frame that began on a platform other than the one MetaKit loaded on (a
 * polyfill installed since, or the program's own replacement) is not
 * refused, but nothing it checks is trusted after it: what a frame records
 * as checked (`trustMarks`) is undone when it ends, unless it began and
 * ended on the platform as it was at load; outside every frame, a record is
 * kept only where the platform is that one at the moment it is made. It
 * imports only `platform.ts`.
 */
import {
  arrayProto,
  descriptorOf,
  freeze,
  mapProto,
  marks,
  type Marks,
  protoOf,
  scratch,
  setProto,
} from './platform.js'

/** What an entry held at load where the host has no such property. */
const ABSENT: unique symbol = Symbol('absent')

const owners = scratch<object>()
const keys = scratch<PropertyKey>()
/** Whether the entry is an accessor, compared by its getter. */
const getters = scratch<boolean>()
const loaded = scratch<unknown>()
const names = scratch<string>()

/** The entry's value as the platform holds it now, read by its descriptor so no getter runs. */
const now = (at: number): unknown => {
  const found = descriptorOf(owners[at]!, keys[at]!)
  return found === undefined ? ABSENT : getters[at] ? found.get : found.value
}

/**
 * The built-ins a check calls once its copy is made, found by calling every
 * check over a state of every kind with each built-in of the platform wrapped
 * to count its calls (`test/platform-watch.test.ts`, which fails where a
 * check calls one this list lacks), with `Function.prototype`'s `call`,
 * `apply` and `bind`. `Object.prototype` holding no `value` or `get` comes
 * first: past it, reading a descriptor's `value` or `get` runs no getter.
 */
// Each line runs once, at load, so it reads the platform as it was then.
const watched = (): ReadonlyArray<Entry> => [
  ['Object.prototype', Object.prototype, ['value', 'get']], // at load
  ['globalThis', globalThis, ['globalThis', 'Object', 'Array', 'Number', 'String', 'BigInt']],
  ['globalThis', globalThis, ['Date', 'JSON', 'Math', 'Map', 'Set', 'WeakMap', 'Reflect']],
  ['Function.prototype', Function.prototype, ['call', 'apply', 'bind']], // at load
  ['Object', Object, ['assign', 'create', 'defineProperty', 'entries', 'freeze', 'fromEntries']],
  ['Object', Object, ['getOwnPropertySymbols', 'getPrototypeOf', 'hasOwn', 'is', 'keys']],
  ['Object', Object, ['setPrototypeOf']],
  ['Reflect', Reflect, ['get']],
  ['Array', Array, ['from', 'isArray'], [Symbol.species]], // at load
  ['Array.prototype', arrayProto, ['every', 'filter', 'find', 'findIndex', 'flatMap', 'includes']],
  ['Array.prototype', arrayProto, ['join', 'map', 'pop', 'push', 'reduce', 'slice', 'some']],
  ['Array.prototype', arrayProto, ['sort', Symbol.iterator]], // at load
  ['%ArrayIteratorPrototype%', protoOf([][Symbol.iterator]()), ['next']], // at load
  ['Number', Number, ['isFinite', 'isInteger', 'isNaN', 'isSafeInteger']],
  ['Math', Math, ['abs', 'floor', 'max']],
  ['JSON', JSON, ['stringify']],
  ['String.prototype', String.prototype, ['codePointAt', 'endsWith', 'includes']], // at load
  ['String.prototype', String.prototype, ['isWellFormed', 'replace', 'startsWith']], // at load
  ['String.prototype', String.prototype, ['toLowerCase', 'toUpperCase', Symbol.iterator]], // at load
  ['%StringIteratorPrototype%', protoOf(''[Symbol.iterator]()), ['next']], // at load
  ['RegExp.prototype', RegExp.prototype, ['exec', 'test', Symbol.replace]], // at load
  ['RegExp.prototype', RegExp.prototype, [], ['dotAll', 'flags', 'global', 'hasIndices']], // at load
  ['RegExp.prototype', RegExp.prototype, [], ['ignoreCase', 'multiline', 'sticky']], // at load
  ['RegExp.prototype', RegExp.prototype, [], ['unicode', 'unicodeSets']], // at load
  ['Date.prototype', Date.prototype, ['getTime']], // at load
  ['Map.prototype', mapProto, ['entries', 'forEach', 'get', 'has', 'set'], ['size']],
  ['Map.prototype', mapProto, [Symbol.iterator]], // at load
  ['%MapIteratorPrototype%', protoOf(new Map().entries()), ['next']],
  ['Set.prototype', setProto, ['add', 'delete', 'has', Symbol.iterator]], // at load
  ['%SetIteratorPrototype%', protoOf(new Set().values()), ['next']],
  ['WeakMap.prototype', WeakMap.prototype, ['get', 'has', 'set']], // at load
  ['%GeneratorPrototype%', protoOf(protoOf((function* () {})())), ['next']],
]

/** An owner's name, the owner, the keys of its data properties and those of its accessors. */
type Entry = readonly [string, object, ReadonlyArray<PropertyKey>, ReadonlyArray<PropertyKey>?]

const enter = (owner: string, holder: object, key: PropertyKey, getter: boolean): void => {
  const at = names.length
  owners[at] = holder
  keys[at] = key
  getters[at] = getter
  names[at] = typeof key === 'symbol' ? `${owner}[${key.description}]` : `${owner}.${key}` // at load
  loaded[at] = now(at)
}

const list = watched()
for (let each = 0; each < list.length; each++) {
  const entry = list[each]!
  const accessors = entry[3] ?? []
  for (let at = 0; at < entry[2].length; at++) enter(entry[0], entry[1], entry[2][at]!, false)
  for (let at = 0; at < accessors.length; at++) enter(entry[0], entry[1], accessors[at]!, true)
}

/** The first entry whose value differs from `expected`'s; -1 where none does. */
const changedFrom = (expected: ArrayLike<unknown>): number => {
  for (let at = 0, count = names.length; at < count; at++) if (now(at) !== expected[at]) return at
  return -1
}

const snapshot = (): ArrayLike<unknown> => {
  const out = scratch<unknown>()
  for (let at = 0, count = names.length; at < count; at++) out[at] = now(at)
  return out
}

// state: the open frames, innermost last: whether each began on the platform as loaded, what it
// began on where not, and how long the journal was when it began.
let depth = 0
const began = scratch<boolean>()
const beganOn = scratch<ArrayLike<unknown> | undefined>()
const journalAt = scratch<number>()
// state: what open frames recorded as trusted, each undone where its frame ends on a changed platform.
let journalLength = 0
const journalMarks = scratch<Marks>()
const journalValues = scratch<object>()

/** Begins a check's frame; `watchEnd` with what it gives ends it. */
export const watchStart = (): number => {
  const intact = changedFrom(loaded) === -1
  began[depth] = intact
  beganOn[depth] = intact ? undefined : snapshot()
  journalAt[depth] = journalLength
  return depth++
}

/**
 * Ends the frame `frame` began (and any it left open): the name of the
 * first built-in replaced since it began, or undefined. Where one was, or
 * where the frame began on a platform other than the one MetaKit loaded
 * on, what it recorded as trusted is undone.
 */
export const watchEnd = (frame: number): string | undefined => {
  depth = frame
  const intact = began[frame]!
  const changed = changedFrom(beganOn[frame] ?? loaded)
  beganOn[frame] = undefined
  if (changed !== -1 || !intact) {
    for (let at = journalAt[frame]!; at < journalLength; at++) {
      const undone: Marks = journalMarks[at]!
      undone.delete(journalValues[at]!)
    }
    journalLength = journalAt[frame]!
  }
  if (depth === 0) {
    // Let what the frames recorded go: each mark is kept by its own set now.
    for (let at = 0; at < journalLength; at++) {
      journalMarks[at] = undefined as never
      journalValues[at] = undefined as never
    }
    journalLength = 0
  }
  return changed === -1 ? undefined : names[changed]
}

/**
 * Values recorded as ones a later step may take as checked: a record is kept
 * only on the platform as MetaKit loaded on, and undone where the frame it
 * was made in ends on a changed one.
 */
export const trustMarks = (): Marks => {
  const held = marks()
  return freeze({
    has: held.has,
    add: (value: object) => {
      if (depth === 0) {
        if (changedFrom(loaded) === -1) held.add(value)
        return
      }
      if (held.has(value)) return
      held.add(value)
      journalMarks[journalLength] = held
      journalValues[journalLength] = value
      journalLength++
    },
    delete: held.delete,
  })
}
