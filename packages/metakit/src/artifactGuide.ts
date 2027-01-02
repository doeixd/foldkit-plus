/**
 * What an artifact's `value.as` may carry as the guide of a place
 * (`logicalGuide.ts`), asked where one is written and where one is read. The
 * guide is the term's own meaning, so nothing else says what is wrong with
 * it, and it may come from a stranger: every entry, reference and check is
 * asked here before a term holds it.
 */
import type { PlaceEntry } from './logicalGuide.js'
import { isPlainObject } from './platform.js'

/** The most entries one guide may have. */
const ENTRIES = 512

/** The most places in one pattern that take any text: each one more multiplies the work of a text it refuses. */
const WILDS = 3

/**
 * A pattern as the key of a record is written (`placeGuideData.ts`): plain
 * text with places for any other. A pattern of another shape may take longer
 * than any reader waits for, and nothing here can tell which do.
 */
const KEY_PATTERN = /^\^(?:\\[\\^$.*+?()[\]{}|/]|[^\\^$.*+?()[\]{}|/]|\[\\s\\S\]\*)*\$$/

type Fields = Readonly<Record<string, unknown>>

/** Whether `value` is a record that holds each of `keys` and nothing else. */
const holds = (value: unknown, keys: ReadonlyArray<string>): value is Fields =>
  isPlainObject(value) &&
  keys.every(key => Object.hasOwn(value, key)) &&
  Reflect.ownKeys(value).every(key => typeof key === 'string' && keys.includes(key))

const all = (value: unknown, is: (each: unknown) => boolean): value is ReadonlyArray<unknown> =>
  Array.isArray(value) && value.every(is)

const isScalar = (value: unknown): boolean =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value)

const isLength = (value: unknown): boolean => Number.isSafeInteger(value) && Number(value) >= 0

const isRule = (rule: unknown): boolean => {
  if (!isPlainObject(rule)) return false
  // tag-check: open, a rule as a stranger wrote it: any other tag is refused below
  switch (rule['_tag']) {
    case 'Finite':
    case 'Int':
    case 'NoNul':
      return holds(rule, ['_tag'])
    case 'Min':
    case 'Max':
      return (
        holds(rule, ['_tag', 'bound', 'exclusive']) &&
        typeof rule['bound'] === 'number' &&
        typeof rule['exclusive'] === 'boolean'
      )
    case 'MinLength':
    case 'MaxLength':
      return holds(rule, ['_tag', 'length']) && isLength(rule['length'])
    case 'Pattern':
      return (
        holds(rule, ['_tag', 'source', 'flags']) &&
        rule['flags'] === '' &&
        typeof rule['source'] === 'string' &&
        KEY_PATTERN.test(rule['source']) &&
        rule['source'].split('[\\s\\S]*').length - 1 <= WILDS
      )
    default:
      return false
  }
}

/** Whether `check` is one of a value read once: no set, keyed list or function is in it. */
const isCheck = (check: unknown): boolean => {
  if (!isPlainObject(check)) return false
  // tag-check: open, a check as a stranger wrote it: any other tag is refused below
  switch (check['_tag']) {
    case 'Anything':
      return holds(check, ['_tag'])
    case 'Literals':
      return holds(check, ['_tag', 'values']) && all(check['values'], isScalar)
    case 'Number':
    case 'Text':
      return holds(check, ['_tag', 'rules']) && all(check['rules'], isRule)
    case 'Struct':
      return (
        holds(check, ['_tag', 'fields']) &&
        all(
          check['fields'],
          field =>
            holds(field, ['name', 'check', 'optional']) &&
            typeof field['name'] === 'string' &&
            field['optional'] === false &&
            isCheck(field['check']),
        )
      )
    case 'List':
      return (
        holds(check, ['_tag', 'elements', 'rest', 'rules']) &&
        all(
          check['elements'],
          element =>
            holds(element, ['check', 'optional']) &&
            typeof element['optional'] === 'boolean' &&
            isCheck(element['check']),
        ) &&
        all(check['rest'], isCheck) &&
        all(check['rules'], isRule)
      )
    case 'Option':
      return holds(check, ['_tag', 'value']) && isCheck(check['value'])
    case 'Union':
      return holds(check, ['_tag', 'members']) && all(check['members'], isCheck)
    default:
      return false
  }
}

const isPair = (value: unknown): value is readonly [unknown, unknown] =>
  Array.isArray(value) && value.length === 2

/** Whether no two of `names` are one: a reader takes the first, so a second would say what is never asked. */
const areDistinct = (names: ReadonlyArray<unknown>): boolean => new Set(names).size === names.length

const isEntry = (entry: unknown, guide: ReadonlyArray<unknown>): boolean => {
  if (!isPlainObject(entry)) return false
  const isRef = (ref: unknown): boolean =>
    ref === 'any' || (typeof ref === 'number' && Object.hasOwn(guide, ref) && ref < guide.length)
  const at = (ref: unknown): Fields => {
    const each = ref === 'any' ? undefined : guide[Number(ref)]
    return isPlainObject(each) ? each : {}
  }
  /** Whether what `ref` names calls itself `tag`. */
  const isAt = (ref: unknown, tag: PlaceEntry<never>['_tag']): boolean =>
    // tag-check: open, an entry as a stranger wrote it, held to a tag an entry can have
    at(ref)['_tag'] === tag
  // An alternative is asked of the value its union stands at. One that is a union itself could be
  // this one again, and choosing would never end. What an Option holds may stand in its place.
  const isCase = (ref: unknown): boolean => {
    if (!isRef(ref)) return false
    const here = isAt(ref, 'Option') ? at(ref)['inner'] : ref
    return isRef(here) && !isAt(here, 'Choice')
  }
  // tag-check: open, an entry as a stranger wrote it: any other tag is refused below
  switch (entry['_tag']) {
    case 'Scalar':
      return holds(entry, ['_tag'])
    case 'Refused':
      return (
        (holds(entry, ['_tag', 'detail']) ||
          (holds(entry, ['_tag', 'detail', 'loses']) && entry['loses'] === true)) &&
        typeof entry['detail'] === 'string'
      )
    case 'Option':
      return (
        holds(entry, ['_tag', 'inner']) && isRef(entry['inner']) && !isAt(entry['inner'], 'Option')
      )
    case 'Members':
      return holds(entry, ['_tag', 'each']) && isRef(entry['each'])
    case 'List':
      return (
        holds(entry, ['_tag', 'elements', 'rest', 'after']) &&
        all(entry['elements'], isRef) &&
        (entry['rest'] === null || isRef(entry['rest'])) &&
        all(entry['after'], isRef)
      )
    case 'Record': {
      const { fields, rest } = entry
      return (
        holds(entry, ['_tag', 'fields', 'rest']) &&
        all(fields, field => isPair(field) && typeof field[0] === 'string' && isRef(field[1])) &&
        areDistinct(fields.map(field => (field as readonly [unknown, unknown])[0])) &&
        all(rest, each => isPair(each) && (each[0] === null || isCheck(each[0])) && isRef(each[1]))
      )
    }
    case 'Choice': {
      const { by } = entry
      if (!holds(entry, ['_tag', 'by']) || !isPlainObject(by)) return false
      const { cases } = by
      // tag-check: open, as the entry that holds it: neither tag is refused
      if (by['_tag'] === 'Test')
        return (
          holds(by, ['_tag', 'cases']) &&
          all(cases, each => isPair(each) && isCheck(each[0]) && isCase(each[1]))
        )
      // tag-check: open, as above
      return (
        by['_tag'] === 'Tag' &&
        holds(by, ['_tag', 'tag', 'cases']) &&
        typeof by['tag'] === 'string' &&
        all(cases, each => isPair(each) && isScalar(each[0]) && isCase(each[1])) &&
        areDistinct(cases.map(each => (each as readonly [unknown, unknown])[0]))
      )
    }
    default:
      return false
  }
}

/** Why `place` is no guide an artifact may carry; undefined where it is one. */
export const guideProblem = (place: unknown): string | undefined => {
  if (!holds(place, ['guide', 'at']) || !Array.isArray(place['guide']))
    return 'it is not the guide of a place'
  const guide: ReadonlyArray<unknown> = place['guide']
  if (guide.length > ENTRIES)
    return `its guide has ${guide.length} entries, more than the ${ENTRIES} an artifact may carry`
  const wrong = guide.findIndex(entry => !isEntry(entry, guide))
  if (wrong !== -1)
    return `entry ${wrong} of its guide is not one an artifact may carry: a check there may ask for literals, numbers, text, records, lists and unions of these, and a pattern only as a template key is written`
  const at = place['at']
  const root = typeof at === 'number' && Object.hasOwn(guide, at) ? guide[at] : undefined
  // tag-check: open, an entry `isEntry` has passed, whose type says nothing of it
  return isPlainObject(root) && root['_tag'] !== 'Scalar'
    ? undefined
    : 'it stands at no entry of its guide that says how a value is read'
}
