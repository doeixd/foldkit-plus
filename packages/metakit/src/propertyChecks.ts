/**
 * One check per declared property, generated from an operator's `properties` and run
 * against the evaluator over the values that trip readers up: null, a
 * refusal, NaN and the infinities, zero, the ends of the safe range, a
 * fraction, the empty text, an astral character, a lone surrogate and a NUL.
 * A property whose check fails must not be declared.
 */
import { Result, Struct } from 'effect'
import { claimOf, passes, type ClaimCount } from './comparedCases.js'
import { sameLawAnswer } from './ops/sameAnswer.js'
import * as Node from './node.js'
import { isPortableValue, isSafeNumber } from './ops/admitted.js'
import { EARLIEST_DAY, LATEST_DAY } from './ops/time.js'
import { hasNul, holdsLoneSurrogate } from './portable.js'
import type { Domain, OpProperties, Side } from './properties.js'

const MAX = Number.MAX_SAFE_INTEGER

const refused = new Node.Refusal({
  reason: 'unsafe-integer',
  at: 'sample',
  detail: 'an operand that was refused',
})

const numbers: ReadonlyArray<number> = [0, -0, 1, -3, 0.5, -2.25, MAX, -MAX, 1e200]
const notFinite: ReadonlyArray<number> = [NaN, Infinity, -Infinity]
const booleans: ReadonlyArray<boolean> = [true, false]
const texts: ReadonlyArray<string> = ['', 'ab', 'AB', ' a\t\n', '🚀x', '\uD83D', 'a\u0000b']

/** Every value evaluation can meet, as an operand. */
const awkward: ReadonlyArray<unknown> = [
  ...numbers,
  ...notFinite,
  ...booleans,
  ...texts,
  null,
  refused,
]

/**
 * The values of an operation's result kind (a finite number, not NaN), null,
 * or a refusal; any value for one that gives an operand back.
 */
const ofKind = (op: Node.Op): ReadonlyArray<unknown> => {
  const values: Readonly<Record<Node.Op['returns'], ReadonlyArray<unknown>>> = {
    number: numbers,
    boolean: booleans,
    text: texts,
    operand: [...numbers, ...notFinite, ...booleans, ...texts],
  }
  return [...values[op.returns], null, refused]
}

/** The values of `values` in `domain`: over the integers, the safe integers, null and a refusal. */
const within = (
  domain: Domain | 'calendarDays' | 'portableText',
  values: ReadonlyArray<unknown>,
): ReadonlyArray<unknown> =>
  domain === 'all'
    ? values
    : domain === 'calendarDays'
      ? values.filter(
          value =>
            typeof value !== 'number' ||
            (Number.isSafeInteger(value) && value >= EARLIEST_DAY && value <= LATEST_DAY),
        )
      : domain === 'portableText'
        ? values.filter(
            value => typeof value !== 'string' || (!hasNul(value) && !holdsLoneSurrogate(value)),
          )
        : values.filter(value => typeof value !== 'number' || Number.isSafeInteger(value))

const label = (value: unknown): string => {
  if (Node.isRefusal(value)) return 'a refusal'
  if (typeof value === 'number') return Object.is(value, -0) ? '-0' : String(value)
  return JSON.stringify(value) ?? String(value)
}

export interface PropertyFailure {
  readonly property: keyof OpProperties
  readonly operands: ReadonlyArray<string>
  readonly claim: string
}

/** The one part of a property that has no more. */
const EVERY_CASE = ['every case']

/** What the cases of each claimed property are counted by, and the failures of the ones compared on none. */
interface PropertyCounts<Property> {
  /** Count a case that compared the part of `property` at `at`. */
  readonly compared: (property: Property, at: number) => void
  /** A failure for each part of a claimed property that no case compared: it was not shown to hold. */
  readonly untested: () => ReadonlyArray<{
    readonly property: Property
    readonly operands: ReadonlyArray<string>
    readonly claim: string
  }>
  readonly claims: ReadonlyArray<ClaimCount<string>>
}

/**
 * A count for each property `properties` claims, over the parts `partsOf`
 * breaks it into (one part where it names none).
 */
export const countProperties = <Property extends string>(
  properties: { readonly [Claimed in Property]?: unknown },
  partsOf?: { readonly [Claimed in Property]?: ReadonlyArray<string> },
): PropertyCounts<Property> => {
  const counts = new Map(
    Struct.keys(properties)
      .filter(property => properties[property] !== undefined)
      .map(property => [property, claimOf(partsOf?.[property] ?? EVERY_CASE)] as const),
  )
  return {
    compared: (property, at) => {
      const count = counts.get(property)
      if (count === undefined) {
        throw new Error(`[metakit] countProperties: ${property} is not claimed`)
      }
      count.compared(at)
    },
    untested: () =>
      [...counts].flatMap(([property, count]) =>
        Result.match(count.settle(), {
          onSuccess: () => [],
          onFailure: untested =>
            untested.map(({ part }) => ({
              property,
              operands: [],
              claim: `was compared on no case (${part})`,
            })),
        }),
      ),
    claims: [...counts.values()],
  }
}

/** `ok` when each property claimed held on every case and was compared on at least one. */
export interface PropertyReport {
  readonly op: string
  readonly ok: boolean
  readonly checked: number
  readonly failures: ReadonlyArray<PropertyFailure>
}

const pairs = <A>(values: ReadonlyArray<A>): ReadonlyArray<readonly [A, A]> =>
  values.flatMap(a => values.map(b => [a, b] as const))

/** The sides a law of `side` is claimed on, in the order `placed` gives their arguments. */
const sidesOf = (side: Side): ReadonlyArray<string> =>
  side === 'both' ? ['the left side', 'the right side'] : [`the ${side} side`]

/** The arguments with `value` on `side` and `x` on the other. */
const placed = (side: Side, x: unknown, value: unknown): ReadonlyArray<ReadonlyArray<unknown>> => {
  const left = [value, x]
  const right = [x, value]
  return side === 'both' ? [left, right] : side === 'left' ? [left] : [right]
}

/**
 * Check each property `properties` declares of `op` against `op`'s evaluator.
 * `op.properties` is the descriptor's declaration; a test passes another to
 * show that a false one is caught.
 */
export const checkProperties = (
  op: Node.Op,
  properties: OpProperties,
  context: {
    /** How many arguments `op` takes. */
    readonly arity: number
    /** The descriptor of an operation a property names (`invertible`'s inverse). */
    readonly resolve: (id: Node.CoreOpId) => Node.Op
  },
): PropertyReport => {
  const { arity, resolve } = context
  const counts = countProperties(properties, {
    ...(properties.identity === undefined ? {} : { identity: sidesOf(properties.identity.side) }),
    ...(properties.absorbing === undefined
      ? {}
      : { absorbing: sidesOf(properties.absorbing.side) }),
    ...(properties.monotone === undefined
      ? {}
      : { monotone: properties.monotone.map((_, index) => `argument ${index}`) }),
  })
  const failures: Array<PropertyFailure> = []
  let checked = 0
  const run = (args: ReadonlyArray<unknown>): unknown => Node.apply(op, args)
  const expect = (
    property: keyof OpProperties,
    operands: ReadonlyArray<unknown>,
    holds: boolean,
    claim: string,
    part = 0,
  ): void => {
    checked++
    counts.compared(property, part)
    if (!holds) failures.push({ property, operands: operands.map(label), claim })
  }

  const { identity, absorbing, invertible, monotone, reflexive, associative } = properties
  // The operands a law that returns one is applied to (`rewrite`): of a number, one in the safe range.
  const returned = ofKind(op).filter(
    x => op.returns !== 'number' || typeof x !== 'number' || isSafeNumber(x),
  )
  if (identity !== undefined) {
    for (const x of within(identity.over ?? 'all', returned)) {
      for (const [side, args] of placed(identity.side, x, identity.value).entries()) {
        expect('identity', args, sameLawAnswer(run(args), x), `gives ${label(x)}`, side)
      }
    }
  }
  if (absorbing !== undefined) {
    const base = ofKind(op)
    const over = absorbing.unlessRefused === true ? base.filter(x => !Node.isRefusal(x)) : base
    for (const x of over) {
      for (const [side, args] of placed(absorbing.side, x, absorbing.value).entries()) {
        const holds = sameLawAnswer(run(args), absorbing.result)
        expect('absorbing', args, holds, 'gives its result', side)
      }
    }
  }
  if (properties.idempotent === true) {
    for (const x of arity === 1 ? awkward : ofKind(op)) {
      const once = run([x])
      const twice = arity === 1 ? run([once]) : run([x, x])
      expect('idempotent', [x], sameLawAnswer(twice, arity === 1 ? once : x), 'twice is once')
    }
  }
  if (properties.involution === true) {
    for (const x of returned) {
      expect('involution', [x], sameLawAnswer(run([run([x])]), x), 'undoes itself')
    }
  }
  if (reflexive !== undefined) {
    // The reflexive law applies to a read no equality refuses (`isPortableRead`): no NUL text, no NaN.
    for (const x of awkward.filter(isPortableValue)) {
      expect('reflexive', [x, x], sameLawAnswer(run([x, x]), reflexive.value), 'of one read')
    }
  }
  if (properties.commutative === true) {
    for (const [x, y] of pairs(awkward)) {
      expect('commutative', [x, y], sameLawAnswer(run([x, y]), run([y, x])), 'in either order')
    }
  }
  if (associative !== undefined) {
    // An ill-typed operand's refusal names whichever operand was met first.
    const values = within(associative.over, ofKind(op))
    for (const [x, y] of pairs(values)) {
      for (const z of values) {
        const leftFirst = run([run([x, y]), z])
        const rightFirst = run([x, run([y, z])])
        const skip =
          associative.unlessRefused && (Node.isRefusal(leftFirst) || Node.isRefusal(rightFirst))
        if (!skip) {
          expect(
            'associative',
            [x, y, z],
            sameLawAnswer(leftFirst, rightFirst),
            'in either grouping',
          )
        }
      }
    }
  }
  if (invertible !== undefined) {
    const inverse = resolve(invertible.inverse)
    for (const [x, y] of pairs(within(invertible.over, ofKind(op)))) {
      const result = run([x, y])
      if (result === null || Node.isRefusal(result)) continue
      expect('invertible', [x, y], sameLawAnswer(Node.apply(inverse, [result, y]), x), 'is undone')
    }
  }
  if (monotone !== undefined) {
    monotone.forEach((direction, index) => {
      const others = arity === 1 ? [0] : numbers
      for (const [low, high] of pairs(numbers).filter(([a, b]) => a < b)) {
        for (const other of others) {
          const at = (value: number): ReadonlyArray<unknown> =>
            arity === 1 ? [value] : index === 0 ? [value, other] : [other, value]
          const [a, b] = [run(at(low)), run(at(high))]
          // A refused result has no value to order; a boolean one is ordered `false` below `true`.
          const kind = typeof a
          if ((kind !== 'number' && kind !== 'boolean') || typeof b !== kind) continue
          expect(
            'monotone',
            at(low),
            direction === 'up' ? Number(a) <= Number(b) : Number(a) >= Number(b),
            `${direction} in argument ${index}, against ${label(high)}`,
            index,
          )
        }
      }
    })
  }
  const ok = passes(failures, counts.claims)
  return { op: op.id, ok, checked, failures: [...failures, ...counts.untested()] }
}
