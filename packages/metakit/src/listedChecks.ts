/**
 * The checks and a path's read forms a definition carries as plain data, copied
 * as they are read, so nothing the caller does to it later reaches what a loaded step asks. What it
 * does not list is not read as a list of none (`listed`).
 */
import { isArray } from './platform.js'
import { Option } from 'effect'
import { listed } from './acceptedBy.js'
import { HELD_READS, type ReadPlan } from './readPlan.js'
import { takeRead } from './readPlanTaken.js'
import { fromWire, hasDeclaredPosition, type WireRead } from './wireRead.js'
import { entryOf, MalformedDefinition, unknownTag, type DefinitionPlace } from './malformed.js'
import type { Check, PortableCheck, Rule } from './valueCheck.js'
import type { Literal, WrittenCheck, WrittenOrTested } from './writtenCheck.js'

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

const numbers = new Map([
  ['-0', -0],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
])

/** The scalar `written` stands for (`writeLiteral`), refusing one JSON does not carry as it is: beside it a text would give another. */
const readLiteral = (written: unknown, at: DefinitionPlace): Literal => {
  if (written === null || typeof written === 'string' || typeof written === 'boolean')
    return written
  if (typeof written === 'number' && isFinite(written) && !Object.is(written, -0)) return written
  if (typeof written === 'object') {
    const { _t: tag, v }: { readonly _t?: unknown; readonly v?: unknown } = written
    if (tag === 'undefined') return undefined
    if (tag === 'bigint' && typeof v === 'string' && /^-?\d+$/.test(v)) return BigInt(v)
    if (tag === 'num' && typeof v === 'string' && numbers.has(v)) return numbers.get(v)
  }
  throw new MalformedDefinition({
    at,
    detail:
      'a value JSON text does not carry: write the definition again with Artifact.encodeLoadable',
  })
}

const readNumber = (written: unknown, at: DefinitionPlace): number => {
  const value = readLiteral(written, at)
  if (typeof value === 'number') return value
  throw new MalformedDefinition({ at, detail: 'a rule needs a number here' })
}

const readRules = (
  rules: Extract<WrittenCheck, { readonly _tag: 'Text' }>['rules'],
  at: DefinitionPlace,
): ReadonlyArray<Rule> =>
  Object.freeze(
    rules.map((rule, index): Rule => {
      const place = [...at, 'rules', index]
      const copy = { ...rule }
      entryOf(ruleKinds, copy._tag, 'rule of a check', [...place, '_tag'])
      switch (copy._tag) {
        case 'Min':
        case 'Max':
          return Object.freeze({ ...copy, bound: readNumber(copy.bound, [...place, 'bound']) })
        case 'MinLength':
        case 'MaxLength':
          return Object.freeze({ ...copy, length: readNumber(copy.length, [...place, 'length']) })
        case 'Finite':
        case 'Int':
        case 'NoNul':
        case 'Pattern':
          return Object.freeze(copy)
      }
    }),
  )

/** The check `written` states, a frozen copy, so what a caller does to it after `load` cannot affect admission. */
function readCheck(written: WrittenCheck, at: DefinitionPlace): PortableCheck
function readCheck(written: WrittenOrTested, at: DefinitionPlace): Check
function readCheck(written: WrittenOrTested, at: DefinitionPlace): Check {
  const { _tag: tag } = written
  switch (written._tag) {
    case 'Anything':
      return Object.freeze({ _tag: 'Anything' })
    case 'Literals':
      return Object.freeze({
        _tag: 'Literals',
        values: Object.freeze(
          written.values.map((each, index) => readLiteral(each, [...at, 'values', index])),
        ),
      })
    case 'Number':
      return Object.freeze({ _tag: 'Number', rules: readRules(written.rules, at) })
    case 'Text':
      return Object.freeze({ _tag: 'Text', rules: readRules(written.rules, at) })
    case 'Struct':
      return Object.freeze({
        _tag: 'Struct',
        fields: Object.freeze(
          written.fields.map((field, index) =>
            Object.freeze({
              name: field.name,
              check: readCheck(field.check, [...at, 'fields', index, 'check']),
              optional: field.optional,
            }),
          ),
        ),
      })
    case 'List':
      return Object.freeze({
        _tag: 'List',
        ...(written.keyed === undefined ? {} : { keyed: written.keyed }),
        ...(written.selected === undefined ? {} : { selected: written.selected }),
        elements: Object.freeze(
          written.elements.map((element, index) =>
            Object.freeze({
              check: readCheck(element.check, [...at, 'elements', index, 'check']),
              optional: element.optional,
            }),
          ),
        ),
        rest: Object.freeze(
          written.rest.map((each, index) => readCheck(each, [...at, 'rest', index])),
        ),
        rules: readRules(written.rules, at),
      })
    case 'Union':
      return Object.freeze({
        _tag: 'Union',
        members: Object.freeze(
          written.members.map((each, index) => readCheck(each, [...at, 'members', index])),
        ),
      })
    case 'Option':
      return Object.freeze({
        _tag: 'Option',
        value: readCheck(written.value, [...at, 'value']),
      })
    case 'Set':
      return Object.freeze({
        _tag: 'Set',
        element: readCheck(written.element, [...at, 'element']),
      })
    case 'Tested':
      return Object.freeze({ _tag: 'Tested', test: written.test })
    default:
      written satisfies never
      throw unknownTag(tag, 'check', [...at, '_tag'])
  }
}

/** The checks a definition lists for one value, read from the form it writes them in; throws `MalformedDefinition` where one is of a kind this version does not know. */
export const listedChecks = (
  checks: unknown,
  at: DefinitionPlace,
): Option.Option<ReadonlyArray<Check>> =>
  // cast: a caller is believed in what a check of a known kind holds, not that it lists one
  listed(checks, (check, index) => readCheck(check as WrittenOrTested, [...at, index]))

interface Owner {
  readonly at: ReadonlyArray<string>
  readonly check: PortableCheck
}

/** The state checks a definition lists, each with its place, read the same way; throws as `listedChecks` does. */
export const listedOwners = (keeps: unknown): Option.Option<ReadonlyArray<Owner>> =>
  listed(keeps, (entry, index) => {
    // cast: as the checks above
    const { at, check } = entry as { readonly at: Owner['at']; readonly check: WrittenCheck }
    return Object.freeze({
      at: Object.freeze([...at]),
      check: readCheck(check, ['keeps', index, 'check']),
    })
  })

/** The forms a path of a definition lists, copied; throws `MalformedDefinition` where they do not say how each of its `positions` is read. */
export const listedForms = (
  forms: WireRead | undefined,
  positions: number,
  at: DefinitionPlace,
): ReadPlan => {
  const plan =
    forms === undefined ? Option.none() : takeRead(fromWire(forms, positions - 1), positions)
  if (
    Option.isSome(plan) &&
    (isArray(forms) ||
      (plan.value.terminal === 'logical' && hasDeclaredPosition(plan.value.positions)))
  )
    return plan.value
  throw new MalformedDefinition({
    at,
    detail: `a path needs a form for each of its ${positions} positions, one of ${HELD_READS.join(', ')}, and a terminal`,
  })
}
