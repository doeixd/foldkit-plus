/**
 * Whether a value is an `Option` a state holds is asked in one place
 * (`heldOption.ts`). A reader that took "its read is another value" for "it is an
 * `Option`" lost data: text with a lone surrogate, `-0`, `undefined` and a set
 * read as another value too, alone and inside an `Option`. Each row is one of
 * those, as each reader that copies, compares or names a value takes it.
 *
 * Mutations: `pnpm mutate packages/metakit/test/held-option.mutations.ts`.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { heldOption } from '../src/heldOption.js'
import * as History from '../src/history.js'
import { snapshotCoreExpr, snapshotPayloadOnce } from '../src/historyBudget.js'
import { answerUnlike } from '../src/historyWitness.js'
import { readHeld } from '../src/nodeText.js'
import { canonicalStateKey } from '../src/temporalExploreTypes.js'
import { CandidateFact, synthesizeCandidates } from '../src/temporalDiagnoseFacts.js'
import { simpleKey } from '../src/temporalInputDraw.js'
import { shrink } from '../src/temporalShrink.js'

/** A stored value whose read is another value, and that value. */
const readApart: ReadonlyArray<readonly [name: string, stored: unknown, read: unknown]> = [
  ['text with a lone surrogate', 'a\uD800', 'a�'],
  ['-0', -0, 0],
  ['undefined', undefined, null],
  ['a set', new Set([2, 1]), [1, 2]],
]

const LITERAL = 'a literal of a recorded expression'
const copiers: ReadonlyArray<readonly [string, (value: unknown) => unknown]> = [
  ['a history payload', snapshotPayloadOnce],
  [
    LITERAL,
    value => {
      const term = snapshotCoreExpr({ node: Node.Lit({ value }) })
      if (!Expr.isExpr(term)) throw new Error('expected a recorded expression')
      const node = Path.nodeOf(term)
      if (!Node.$is('Lit')(node)) throw new Error('expected a literal')
      return node.value
    },
  ],
]

const namers: ReadonlyArray<readonly [string, (value: unknown) => string]> = [
  ['a state key', value => canonicalStateKey(value, new Map())],
  ['an input key', value => simpleKey(value, new Map())],
]

describe.each(readApart)('%s', (_, stored, read) => {
  it('is read as another value, and is no Option', () => {
    expect(Object.is(stored, readHeld(stored))).toBe(false)
    expect(readHeld(stored)).toStrictEqual(read)
    expect(heldOption(stored)).toStrictEqual(Option.none())
  })

  // A literal holds no set: one inside an Option is refused as one alone is.
  const taking = copiers.filter(([into]) => !(into === LITERAL && stored instanceof Set))
  it.each(taking)('is copied into %s as it is, inside an Option', (name, copy) => {
    // A literal is a value of a term, which has an Option opened.
    expect(copy(Option.some(stored))).toStrictEqual(
      name === LITERAL ? copy(stored) : Option.some(stored),
    )
  })

  it.each(namers)('has %s of its own, alone and inside an Option', (_name, keyOf) => {
    expect(keyOf(stored)).not.toBe(keyOf(read))
    expect(keyOf(Option.some(stored))).not.toBe(keyOf(Option.some(read)))
    expect(keyOf(stored)).not.toBe(keyOf(Option.some(stored)))
  })

  it('is one value with itself inside an Option, and another than none', () => {
    expect(answerUnlike(Option.some(stored), Option.some(stored), () => {})).toEqual(Option.none())
    expect(Option.isSome(answerUnlike(Option.some(stored), Option.none(), () => {}))).toBe(true)
  })
})

it('refuses a set in a recorded literal, alone and inside an Option', () => {
  const copy = copiers.find(([into]) => into === LITERAL)![1]
  expect(() => copy(new Set([1]))).toThrow('non-plain object')
  expect(() => copy(Option.some(new Set([1])))).toThrow('non-plain object')
})

it('keeps an Option holding null apart from none', () => {
  // Only a literal's top level opens an Option. Its fields and array elements stay held.
  const nested = { values: [Option.some(null), Option.none()] }
  for (const [into, copy] of copiers) expect(copy(nested), into).toStrictEqual(nested)
  for (const [into, copy] of copiers.filter(([into]) => into !== LITERAL))
    expect(copy(Option.some(null)), into).toStrictEqual(Option.some(null))
  expect(Option.isSome(answerUnlike(Option.some(null), Option.none(), () => {}))).toBe(true)
})

describe('Temporal.diagnose', () => {
  const State = Schema.Struct({ text: Schema.String, flag: Schema.Boolean })
  const opts = { maxObservedValues: 4, maxObservedPairs: 4, maxPathDepth: 2, maxFields: 4 }
  const namedBy = (before: string, reached: string) =>
    synthesizeCandidates(
      State,
      [{ text: reached, flag: true }],
      { text: before, flag: true },
      opts,
    ).flatMap(fact => (CandidateFact.$is('ObservedValues')(fact) ? [fact.field.join('.')] : []))

  it.each([
    ['the state before', 'a\uD800', 'b'],
    ['a reached state', 'b', 'a\uD800'],
  ])('names a field whose text in %s has a lone surrogate', (_, before, reached) => {
    expect(namedBy(before, reached)).toContain('text')
  })
})

it('Temporal.shrink takes an undefined for what it is', () => {
  const Named = Transition.make({
    state: Schema.Struct({ count: Schema.Int }),
    input: Schema.Struct({ none: Schema.UndefinedOr(Schema.Int), text: Schema.String }),
    apply: ({ state }) => [Transition.set(state.count, 1)],
  })
  const machine = Machine.make({
    state: Schema.Struct({ count: Schema.Int }),
    transitions: { Named },
  })
  const { history } = Effect.runSync(
    Effect.gen(function* () {
      const sent = {
        _tag: 'Sent' as const,
        arm: 'Named' as const,
        input: { none: undefined, text: 'long' },
        supplied: {},
      }
      const made = yield* History.generated(machine, { count: 0 }, [sent], {
        seed: 1,
        bounds: {},
        assumptions: { mode: 'host' },
      })
      return yield* shrink(machine, made, candidate => Effect.succeed(candidate.entries.length > 0))
    }),
  )
  expect(history.entries.map(({ command }) => command.input)).toStrictEqual([
    { none: undefined, text: '' },
  ])
})

/** Where `source` compares a read (`readHeld`, `readValue`) with the value it was given. */
const comparedReads = (source: string): ReadonlyArray<string> => {
  const direct = [
    ...source.matchAll(/\b(?:readHeld|readValue)\(([\w.]+)\)\s*[!=]==\s*\1\b/g),
    ...source.matchAll(/\b([\w.]+)\s*[!=]==\s*(?:readHeld|readValue)\(\1\)/g),
    ...source.matchAll(/\b(?:same|objectIs|Object\.is)\((?:readHeld|readValue)\(([\w.]+)\), \1\)/g),
  ].map(([text]) => text)
  const named = [...source.matchAll(/const (\w+) = (?:readHeld|readValue)\(([\w.]+)\)/g)].flatMap(
    ([, read, given]) =>
      [`${read} !== ${given}`, `${read} === ${given}`, `(${read}, ${given})`].filter(text =>
        source.includes(text),
      ),
  )
  return [...direct, ...named]
}

it('no module takes "read as another value" for "is an Option"', () => {
  const src = join(__dirname, '../src')
  const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.ts'))
    .flatMap(file =>
      comparedReads(readFileSync(join(src, file), 'utf8')).map(at => `${file}: ${at}`),
    )
  expect(found).toEqual([])
})

it.each([
  'if (readHeld(at.value) !== at.value) continue',
  'const held = readHeld(value)\n  if (held !== value) return',
  'const read = readValue(value)\n  return Object.is(read, value)',
])('finds %j', source => {
  expect(comparedReads(source)).toHaveLength(1)
})
