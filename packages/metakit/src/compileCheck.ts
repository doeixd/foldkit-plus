/**
 * A transition's input check as predicates: the `PortableCheck` it recorded
 * of its input Schema (`checkOf`), written as a test of `typeof`, a range, a
 * length, a pattern, an `Option`'s plain tagged shape (`{ _tag: 'None' }` or
 * `{ _tag: 'Some', value }`) and the fields of a record. A check with no such
 * form (a keyed list, a declared set, a tuple with a rest, a test only `Schema.is` makes) is
 * refused, so the page answers no press it cannot check.
 */
import { Match } from 'effect'
import * as J from './compileJs.js'
import { fresh, hoist, refuse, use, type Scope, type Unit } from './compileScope.js'
import type { PortableCheck, Rule } from './valueCheck.js'

// Effect reads a field named after a member of `Object.prototype` only as an own property.
const prototypeKeys: ReadonlySet<PropertyKey> = new Set<PropertyKey>(
  Reflect.ownKeys(Object.prototype),
).add('__proto__') // state: a fixed set read once, never written

const and = (parts: ReadonlyArray<J.Js>): J.Js =>
  parts.length === 0 ? J.value(true) : parts.reduce((all, part) => J.binary('&&', all, part))

const either = (parts: ReadonlyArray<J.Js>): J.Js =>
  parts.length === 0 ? J.value(false) : parts.reduce((any, part) => J.binary('||', any, part))

const isArray = (value: J.Js): J.Js => J.invoke(J.member(J.name('Array'), 'isArray'), [value])

const obeys = (unit: Unit, rule: Rule, value: J.Js): J.Js =>
  Match.valueTags(rule, {
    Finite: () => J.invoke(J.member(J.name('Number'), 'isFinite'), [value]),
    Int: () => J.invoke(J.member(J.name('Number'), 'isSafeInteger'), [value]),
    // NaN is below every bound, as Effect's `Order.Number` orders it: `>=` fails it, `!(>)` takes it.
    Min: ({ bound, exclusive }) => J.binary(exclusive ? '>' : '>=', value, J.value(bound)),
    Max: ({ bound, exclusive }) => J.not(J.binary(exclusive ? '>=' : '>', value, J.value(bound))),
    MinLength: ({ length }) => J.binary('>=', J.member(value, 'length'), J.value(length)),
    MaxLength: ({ length }) => J.binary('<=', J.member(value, 'length'), J.value(length)),
    Pattern: ({ source, flags }) =>
      J.invoke(
        J.member(
          // A global or sticky pattern remembers where it stopped, so each test gets its own.
          flags.includes('g') || flags.includes('y')
            ? J.pattern(source, flags)
            : hoist(unit, 'p', J.pattern(source, flags)),
          'test',
        ),
        [value],
      ),
    NoNul: () => J.not(J.invoke(J.member(value, 'includes'), [J.value('\u0000')])),
  })

// A check is a Schema's, not a term of the definition: its refusals name no node.
/** Whether `value` is one `check` admits, as `admits` answers, written as an expression. */
export const admits = (scope: Scope, check: PortableCheck, value: J.Js): J.Js =>
  Match.valueTags(check, {
    Anything: () => J.value(true),
    Literals: ({ values }) => either(values.map(each => J.binary('===', value, J.value(each)))),
    Number: ({ rules }) =>
      and([
        J.binary('===', J.typeOf(value), J.value('number')),
        ...rules.map(rule => obeys(scope.unit, rule, value)),
      ]),
    Text: ({ rules }) =>
      and([
        J.binary('===', J.typeOf(value), J.value('string')),
        ...rules.map(rule => obeys(scope.unit, rule, value)),
      ]),
    Struct: ({ fields }) =>
      fields.length === 0
        ? J.binary(
            '&&',
            J.binary('!==', value, J.value(null)),
            J.binary('!==', value, J.value(undefined)),
          )
        : and([
            J.binary('===', J.typeOf(value), J.value('object')),
            J.binary('!==', value, J.value(null)),
            J.not(isArray(value)),
            ...fields.map(field =>
              J.choose(
                prototypeKeys.has(field.name)
                  ? J.invoke(J.member(J.name('Object'), 'hasOwn'), [value, J.value(field.name)])
                  : J.binary('in', J.value(field.name), value),
                admits(scope, field.check, J.member(value, field.name)),
                J.value(field.optional),
              ),
            ),
          ]),
    List: ({ keyed, elements, rest, rules }) => {
      if (keyed !== undefined) return refuse(scope, 'a keyed list in the input')
      if (rest.length === 0) {
        const length = J.member(value, 'length')
        return and([
          isArray(value),
          J.binary('<=', length, J.value(elements.length)),
          ...elements.map(({ check: element, optional }, index) =>
            J.choose(
              J.binary('>', length, J.value(index)),
              admits(scope, element, J.member(value, String(index))),
              J.value(optional),
            ),
          ),
          ...rules.map(rule => obeys(scope.unit, rule, value)),
        ])
      }
      if (elements.length > 0 || rest.length !== 1) return refuse(scope, 'a tuple in the input')
      const element = fresh(scope.unit, 'x')
      return and([
        isArray(value),
        J.invoke(use(scope.unit, 'all'), [
          value,
          J.arrow([element], [J.returns(admits(scope, rest[0]!, J.name(element)))]),
        ]),
        ...rules.map(rule => obeys(scope.unit, rule, value)),
      ])
    },
    Union: ({ members }) => either(members.map(member => admits(scope, member, value))),
    Option: ({ value: inner }) => {
      const hasOwn = (prop: string): J.Js =>
        J.invoke(J.member(J.name('Object'), 'hasOwn'), [value, J.value(prop)])
      const keyCount = J.member(J.invoke(J.member(J.name('Object'), 'keys'), [value]), 'length')
      return and([
        J.binary('===', J.typeOf(value), J.value('object')),
        J.binary('!==', value, J.value(null)),
        J.not(isArray(value)),
        hasOwn('_tag'),
        either([
          and([
            J.binary('===', J.member(value, '_tag'), J.value('None')),
            J.binary('===', keyCount, J.value(1)),
          ]),
          and([
            J.binary('===', J.member(value, '_tag'), J.value('Some')),
            hasOwn('value'),
            J.binary('===', keyCount, J.value(2)),
            admits(scope, inner, J.member(value, 'value')),
          ]),
        ]),
      ])
    },
    // The plain code has no `instanceof`, the only exact test of a `Set`.
    Set: () => refuse(scope, 'a declared set in the input'),
    Tested: () => refuse(scope, 'a check that has no plain form'),
  })
