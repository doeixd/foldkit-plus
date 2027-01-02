/**
 * What a program stores of a record it read holds each part as the record held it, or the program
 * is refused by name: an `Option` of a null is never stored as none. A term reads both as null, so
 * a value that is opened on its way to a place has lost which of them it was. Every way of storing
 * (`support/storedWays.ts`) is run in every reader, over records whose parts hold nothing in each
 * way a Schema can say it, beside parts that keep the record from being passed on whole.
 *
 * `pnpm mutate packages/metakit/test/stored-parts.mutations.ts`.
 */
import { Sets } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { drawBelow } from './support/keys.js'
import {
  type Outcome,
  Seen,
  storingFunctions,
  usedByAWay,
  type Way,
  waysOf,
} from './support/storedWays.js'

const { Int, NullOr, Struct, UndefinedOr } = Schema
const { some } = Option
const none = Option.none()

/** A Schema and two values of it. */
type Draw = readonly [schema: Schema.Top, held: unknown, other: unknown]

/** An `Option` that holds a value a term reads as null, as it reads none. */
const absences: Readonly<Record<string, Draw>> = {
  'Some(null)': [Schema.Option(NullOr(Int)), some(null), none],
  'Some(undefined)': [Schema.Option(UndefinedOr(Int)), some(undefined), none],
  'Some(None)': [Schema.Option(Schema.Option(Int)), some(none), none],
  'Some(Some(null))': [Schema.Option(Schema.Option(NullOr(Int))), some(some(null)), none],
  'Some(None) beside a null': [Schema.Option(NullOr(Schema.Option(Int))), some(none), none],
  'Some(null) beside an undefined': [Schema.Option(Schema.NullishOr(Int)), some(null), none],
}
/** Parts whose Schema has one way to hold nothing: what is read of them says all. */
const plain: Readonly<Record<string, Draw>> = {
  'a number': [Int, 3, 4],
  'a null': [NullOr(Int), null, 5],
  'a none': [Schema.Option(Int), none, some(5)],
}
const placed: ReadonlyArray<
  readonly [(part: Schema.Top) => Schema.Top, (held: unknown) => unknown]
> = [
  [part => part, held => held],
  [part => Struct({ in: part }), held => ({ in: held })],
  [part => Schema.Array(part), held => [held, held]],
  [part => Schema.Option(Struct({ in: part })), held => some({ in: held })],
  [
    part => Schema.Union([Schema.TaggedStruct('X', { in: part }), Schema.TaggedStruct('Y', {})]),
    held => ({ _tag: 'X', in: held }),
  ],
]
const beside: ReadonlyArray<readonly [Schema.Top, unknown]> = [
  [Int, 1],
  [Schema.Number, -0],
  [Schema.String, '\ud800'],
  [Sets.of(Int), new Set([2, 1])],
  [UndefinedOr(Int), undefined],
  [NullOr(Int), null],
]

/**
 * As `absences`, where the Schema does not say so: a plain null is stored there as none, so no write
 * refuses one, and the term that would make the part again is refused when it is built.
 */
const undeclared: Readonly<Record<string, Draw>> = {
  'Some(null) of Json': [Schema.Option(Schema.Json), some(null), none],
  'Some(null) of Unknown': [Schema.Option(Schema.Unknown), some(null), none],
  'Some(undefined) of Unknown': [Schema.Option(Schema.Unknown), some(undefined), none],
}

/** `value` as text, where a part a write may store in another form (-0, a lone surrogate, a key no Schema declares) reads as one. */
const shown = (value: unknown): string => {
  if (typeof value === 'string') return JSON.stringify(value.replaceAll('\ud800', '\ufffd'))
  if (typeof value === 'number') return String(value + 0)
  if (typeof value !== 'object' || value === null) return String(value)
  if (Option.isOption(value))
    return Option.match(value, { onNone: () => 'None', onSome: held => `Some(${shown(held)})` })
  if (Keyed.isKeyed(value)) return shown(Keyed.toArray(value))
  if (Array.isArray(value)) return `[${value.map(shown).join()}]`
  if (value instanceof Set) return `Set(${[...value].map(shown).sort().join()})`
  return `{${Object.entries(value)
    .flatMap(([name, part]) => (name === 'undeclared' ? [] : [`${name}: ${shown(part)}`]))
    .sort()
    .join()}}`
}

/**
 * Every way, each over records drawn for it: the part `part` at some depth, beside one of the
 * others, which `turn` moves on by one so that every way meets each of them.
 */
const programs = (
  [part, held, other]: Draw,
  turn: number,
): ReadonlyArray<readonly [name: string, way: Way]> => {
  const below = drawBelow(turn + 1)
  const drawn = beside.map(([k, kept], at) =>
    placed.map(([into, put]) => {
      // cast: a drawn record stands where the types see one of the same two fields
      const S = Struct({ n: into(part), k }) as unknown as typeof Seen
      const recordOf = (value: unknown) =>
        // cast: as above; some hold a key no Schema declares
        ({
          n: put(value),
          k: kept,
          ...(at === 0 ? { undeclared: 1 } : {}),
        }) as unknown as typeof Seen.Type
      return waysOf(S, recordOf(held), recordOf(other))
    }),
  )
  return Object.keys(drawn[0]![0]!).map((name, at) => [
    name,
    drawn[(at + turn) % beside.length]![below(placed.length)]![name]!,
  ])
}

const ran = (run: () => Outcome): Outcome => {
  try {
    return run()
  } catch (error) {
    return { _tag: 'Refused', why: String(error) }
  }
}
/** The compiled page has no code for the way: it is refused whole, whatever the values. */
const unlowered = /LowerUnsupportedError/
/** A refusal that names the part and why it cannot be stored. */
const byName = /is an Option of a value that may be|is a nested Option/

/** What each reader that differs from `want` made of its way, but for the refusals `allowed`. */
const wrongIn = (part: Draw, turn: number, allowed: (why: string, reader: string) => boolean) =>
  programs(part, turn).flatMap(([name, { readers, want }]) =>
    Object.entries(readers).flatMap(([reader, run]) => {
      const got = ran(run)
      if (got._tag === 'Refused')
        return allowed(got.why, reader) ? [] : [`${name}, ${reader}: ${got.why}`]
      const value = shown(got.value)
      return value === shown(want) ? [] : [`${name}, ${reader}: ${value} for ${shown(want)}`]
    }),
  )

it.each(Object.entries(absences).map(([name, part], turn) => [name, turn, part] as const))(
  'a part that is %s is stored as it was held, or refused by name',
  { timeout: 120_000 },
  (_name, turn, part) => {
    expect(wrongIn(part, turn, why => byName.test(why) || unlowered.test(why))).toEqual([])
  },
)

it('a step stores a part that is Some(null) in every way but these', () => {
  const refusing = programs(absences['Some(null)']!, 0).flatMap(([name, { readers }]) =>
    Object.entries(readers).some(
      ([reader, run]) => reader === 'step' && ran(run)._tag === 'Refused',
    )
      ? [name]
      : [],
  )
  expect(refusing.sort()).toEqual([
    'Arr.keep of a keyed list',
    'Arr.with',
    'Expr.opaque',
    'Machine.each, the row',
    'a list to a NonEmptyArray',
    'to a record that says more',
  ])
})

/** What a function of the author's gives is read as a value of a term, which says null for both. A result refuses that null. */
const byAuthor = (wrong: string) =>
  wrong.startsWith('Expr.opaque, ') && !wrong.startsWith('Expr.opaque, a result: ')

describe.each(Object.entries(undeclared).map(([name, part], turn) => [name, turn, part] as const))(
  'a part that is %s, which its Schema does not say',
  (_name, turn, part) => {
    const wrong = () => wrongIn(part, turn, why => byName.test(why) || unlowered.test(why))
    it('is stored as it was held, or refused by name', { timeout: 120_000 }, () => {
      expect(wrong().filter(each => !byAuthor(each))).toEqual([])
    })
    it.fails('is stored as it was held where a function of the author gives it (#991)', () => {
      expect(wrong().filter(byAuthor)).toEqual([])
    })
  },
)

it.each(Object.entries(plain).map(([name, part], turn) => [name, turn, part] as const))(
  'a part that is %s is stored, and refuses nothing',
  { timeout: 120_000 },
  (_name, turn, part) => {
    const noCode = (why: string, reader: string) =>
      reader.includes('compiled') && unlowered.test(why)
    expect(wrongIn(part, turn, noCode)).toEqual([])
  },
)

/** The functions no way uses, by why none of them stores a part of a record it is given. */
const storesNone: Readonly<Record<string, string>> = {
  'answer a number, a text or a truth value': `
    Arr.any Arr.every Arr.count Arr.sum Arr.min Arr.max Arr.reduce Arr.countDistinct Arr.isEmpty Arr.has
    Arr.nonEmpty Expr.in Expr.all Expr.andThen Expr.any Expr.implies Expr.not Expr.orElse Opt.isNone
    Opt.isSome Sets.subset Sets.disjoint Sets.has Sets.count Sets.isEmpty Sets.nonEmpty Sets.superset
    Sets.equal Sets.properSubset Sets.overlaps Transition.add Transition.can`,
  'say something of a term, a Schema, a transition or a machine': `
    Arr.declaredKeyOf Arr.declaredKeyOfAst Arr.declaredKeyOfNode Arr.keyDeclarationOfAst
    Arr.keyDeclarationOfNode Arr.elementAst Arr.assertCommutativeMonoid Expr.isExpr Expr.reads
    Expr.isSpecialized Expr.assumptionCondition Expr.explain Expr.refine Expr.isProjectedRead
    Expr.refinementsOf Expr.rulesOf Expr.rulesOfExact Expr.show Rec.schemaOf Rec.recordFields
    Rec.memberOfRecord Transition.explain Transition.refusal Transition.assertLiftablePath
    Transition.wayOf Transition.checkOf Transition.footprint Transition.isContract
    Transition.isTransition Transition.declaresSupplied Transition.admits Transition.portableCheck
    Transition.isLazy Transition.label Transition.readingNodes Transition.writtenPaths
    Transition.pathsOfSchemas Transition.pathsOf Transition.suppliedStruct Transition.targetOf
    Machine.affordances Machine.intent Machine.answers Machine.messages Machine.records
    Machine.isMachine Machine.startsOf Machine.states Machine.phases Machine.diagram
    Machine.phaseTable Machine.reachability`,
  'build what a way above is built of': `
    Arr.bodyOf Arr.within Arr.checkBody Arr.rowsOver Expr.fromNode Expr.inEnv Transition.assemble`,
  'give the value of a term, which no place takes': `
    Expr.eval Expr.evalResult Expr.evaluate Expr.holds Expr.judge`,
  'say what a term is, as Expr.residualize does, and why': 'Expr.specialize',
  'run a transition as Transition.step does': `
    Transition.evaluateStep Transition.stepWith Transition.run Transition.lazy Transition.contract
    Machine.dispatch Machine.dispatchClient Machine.update Machine.lazyChild Machine.attach
    Machine.internal Machine.applyObserved Machine.stepObserved`,
  'take a set of scalars or a plain literal, which hold no Option': `
    Expr.lit Sets.union
    Sets.intersect Sets.difference Sets.symDiff Sets.include Sets.exclude Transition.include
    Transition.exclude`,
  'are classes of what is made elsewhere':
    'Transition.Refused Machine.ObservedKey Machine.ObservedWrite',
  'store the result of an operation, which each way above is given to': 'Transition.combine',
  'send a record, which its reader reads as a term does (#985)': 'Transition.emit',
}

it('every function that may store a part of what it is given is one of the ways', () => {
  waysOf(Seen, { n: some(1), k: 1 }, { n: none, k: 1 })
  const said = Object.values(storesNone).flatMap(names => names.trim().split(/\s+/))
  const unused = storingFunctions().filter(name => !usedByAWay(name))
  expect([...unused].sort()).toEqual([...said].sort())
})
