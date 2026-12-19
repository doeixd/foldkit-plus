/**
 * W12 item 67 phase 0: the differential law. For generated terms over
 * generated Schemas and admitted values, every reader gives the reference's
 * outcome (a value, null, or a refusal with its reason) or declines by name:
 * `Compile.expr`, `Expr.residualize` then evaluation, `Expr.judge` and
 * `Abstract.checkInvariant` where they answer, a kept pipeline against fresh
 * evaluation, and Visible's derived value against fresh evaluation. Each
 * disagreement is shrunk and must be a known one, keyed by the issue that
 * reports it; each known one must still be found (the law "lands red": the
 * phase that fixes one fails here until its entry is removed).
 */
import { describe, expect, it } from 'vitest'
import { disagreementsOf, isKnown, type Disagreement, type Known } from './support/holdLaw.js'
import {
  families,
  lawBoundary,
  roundTripPlaces,
  seeded,
  tableShapes,
  type RoundTripBreak,
} from './support/holdLawCases.js'
import { boundary, shapeCounts } from './support/shapes.js'

const seed = 20261218
const draws = 120

const residual = [
  'residual over nothing',
  'residual over one field',
  'residual over everything',
] as const
const kept = ['kept, fresh', 'kept, initialised', 'kept, stepped'] as const
const visible = ['visible, made', 'visible, enqueued'] as const

/**
 * The disagreements the law finds on its seed, each reported by an issue. The
 * fix of one makes its entry unmatched, which fails the law until the entry
 * is removed; a disagreement no entry names fails it too.
 */
const known: ReadonlyArray<Known> = [
  {
    issue: 852,
    readers: ['compiled'],
    holds: /^(x|null\.isNull\(x\)|l|\(l == r\)) @ .*"Option":"(Some|None)"(?!.*"getter")/,
    why: 'evaluation unwraps an Effect Option where the Schema declares none (an extra own key included); the compiled reader does not',
  },
  {
    issue: 793,
    family: 'undeclaredOption',
    readers: ['abstract'],
    why: 'presence proved of a Struct({}) place holding an admitted Option.none',
  },
  {
    issue: 788,
    family: 'extraKeys',
    readers: residual,
    holds: /^\(a == a\)/,
    why: 'reflexivity folded over a record whose undeclared key holds NaN or a NUL',
  },
  {
    issue: 851,
    family: 'anyEquality',
    readers: ['compiled'],
    holds: /^\(l == r\) @ .*("Map"|"Uint8Array"|"class"|"hidden"|"symbols"|\\ud800)/,
    why: 'equality on a Map, typed array, class instance, symbol or hidden key, or inside an Option, is another kernel',
  },
  {
    issue: 789,
    family: 'optionInRecord',
    readers: ['compiled'],
    holds: /rec\.make/,
    why: 'a record holding an Effect Option compared with a built record',
  },
  {
    issue: 805,
    family: 'collectionForm',
    readers: ['compiled'],
    holds: /find\(ns/,
    why: 'the compiled find returns the stored Option element',
  },
  {
    issue: 794,
    family: 'collectionForm',
    readers: ['residual over one field'],
    holds: /arr\.with\(xs, 0, x\)/,
    why: "residualizing Arr.with's list loses its element's set storage",
  },
  {
    issue: 809,
    family: 'collectionForm',
    readers: [...kept, ...visible],
    holds: /^keep\(keyed/,
    why: 'a kept Arr.keep of a keyed list answers a plain array',
  },
  {
    issue: 807,
    family: 'collectionForm',
    readers: visible,
    holds: /^arr\.count\((maybe|set|nullable)\) @ .* => \{"kind":"value","value":0\}$/,
    why: 'Visible counts a list under an Option, a set or a null from raw storage',
  },
  {
    issue: 808,
    readers: visible,
    holds: /"Refusal"/,
    why: 'Visible publishes a refusal as the derived value',
  },
  {
    issue: 791,
    family: 'absentAncestor',
    readers: ['declared result'],
    why: 'Rec.pick beneath an absent ancestor builds a record its Schema refuses',
  },
  {
    issue: 790,
    family: 'recordWrite',
    readers: ['declared result'],
    holds: /a\.n\)/,
    why: "Rec.merge takes a side by the constructor's listed fields, not the merged Schema's",
  },
  {
    issue: 792,
    family: 'recordWrite',
    readers: ['declared result'],
    holds: /r\.x/,
    why: 'Rec.with stores a logical null into a required UndefinedOr field',
  },
  {
    issue: 804,
    family: 'partialKeyed',
    readers: ['twin'],
    why: 'a partial keyed list under Option.some is counted as complete',
  },
  {
    issue: 795,
    family: 'twinSchemas',
    readers: ['twin', 'residual over one field'],
    why: 'Arr.with over equal, separately allocated Schemas stores the raw list',
  },
  {
    issue: 799,
    family: 'foldReadsOwnList',
    readers: ['kept, stepped'],
    why: 'a kept fold whose row reads the source list keeps the stale count',
  },
  {
    issue: 812,
    family: 'transportedFact',
    readers: ['abstract'],
    holds: /^!null\.isNull\(x\)/,
    why: 'a nullable Schema.declare is taken as present',
  },
  {
    issue: 801,
    family: 'transportedFact',
    readers: ['residual over nothing'],
    holds: /if flag then xs else/,
    why: "a fold over a conditional inherits one branch's refinement",
  },
  {
    issue: 798,
    family: 'refusalOrder',
    readers: ['kept, initialised', 'kept, stepped'],
    holds: /=> \{"kind":"refused","reason":"unsafe-integer"\}$/,
    why: 'the kept countDistinct gives the projection refusal before the predicate one',
  },
]

describe('W12 item 67: the differential law', () => {
  it(`readers agree with the reference or decline by name (seed ${seed}, ${draws} cases a family)`, () => {
    const random = seeded(seed)
    const counts = shapeCounts([...boundary(lawBoundary), ...tableShapes])
    const found: Array<Disagreement> = []
    for (const [family, draw] of Object.entries(families(random))) {
      for (let at = 0; at < draws; at++) {
        const drawn = draw()
        counts.drew(...new Set(drawn.shapes))
        found.push(...disagreementsOf(drawn.case, `seed ${seed}, family ${family}, draw ${at}`))
      }
    }
    const distinct = new Map<string, Disagreement>()
    for (const each of found)
      distinct.set(`${each.family}|${each.reader}|${each.term}|${each.env}`, each)
    if (process.env['MEASURE_SHAPES']) {
      console.log(JSON.stringify(counts.report()))
      for (const each of distinct.values()) console.log(JSON.stringify(each))
    }
    expect(counts.missing()).toEqual([])
    expect([...distinct.values()].filter(each => !known.some(k => isKnown(k, each)))).toEqual([])
    const stillFound = (k: Known) => [...distinct.values()].some(each => isKnown(k, each))
    expect(known.filter(k => !stillFound(k))).toEqual([])
  }, 60_000)
})

/** The round trips the plan breaks today, by place and law, each reported by an issue. */
const knownBreaks: ReadonlyArray<{
  readonly issue: number
  readonly place: string
  readonly law: RoundTripBreak['law']
}> = [
  { issue: 814, place: 'UndefinedOr', law: 'read(write(v)) = v' },
  { issue: 814, place: 'UndefinedOr', law: 'write(read(s)) = canonical(s)' },
  { issue: 814, place: 'optionalKey', law: 'read(write(v)) = v' },
  { issue: 814, place: 'optionalKey', law: 'write(read(s)) = canonical(s)' },
  { issue: 814, place: 'optional', law: 'read(write(v)) = v' },
  { issue: 814, place: 'optional', law: 'write(read(s)) = canonical(s)' },
  { issue: 815, place: 'a child beneath a NullOr parent', law: 'read(write(v)) = v' },
  { issue: 815, place: 'a child beneath a NullOr parent', law: 'write(read(s)) = canonical(s)' },
  { issue: 816, place: "a union's shared field", law: 'read(write(v)) = v' },
  { issue: 816, place: "a union's tag", law: 'read(write(v)) = v' },
]

describe("W12 item 67: the hold plan's round-trip laws", () => {
  it('read(write(v)) = v and write(read(s)) = canonical(s), or the plan refuses by name', () => {
    const results = roundTripPlaces().map(run => run())
    const broken = results.flatMap(each => each.broken)
    if (process.env['MEASURE_SHAPES']) for (const each of broken) console.log(JSON.stringify(each))
    const isKnownBreak = (each: RoundTripBreak) =>
      knownBreaks.some(k => k.place === each.place && k.law === each.law)
    expect(broken.filter(each => !isKnownBreak(each))).toEqual([])
    expect(
      knownBreaks.filter(k => !broken.some(each => each.place === k.place && each.law === k.law)),
    ).toEqual([])
    // Each law held somewhere: a run where every round trip refused would check nothing.
    expect(results.reduce((sum, each) => sum + each.held, 0)).toBeGreaterThan(20)
  })
})
