/**
 * The checks and a path's read forms a definition carries as plain data, copied
 * as they are read, so nothing the caller does to it later reaches what a loaded step asks. What it
 * does not list is not read as a list of none (`listed`).
 */
import type { Option } from 'effect'
import { listed } from './acceptedBy.js'
import { HELD_READS } from './heldRead.js'
import { entryOf, MalformedDefinition, unknownTag, type DefinitionPlace } from './malformed.js'
import type { HeldRead } from './nodeTree.js'
import type { Check, PortableCheck, Rule } from './valueCheck.js'

const ruleKinds: Readonly<Record<Rule['_tag'], true>> = {
  Finite: true,
  Int: true,
  NoNul: true,
  Min: true,
  Max: true,
  MinLength: true,
  MaxLength: true,
  Pattern: true,
}

const cloneRules = (rules: ReadonlyArray<Rule>, at: DefinitionPlace): ReadonlyArray<Rule> =>
  Object.freeze(
    rules.map((rule, index) => {
      const copy = Object.freeze({ ...rule })
      entryOf(ruleKinds, copy._tag, 'rule of a check', [...at, 'rules', index, '_tag'])
      return copy
    }),
  )

/** Deep-clone and freeze a `Check` / `PortableCheck` so caller mutations after `load` cannot affect admission. */
const cloneCheck = <T extends Check>(check: T, at: DefinitionPlace): T => {
  const { _tag: tag } = check
  switch (check._tag) {
    case 'Anything':
      return Object.freeze({ _tag: 'Anything' }) as T
    case 'Literals':
      return Object.freeze({ _tag: 'Literals', values: Object.freeze([...check.values]) }) as T
    case 'Number':
      return Object.freeze({ _tag: 'Number', rules: cloneRules(check.rules, at) }) as T
    case 'Text':
      return Object.freeze({ _tag: 'Text', rules: cloneRules(check.rules, at) }) as T
    case 'Struct':
      return Object.freeze({
        _tag: 'Struct',
        fields: Object.freeze(
          check.fields.map((field, index) =>
            Object.freeze({
              name: field.name,
              check: cloneCheck(field.check, [...at, 'fields', index, 'check']),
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
          check.elements.map((element, index) =>
            Object.freeze({
              check: cloneCheck(element.check, [...at, 'elements', index, 'check']),
              optional: element.optional,
            }),
          ),
        ),
        rest: Object.freeze(
          check.rest.map((each, index) => cloneCheck(each, [...at, 'rest', index])),
        ),
        rules: cloneRules(check.rules, at),
      }) as T
    case 'Union':
      return Object.freeze({
        _tag: 'Union',
        members: Object.freeze(
          check.members.map((each, index) => cloneCheck(each, [...at, 'members', index])),
        ),
      }) as T
    case 'Option':
      return Object.freeze({
        _tag: 'Option',
        value: cloneCheck(check.value, [...at, 'value']),
      }) as T
    case 'Set':
      return Object.freeze({
        _tag: 'Set',
        element: cloneCheck(check.element, [...at, 'element']),
      }) as T
    case 'Tested':
      return Object.freeze({ _tag: 'Tested', test: check.test }) as T
    default:
      check satisfies never
      throw unknownTag(tag, 'check', [...at, '_tag'])
  }
}

/** The checks a definition or a plan of a change lists for one value, copied; throws `MalformedDefinition` where one is of a kind this version does not know. */
export const listedChecks = (
  checks: unknown,
  at: DefinitionPlace,
): Option.Option<ReadonlyArray<Check>> =>
  // cast: a caller is believed in what a check of a known kind holds, not that it lists one
  listed(checks, (check, index) => cloneCheck(check as Check, [...at, index]))

interface Owner {
  readonly at: ReadonlyArray<string>
  readonly check: PortableCheck
}

/** The state checks a definition lists, each with its place, copied; throws as `listedChecks` does. */
export const listedOwners = (keeps: unknown): Option.Option<ReadonlyArray<Owner>> =>
  listed(keeps, (entry, index) => {
    // cast: as the checks above
    const { at, check } = entry as Owner
    return Object.freeze({
      at: Object.freeze([...at]),
      check: cloneCheck(check, ['keeps', index, 'check']),
    })
  })

/** The forms a path of a definition lists, copied; throws `MalformedDefinition` where they do not say how each of its `positions` is read. */
export const listedForms = (
  forms: ReadonlyArray<HeldRead> | undefined,
  positions: number,
  at: DefinitionPlace,
): ReadonlyArray<HeldRead> => {
  // Copied first: `every` passes over a gap.
  const taken = [...(forms ?? [])]
  if (taken.length === positions && taken.every(form => HELD_READS.includes(form)))
    return Object.freeze(taken)
  throw new MalformedDefinition({
    at,
    detail: `a path needs a form for each of its ${positions} positions, one of ${HELD_READS.join(', ')}`,
  })
}
