/**
 * A check as text can carry it. `undefined`, a bigint, `-0`, `NaN` and the
 * infinities have no form in JSON, which drops them or writes another value,
 * so each is a tagged record. A loadable definition holds its checks this way
 * and a transition's executable hash reads them this way; `listedChecks.ts`
 * reads them back.
 */
import type { Check, PortableCheck, Rule } from './valueCheck.js'

/** A value one literal of a check can be. */
export type Literal = Extract<Check, { readonly _tag: 'Literals' }>['values'][number]

/** A number as JSON gives it back: itself, or its name where JSON has none for it. */
type WrittenNumber = number | { readonly _t: 'num'; readonly v: string }

/** A literal as JSON gives it back. */
type WrittenLiteral =
  | string
  | boolean
  | null
  | WrittenNumber
  | { readonly _t: 'undefined' }
  | { readonly _t: 'bigint'; readonly v: string }

/** Plain data of the shape `A`, each scalar in it written. A `Tested`'s function stays: a check that holds one crosses no text. A key left out stays out, which is no scalar. */
type Written<A> = A extends undefined
  ? { readonly _t: 'undefined' }
  : A extends bigint
    ? { readonly _t: 'bigint'; readonly v: string }
    : A extends number
      ? WrittenNumber
      : A extends string | boolean | null | ((value: unknown) => boolean)
        ? A
        : A extends ReadonlyArray<infer Item>
          ? ReadonlyArray<Written<Item>>
          : { readonly [Key in keyof A]: Written<Exclude<A[Key], undefined>> }

/** A check of plain data, as text can carry it. */
export type WrittenCheck = Written<PortableCheck>

/** A check in the written form that may hold a test function, so only this process can read it back. */
export type WrittenOrTested = Written<Check>

type WrittenRule = Written<Rule>

const writeNumber = (value: number): WrittenNumber =>
  Number.isFinite(value) && !Object.is(value, -0)
    ? value
    : { _t: 'num', v: Object.is(value, -0) ? '-0' : String(value) }

export const writeLiteral = (value: Literal): WrittenLiteral => {
  if (value === undefined) return { _t: 'undefined' }
  if (typeof value === 'bigint') return { _t: 'bigint', v: value.toString() }
  return typeof value === 'number' ? writeNumber(value) : value
}

const writeRule = (rule: Rule): WrittenRule => {
  switch (rule._tag) {
    case 'Min':
    case 'Max':
      return { _tag: rule._tag, bound: writeNumber(rule.bound), exclusive: rule.exclusive }
    case 'MinLength':
    case 'MaxLength':
      return { _tag: rule._tag, length: writeNumber(rule.length) }
    case 'Pattern':
      return { _tag: rule._tag, source: rule.source, flags: rule.flags }
    case 'Finite':
    case 'Int':
    case 'NoNul':
      return { _tag: rule._tag }
  }
}

/** `check` with every scalar written, and nothing in it but what a reader asks. */
export function writeCheck(check: PortableCheck): WrittenCheck
export function writeCheck(check: Check): WrittenOrTested
export function writeCheck(check: Check): WrittenOrTested {
  switch (check._tag) {
    case 'Anything':
      return { _tag: 'Anything' }
    case 'Literals':
      return { _tag: 'Literals', values: check.values.map(writeLiteral) }
    case 'Number':
    case 'Text':
      return { _tag: check._tag, rules: check.rules.map(writeRule) }
    case 'Struct':
      return {
        _tag: 'Struct',
        fields: check.fields.map(field => ({
          name: field.name,
          optional: field.optional,
          check: writeCheck(field.check),
        })),
      }
    case 'List':
      return {
        _tag: 'List',
        ...(check.keyed === undefined ? {} : { keyed: check.keyed }),
        ...(check.selected === undefined ? {} : { selected: check.selected }),
        elements: check.elements.map(element => ({
          optional: element.optional,
          check: writeCheck(element.check),
        })),
        rest: check.rest.map(each => writeCheck(each)),
        rules: check.rules.map(writeRule),
      }
    case 'Union':
      return { _tag: 'Union', members: check.members.map(each => writeCheck(each)) }
    case 'Option':
      return { _tag: 'Option', value: writeCheck(check.value) }
    case 'Set':
      return { _tag: 'Set', element: writeCheck(check.element) }
    case 'Tested':
      return { _tag: 'Tested', test: check.test }
  }
}
