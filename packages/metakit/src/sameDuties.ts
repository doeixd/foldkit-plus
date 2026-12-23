/**
 * Whether what one transition owes is what another does: its checks, what a
 * write must find in the state, and how a written value is held. A `false`
 * may only mean it could not tell.
 */
import { Option, Result, type SchemaAST } from 'effect'
import { format } from './path.js'
import type { Checks, TagWrite, VariantCheck, VariantWrite } from './transitionShape.js'
import { Check, Rule } from './valueCheck.js'
import { agreedHoldPlan, type WriteHolds } from './writeHolds.js'
import { nullPlanOf } from './writeHoldsOf.js'

const sameRule = (a: Rule, b: Rule): boolean =>
  Rule.$match(a, {
    Finite: () => Rule.$is('Finite')(b),
    Int: () => Rule.$is('Int')(b),
    NoNul: () => Rule.$is('NoNul')(b),
    Min: ({ bound, exclusive }) =>
      Rule.$is('Min')(b) && Object.is(bound, b.bound) && exclusive === b.exclusive,
    Max: ({ bound, exclusive }) =>
      Rule.$is('Max')(b) && Object.is(bound, b.bound) && exclusive === b.exclusive,
    MinLength: ({ length }) => Rule.$is('MinLength')(b) && length === b.length,
    MaxLength: ({ length }) => Rule.$is('MaxLength')(b) && length === b.length,
    Pattern: ({ source, flags }) =>
      Rule.$is('Pattern')(b) && source === b.source && flags === b.flags,
  })

const sameRules = (a: ReadonlyArray<Rule>, b: ReadonlyArray<Rule>): boolean =>
  a.length === b.length && a.every((r, i) => sameRule(r, b[i]!))

/** Whether two checks ask the same, read as data; two `Tested` ones by the function they hold. */
const sameCheck = (a: Check, b: Check): boolean => {
  if (a === b) return true
  return Check.$match(a, {
    Anything: () => Check.$is('Anything')(b),
    Literals: ({ values }) =>
      Check.$is('Literals')(b) &&
      values.length === b.values.length &&
      values.every((v, i) => Object.is(v, b.values[i])),
    Number: ({ rules }) => Check.$is('Number')(b) && sameRules(rules, b.rules),
    Text: ({ rules }) => Check.$is('Text')(b) && sameRules(rules, b.rules),
    Struct: ({ fields }) =>
      Check.$is('Struct')(b) &&
      fields.length === b.fields.length &&
      fields.every(
        (f, i) =>
          f.name === b.fields[i]!.name &&
          f.optional === b.fields[i]!.optional &&
          sameCheck(f.check, b.fields[i]!.check),
      ),
    List: ({ keyed, selected, elements, rest, rules }) =>
      Check.$is('List')(b) &&
      keyed === b.keyed &&
      selected === b.selected &&
      sameRules(rules, b.rules) &&
      elements.length === b.elements.length &&
      elements.every(
        (e, i) =>
          e.optional === b.elements[i]!.optional && sameCheck(e.check, b.elements[i]!.check),
      ) &&
      rest.length === b.rest.length &&
      rest.every((r, i) => sameCheck(r, b.rest[i]!)),
    Union: ({ members }) =>
      Check.$is('Union')(b) &&
      members.length === b.members.length &&
      members.every((m, i) => sameCheck(m, b.members[i]!)),
    Option: ({ value }) => Check.$is('Option')(b) && sameCheck(value, b.value),
    Set: ({ element }) => Check.$is('Set')(b) && sameCheck(element, b.element),
    Tested: ({ test }) => Check.$is('Tested')(b) && test === b.test,
  })
}

/** Whether two lists of checks are the same, one by one. */
export const sameChecks = (a: Checks, b: Checks): boolean =>
  a.length === b.length && a.every((check, i) => sameCheck(check, b[i]!))

/** Whether two lists of owners check the same at the same places. */
export const sameOwnerChecks = (
  a: ReadonlyArray<{ readonly at: ReadonlyArray<string>; readonly check: Check }>,
  b: ReadonlyArray<{ readonly at: ReadonlyArray<string>; readonly check: Check }>,
): boolean =>
  a.length === b.length &&
  a.every((oa, i) => format(oa.at) === format(b[i]!.at) && sameCheck(oa.check, b[i]!.check))

/** Whether two checks of a variant ask the same of the state, tag by tag as the step compares them. */
export const sameRequirement = (a: VariantCheck, b: VariantCheck): boolean =>
  format(a.at) === format(b.at) &&
  a.tag === b.tag &&
  a.field === b.field &&
  a.allowed.length === b.allowed.length &&
  a.allowed.every((tag, i) => Object.is(tag, b.allowed[i]))

/** Whether two writes of a tag must find it held by the same union. */
export const sameTagWrite = (a: TagWrite, b: TagWrite): boolean =>
  format(a.at) === format(b.at) && a.tag === b.tag

/** Whether two writes must find the same in the state. */
export const sameVariantResult = (
  a: Result.Result<VariantWrite, string>,
  b: Result.Result<VariantWrite, string>,
): boolean => {
  if (Result.isFailure(a) || Result.isFailure(b)) {
    return Result.isFailure(a) && Result.isFailure(b) && a.failure === b.failure
  }
  const va = a.success
  const vb = b.success
  return (
    va.checks.length === vb.checks.length &&
    va.checks.every((check, i) => sameRequirement(check, vb.checks[i]!)) &&
    Option.match(va.tagWrite, {
      onNone: () => Option.isNone(vb.tagWrite),
      onSome: ta => Option.exists(vb.tagWrite, tb => sameTagWrite(ta, tb)),
    })
  )
}

/** Whether a write to `target` of `state` stores a `null` as `recorded` says, where that is all `recorded` says. */
export const storesNullAs = (
  state: SchemaAST.AST,
  target: ReadonlyArray<string>,
  recorded: WriteHolds,
): boolean => Option.isSome(agreedHoldPlan([nullPlanOf(state, target), Option.some(recorded.held)]))

/** Whether two writes store a value the same way. */
export const sameWriteHoldsOpt = (
  a: WriteHolds | undefined,
  b: WriteHolds | undefined,
): boolean => {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  return (
    a.holdsOption === b.holdsOption &&
    Option.isSome(agreedHoldPlan([Option.some(a.held), Option.some(b.held)]))
  )
}
