/**
 * The checks a definition carries as plain data, copied as they are read, so
 * nothing the caller does to it later reaches what a loaded step asks. What it
 * does not list is not read as a list of none (`listed`).
 */
import type { Option } from 'effect'
import { listed } from './acceptedBy.js'
import type { Check, PortableCheck, Rule } from './valueCheck.js'

const cloneRules = (rules: ReadonlyArray<Rule>): ReadonlyArray<Rule> =>
  Object.freeze(rules.map(rule => Object.freeze({ ...rule })))

/** Deep-clone and freeze a `Check` / `PortableCheck` so caller mutations after `load` cannot affect admission. */
const cloneCheck = <T extends Check>(check: T): T => {
  switch (check._tag) {
    case 'Anything':
      return Object.freeze({ _tag: 'Anything' }) as T
    case 'Literals':
      return Object.freeze({ _tag: 'Literals', values: Object.freeze([...check.values]) }) as T
    case 'Number':
      return Object.freeze({ _tag: 'Number', rules: cloneRules(check.rules) }) as T
    case 'Text':
      return Object.freeze({ _tag: 'Text', rules: cloneRules(check.rules) }) as T
    case 'Struct':
      return Object.freeze({
        _tag: 'Struct',
        fields: Object.freeze(
          check.fields.map(field =>
            Object.freeze({
              name: field.name,
              check: cloneCheck(field.check),
              optional: field.optional,
            }),
          ),
        ),
      }) as T
    case 'List':
      return Object.freeze({
        _tag: 'List',
        ...(check.keyed === undefined ? {} : { keyed: check.keyed }),
        ...(check.selected === undefined ? {} : { selected: check.selected }),
        elements: Object.freeze(
          check.elements.map(element =>
            Object.freeze({ check: cloneCheck(element.check), optional: element.optional }),
          ),
        ),
        rest: Object.freeze(check.rest.map(cloneCheck)),
        rules: cloneRules(check.rules),
      }) as T
    case 'Union':
      return Object.freeze({
        _tag: 'Union',
        members: Object.freeze(check.members.map(cloneCheck)),
      }) as T
    case 'Option':
      return Object.freeze({ _tag: 'Option', value: cloneCheck(check.value) }) as T
    case 'Set':
      return Object.freeze({ _tag: 'Set', element: cloneCheck(check.element) }) as T
    case 'Tested':
      return Object.freeze({ _tag: 'Tested', test: check.test }) as T
    default:
      return check satisfies never
  }
}

/** The checks a definition lists for one value, copied. */
export const listedChecks = (checks: unknown): Option.Option<ReadonlyArray<PortableCheck>> =>
  // cast: a definition is believed in what it lists, not that it lists anything
  listed(checks, check => cloneCheck(check as PortableCheck))

interface Owner {
  readonly at: ReadonlyArray<string>
  readonly check: PortableCheck
}

/** The state checks a definition lists, each with its place, copied. */
export const listedOwners = (keeps: unknown): Option.Option<ReadonlyArray<Owner>> =>
  listed(keeps, entry => {
    // cast: as the checks above
    const { at, check } = entry as Owner
    return Object.freeze({ at: Object.freeze([...at]), check: cloneCheck(check) })
  })
