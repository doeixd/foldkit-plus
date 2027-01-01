import { inspect } from 'node:util'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Opt,
  Ord,
  Num,
  Path,
  Rec,
  Sets,
  Verdict,
  anyFold,
  findFold,
  keepFold,
  patchFold,
} from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import {
  attestClaims,
  coreOps,
  evalNode,
  isRowObject,
  judgeNode,
  residualizeNode,
  sameAnswer,
} from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Operation from '@doeixd/metakit/operation'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Follows, generate, type Env } from './support/generate.js'
import { boundary, evaluationBoundary, shapeCounts, shapes } from './support/shapes.js'

const seed = 20261128

it('prepared Match refuses a NUL subject before taking its fallback', async () => {
  const { text } = Path.forSchema(Schema.Struct({ text: Schema.String }))
  const expr = Expr.matchOrElse(text, { a: 1 }, 0)
  const env = { text: '\u0000' }
  const prepared = await Effect.runPromise(Interpreter.prepare(expr))

  expect(prepared.evaluateSync(env)).toMatchObject({ reason: 'unportable', at: 'match' })
})

it('prepared Match agrees with the reference on a record subject', async () => {
  const Subject = Schema.Struct({ direct: Schema.String, optional: Schema.Option(Schema.String) })
  const Env = Schema.Struct({ subject: Subject })
  const { subject } = Path.forSchema(Env)
  const expr = Expr.fromNode<typeof Env.Type, number>(
    Node.Match({
      on: Path.nodeOf(subject),
      cases: [],
      otherwise: Option.some(Path.nodeOf(Expr.lit(0))),
    }),
  )
  const prepared = await Effect.runPromise(Interpreter.prepare(expr))
  const clean = { direct: 'clean', optional: Option.none<string>() }
  expect(prepared.evaluateSync({ subject: clean })).toBe(0)

  // Generated: a Match over the record, alone or under an operator, in a record holding
  // or lacking NUL text, held to the reference.
  type Env = typeof Env.Type
  const shape = shapes.matchRecordNul
  const drawn = shapeCounts([...boundary(evaluationBoundary), shape])
  const random = mulberry32(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const nulTexts: ReadonlyArray<string> = shape.values
  const text = () => pick(['clean', '', ...nulTexts])
  const match = (fallback: Expr.Expr<Env, number>) =>
    Expr.fromNode<Env, number>(
      Node.Match({
        on: Path.nodeOf(subject),
        cases: [],
        otherwise: Option.some(Path.nodeOf(fallback)),
      }),
    )
  for (let n = 0; n < 200; n++) {
    const record = { direct: text(), optional: pick([Option.none<string>(), Option.some(text())]) }
    const held = [record.direct, ...Option.toArray(record.optional)].some(each =>
      nulTexts.includes(each),
    )
    const fallback = pick([Expr.lit(0), Expr.lit(7)])
    const generated = pick([
      match(fallback),
      Num.add(match(fallback), 1),
      Expr.when(Expr.lit(true), { then: match(fallback), else: fallback }),
    ])
    const env = { subject: record }
    if (held) drawn.drew(shape)
    const reference = Result.merge(Expr.evalResult(generated, env))
    if (held) expect(reference).toMatchObject({ reason: 'unportable', at: 'match' })
    expect(
      sameAnswer(
        reference,
        (await Effect.runPromise(Interpreter.prepare(generated))).evaluateSync(env),
      ),
      `${Expr.show(generated)} over ${inspect(env)}`,
    ).toBe(true)
  }
  expect(drawn.missing()).toEqual([])
})

// Row 78: a reader-agreement term holds no SQL column and reads no Schema, so the
// target's column names and a value breaking a Schema's rule do not apply.
const readerShapes = [
  ...boundary(evaluationBoundary),
  shapes.delimiterKey,
  shapes.controlText,
  shapes.pastSafeRange,
  shapes.listOfLists,
  shapes.calendarEnds,
  shapes.nullContainer,
  shapes.untakenBranch,
  shapes.partialList,
  shapes.partialRelated,
  shapes.relatedBeyondAssumed,
]

const checkRelatedDraws = (pairs: ReturnType<typeof generate>) => {
  // A missing slot alone can satisfy the shape counter. Check each cardinality
  // against the slot the generated fold actually reads, including nested folds.
  const absent = new Set(shapes.relatedBeyondAssumed.cardinalities)
  const several = new Set(shapes.relatedBeyondAssumed.cardinalities)
  const visit = (node: Node.Node, owner: Env['owner']): void => {
    if (Node.$is('Rows')(node) && Node.RowsOver.$is('Related')(node.over)) {
      const { slot, cardinality } = node.over.relation
      if (cardinality !== undefined) {
        const held: unknown = Reflect.get(owner, slot)
        if (!Object.hasOwn(owner, slot)) absent.delete(cardinality)
        if (isRowObject(held) && held['whole'] === true) {
          const rows = held['rows']
          if (Array.isArray(rows) && rows.length > 1) several.delete(cardinality)
        }
      }
    }
    for (const child of Node.partsOf(node)) visit(child, owner)
  }
  for (const { expr, env } of pairs) visit(Path.nodeOf(expr), env.owner)
  expect({ absent: [...absent], several: [...several] }).toEqual({ absent: [], several: [] })
}

it('agrees across reference, prepared and residual evaluation on generated expressions', async () => {
  const pairs = generate(seed, 2_000)
  checkRelatedDraws(pairs)
  const drawn = shapeCounts(readerShapes)
  for (const { shapes: held } of pairs) drawn.drew(...held)
  expect(drawn.missing(), inspect(drawn.report())).toEqual([])
  for (const [index, { expr, env }] of pairs.entries()) {
    const partial = partialOf(index, env)
    const reference = Result.merge(Expr.evalResult(expr, env))
    const prepared = (await Effect.runPromise(Interpreter.prepare(expr))).evaluateSync(env)
    const residual = Result.merge(Expr.evalResult(Expr.residualize(expr, partial), env))
    const agrees = sameAnswer(reference, prepared) && sameAnswer(reference, residual)

    const diagnostic = agrees
      ? undefined
      : [
          `seed ${seed}, index ${index}`,
          Expr.show(expr),
          inspect({ env, partial, reference, prepared, residual }),
        ].join('\n')
    expect(agrees, diagnostic).toBe(true)
  }
}, 30_000)

it("agrees across readers on a list read and written at a computed index (row 78's computedIndex)", async () => {
  const Indexed = Schema.Struct({
    list: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Int))),
    index: Schema.NullOr(Schema.Number),
    value: Schema.NullOr(Schema.Int),
  })
  const $ = Path.forSchema(Indexed)
  const indexes: ReadonlyArray<number | null> = shapes.computedIndex.values
  const lists = [null, [], [7], [1, null, 3]]
  const random = mulberry32(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const index = () =>
    pick<Expr.Expr<typeof Indexed.Type, number | null>>([
      $.index,
      Expr.lit(pick(indexes.filter(each => each !== null))),
      Num.add($.index, 1),
    ])
  type Env = typeof Indexed.Type
  const predicates = (): Expr.Expr<Env, boolean | null> =>
    pick<() => Expr.Expr<Env, boolean | null>>([
      () => Eq.is(Arr.at($.list, index()), $.value),
      () => Opt.isNone(Arr.at($.list, index())),
      () => Eq.equals(Arr.count(Arr.with($.list, index(), 0)), 2),
    ])()
  const terms = (): readonly [
    Expr.Expr<Env, unknown>,
    Option.Option<Expr.Expr<Env, boolean | null>>,
  ] =>
    pick<() => readonly [Expr.Expr<Env, unknown>, Option.Option<Expr.Expr<Env, boolean | null>>]>([
      () => [Arr.at($.list, index()), Option.none()],
      () => [Arr.with($.list, index(), $.value), Option.none()],
      () => [Arr.at(Arr.with($.list, index(), $.value), index()), Option.none()],
      () => [Opt.getOrElse(Arr.at($.list, index()), $.value), Option.none()],
      () => {
        const asked = predicates()
        return [asked, Option.some(asked)]
      },
    ])()
  const drawn = shapeCounts([...boundary(evaluationBoundary), shapes.computedIndex])
  const failures: Array<string> = []
  for (let n = 0; n < 600; n++) {
    const env = { list: pick(lists), index: pick(indexes), value: pick([null, 0, 3]) }
    const [expr, asked] = terms()
    drawn.drew(shapes.computedIndex)
    const reference = Result.merge(Expr.evalResult(expr, env))
    const prepared = (await Effect.runPromise(Interpreter.prepare(expr))).evaluateSync(env)
    const partials = [{ list: env.list }, { index: env.index }, { value: env.value }, {}]
    const residuals = partials.map(known =>
      Result.merge(Expr.evalResult(Expr.residualize(expr, known), env)),
    )
    const judged = Option.toArray(asked).flatMap(predicate =>
      partials.map(known => {
        const value = Result.merge(Expr.evalResult(predicate, env))
        return Verdict.match(Expr.judge(predicate, known), {
          True: () => value === true,
          False: ({ witness }) =>
            Option.match(witness, {
              onNone: () => value === false || value === null,
              onSome: refusal => Node.isRefusal(value) && sameAnswer(refusal, value),
            }),
          Unknown: () => true,
        })
      }),
    )
    const agrees =
      sameAnswer(reference, prepared) &&
      residuals.every(residual => sameAnswer(reference, residual)) &&
      judged.every(Boolean)
    if (!agrees) {
      failures.push(
        [Expr.show(expr), inspect({ env, reference, prepared, residuals, judged })].join('\n'),
      )
    }
  }
  expect(failures.slice(0, 3), `${failures.length} disagreements`).toEqual([])
  expect(drawn.missing(), inspect(drawn.report())).toEqual([])
}, 30_000)

/** Mulberry32, the generator `support/generate.ts` draws with. */
const mulberry32 = (start: number) => {
  let state = start
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The partial environment of pair `index`: each field kept or left out by a
 * mask the seed fixes, row 78's list known in part, each of whose elements
 * is held without its key `n` (untyped data, as from the wire), and its
 * related-rows record known in part, under an owner row held whole or not.
 */
const partialOf = (index: number, env: Env) => {
  const mask = Math.imul(seed + index, 0x9e3779b1) >>> 16
  const points = env.points.map(point => ('m' in point ? { m: point.m } : {}))
  return Object.fromEntries([
    ...Object.entries(env).filter((_, field) => (mask & (1 << field)) !== 0),
    ['points', points],
    ['owner', ownerInPart(index, env)],
  ])
}

/** `env`'s owner row with each relation's rows held without `rows`, without `whole`, or each without `n`, by `index`. */
const ownerInPart = (index: number, env: Env) => {
  const inPart = (slot: symbol) => {
    const found: unknown = Reflect.get(env.owner, slot)
    const record = new Map(found !== null && typeof found === 'object' ? Object.entries(found) : [])
    const rows = record.get('rows')
    return [
      { rows },
      { whole: record.get('whole') },
      { rows: Array.isArray(rows) ? rows.map(() => ({})) : rows, whole: record.get('whole') },
      { rows: Array.isArray(rows) ? rows.slice(0, 1) : rows, whole: false },
    ][index % 4]
  }
  return {
    ...(index % 2 === 0 ? { id: env.owner.id } : {}),
    ...Object.fromEntries(Follows.map(({ slot }) => [slot, inPart(slot)])),
  }
}

it('holds each True and False of Expr.judge over generated predicates to evaluation', () => {
  const pairs = generate(seed, 2_000)
  checkRelatedDraws(pairs.filter(({ judged }) => Option.isSome(judged)))
  const drawn = shapeCounts(readerShapes)
  const failures: Array<string> = []
  const counts = { true: 0, false: 0, refused: 0 }
  for (const [index, { judged, env, shapes: held }] of pairs.entries()) {
    if (Option.isNone(judged)) continue
    drawn.drew(...held)
    const full = Expr.evalResult(judged.value, env)
    const holds = Result.isSuccess(full) && full.success === true
    // Asked over the whole environment and over the part the mask keeps.
    for (const known of [env, partialOf(index, env)]) {
      const verdict = Expr.judge(judged.value, known)
      const agrees = Verdict.match(verdict, {
        True: () => {
          counts.true++
          return holds
        },
        False: ({ witness }) =>
          Option.match(witness, {
            onNone: () => {
              counts.false++
              return Result.isSuccess(full) && !holds
            },
            onSome: refusal => {
              counts.refused++
              return Result.isFailure(full) && sameAnswer(refusal, full.failure)
            },
          }),
        Unknown: () => true,
      })
      if (!agrees) {
        failures.push(
          [
            `seed ${seed}, index ${index}`,
            Expr.show(judged.value),
            inspect({ env, known, verdict, full }),
          ].join('\n'),
        )
      }
    }
  }
  expect(failures.slice(0, 3), `${failures.length} disagreements of Expr.judge`).toEqual([])
  expect(drawn.missing(), inspect(drawn.report())).toEqual([])
  expect(counts.true, inspect(counts)).toBeGreaterThan(100)
  expect(counts.false, inspect(counts)).toBeGreaterThan(100)
  expect(counts.refused, inspect(counts)).toBeGreaterThan(10)
}, 30_000)

it('agrees across residualize and judge on generated Schema-reading shapes (2026-12-06 review)', () => {
  const Inner = Schema.Struct({ a: Schema.Int, b: Schema.Int })
  const OuterOpt = Schema.Struct({ child: Schema.Option(Inner) })
  const Obj = Schema.Struct({ s: Schema.String, x: Schema.Number })
  const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
  const Lines = Arr.keyed(Line, each => each.id)
  const PartialLines = Arr.keyed(Schema.Struct({ id: Schema.String }), each => each.id)
  const Cell = Schema.Struct({ row: Schema.Int, col: Schema.Int, val: Schema.Int })
  const Grid = Arr.keyed(
    Cell,
    Key.by(each => [each.row, each.col] as const),
  )
  const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
  const Wide = Schema.Struct({
    outer: OuterOpt,
    optList: Schema.Array(Schema.Option(Inner)),
    optKey: Schema.optionalKey(Schema.Int),
    nullI: Schema.NullOr(Schema.Int),
    i: Schema.Int,
    n: Schema.Number,
    s: Schema.String,
    obj: Obj,
    lines: Lines,
    grid: Grid,
    tags: Sets.of(Text.schema),
    structSet: Sets.of(Inner),
    owner: Schema.Struct({ id: Schema.Int }),
  })
  const $ = Path.forSchema(Wide)
  type W = typeof Wide.Type
  const rawTags = Path.of<W>().tags
  const itemsOf = Node.relationRef('items')
  const relKey = itemsOf.slot

  const mulOp = Operation.define({
    id: 'ra.mul',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims: { absorbing: { value: 0, result: 0, side: 'both' } },
  })
  const addNumOp = Operation.define({
    id: 'ra.addNum',
    version: 1,
    args: [Schema.Number, Schema.Number],
    returns: Schema.Number,
    claims: { identity: { value: 0, side: 'both' } },
  })
  const concatOp = Operation.define({
    id: 'ra.concat',
    version: 1,
    args: [Schema.String, Schema.String],
    returns: Schema.String,
    claims: { identity: { value: '', side: 'both' } },
  })
  const nonNegOp = Operation.define({
    id: 'ra.nonNeg',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: NonNegInt,
    claims: { identity: { value: 0, side: 'both' } },
  })
  const ownTotalOp = Operation.define({
    id: 'ra.ownTotal',
    version: 1,
    nulls: 'own',
    args: [Schema.Int],
    returns: Schema.Int,
    claims: { total: true },
  })
  const foreign = Operation.implementations(
    'reader-agreement',
    Operation.implement(mulOp, (a, b) =>
      typeof a === 'number' && typeof b === 'number' ? a * b : 0,
    ),
    Operation.implement(addNumOp, (a, b) =>
      typeof a === 'number' && typeof b === 'number' ? a + b : 0,
    ),
    Operation.implement(concatOp, (a, b) =>
      typeof a === 'string' && typeof b === 'string' ? a + b : '',
    ),
    Operation.implement(nonNegOp, (a, b) =>
      typeof a === 'number' && typeof b === 'number' ? a + b : 0,
    ),
    Operation.implement(ownTotalOp, x => {
      if (x === null) throw new Error('null disallowed')
      return typeof x === 'number' ? x + 1 : 0
    }),
  )
  const evidence = [
    ...Option.toArray(attestClaims(mulOp.descriptor, foreign, { absorbing: [[1, 2]] }).evidence),
    ...Option.toArray(
      attestClaims(addNumOp.descriptor, foreign, {
        identity: [
          [0, 3],
          [2, 0],
        ],
      }).evidence,
    ),
    ...Option.toArray(
      attestClaims(concatOp.descriptor, foreign, {
        identity: [
          ['', 'a'],
          ['b', ''],
        ],
      }).evidence,
    ),
    ...Option.toArray(
      attestClaims(nonNegOp.descriptor, foreign, {
        identity: [
          [0, 2],
          [3, 0],
        ],
      }).evidence,
    ),
    ...Option.toArray(attestClaims(ownTotalOp.descriptor, foreign, { total: [[1], [2]] }).evidence),
  ]
  const policies: ReadonlyArray<Expr.ForeignRewritePolicy | undefined> = [
    undefined,
    Expr.RewritePolicy.trusted,
    Expr.RewritePolicy.verified(evidence),
  ]

  const reviewShapes = {
    optionStruct: { label: 'optionStruct' },
    optionalKeyForeign: { label: 'optionalKeyForeign' },
    keyedWrites: { label: 'keyedWrites' },
    setsHeld: { label: 'setsHeld' },
    structReflexive: { label: 'structReflexive' },
    relatedEdges: { label: 'relatedEdges' },
    foreignPolicy: { label: 'foreignPolicy' },
  }
  const drawn = shapeCounts([
    ...boundary(evaluationBoundary),
    shapes.optionField,
    shapes.schemaRule,
    ...Object.values(reviewShapes),
  ])

  const random = mulberry32(seed + 20261206)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const failures: Array<string> = []

  const makeRelated = (
    fold: Node.Fold,
    options?: {
      readonly where?: (binder: Node.Binder) => Node.Node
      readonly set?: (binder: Node.Binder) => ReadonlyArray<readonly [string, Node.Node]>
    },
  ): Node.Node => {
    const binder = Node.binder()
    return Node.Rows({
      fold,
      over: Node.RowsOver.Related({ of: Path.nodeOf($.owner), relation: itemsOf }),
      where: options?.where ? Option.some(options.where(binder)) : Option.none(),
      value: Option.none(),
      set: options?.set ? options.set(binder) : [],
      binder,
    })
  }

  for (let n = 0; n < 600; n++) {
    const lineRows = [
      { id: 'a', qty: pick([0, 1, 5]) },
      { id: 'b', qty: pick([2, 5, 9]) },
    ]
    const fullLines = Keyed.make(Lines, lineRows)
    const fullGrid = Keyed.make(Grid, [
      { row: 0, col: 0, val: 1 },
      { row: 0, col: 1, val: 2 },
    ])
    const optInner: Option.Option<{ readonly a: number; readonly b: number }> = pick([
      Option.none(),
      Option.some({ a: 1, b: 2 }),
      Option.some({ a: 3, b: 4 }),
    ])
    const relSlot = pick<unknown>([
      { rows: [{ a: 1, b: 99 }], whole: true },
      { rows: [], whole: true },
      { rows: [{ a: 1, b: 99 }], whole: false },
      'not-a-slot',
    ])
    const env: Readonly<Record<string, unknown>> = {
      outer: { child: optInner },
      optList: [optInner],
      ...(random() < 0.5 ? { optKey: pick([0, 5]) } : {}),
      nullI: pick([null, 1, 5]),
      i: pick([-5, 0, 5]),
      n: pick([0, 1.5, Number.NaN, Number.POSITIVE_INFINITY]),
      s: pick(['ok', '', 'a\u0000b']),
      obj: { s: pick(['ok', 'a\u0000b']), x: pick([1, Number.NaN]) },
      lines: fullLines,
      grid: fullGrid,
      tags: new Set(['a', 'b']),
      structSet: new Set([{ a: 1, b: 99 }]),
      owner: { id: 1, [relKey]: relSlot },
    }
    const partialOwner =
      relSlot !== null &&
      typeof relSlot === 'object' &&
      'whole' in relSlot &&
      relSlot.whole === true
        ? {
            id: 1,
            [relKey]: pick([
              {
                rows:
                  'rows' in relSlot && Array.isArray(relSlot.rows) && relSlot.rows.length > 0
                    ? [{ a: 1 }]
                    : [],
                whole: true,
              },
              { rows: [], whole: false },
            ]),
          }
        : undefined
    const partial: Readonly<Record<string, unknown>> = {
      ...(random() < 0.5
        ? {
            outer: Option.isSome(optInner)
              ? { child: Option.some({ a: optInner.value.a }) }
              : { child: Option.none() },
          }
        : {}),
      ...(random() < 0.5
        ? {
            optList: Option.isSome(optInner)
              ? [Option.some({ a: optInner.value.a })]
              : [Option.none()],
          }
        : {}),
      ...(random() < 0.5
        ? { lines: Keyed.make(PartialLines, [{ id: 'a' }]) }
        : { lines: fullLines }),
      ...(random() < 0.5 ? { grid: fullGrid } : {}),
      ...(random() < 0.5 ? { structSet: new Set([{ a: 1 }]) } : {}),
      ...(random() < 0.5 ? { obj: env['obj'] } : {}),
      ...(partialOwner !== undefined && random() < 0.5 ? { owner: partialOwner } : {}),
    }
    const policy = pick(policies)

    type Case = readonly [node: Node.Node, isPredicate: boolean]
    const [node, isPredicate] = pick<() => Case>([
      () => {
        drawn.drew(shapes.optionField, reviewShapes.optionStruct)
        return pick<Case>([
          [Path.nodeOf($.outer), false],
          [Path.nodeOf(Rec.get($.outer, o => o.child)), false],
          [
            Path.nodeOf(
              Eq.is($.outer, Rec.make(OuterOpt, { child: Rec.make(Inner, { a: 1, b: 2 }) })),
            ),
            true,
          ],
          [Path.nodeOf(Arr.sum($.optList, each => each.b)), false],
        ])
      },
      () => {
        drawn.drew(reviewShapes.optionalKeyForeign, reviewShapes.foreignPolicy)
        return [
          Node.Call({
            op: mulOp.descriptor,
            args: [Path.nodeOf(Expr.lit(0)), Path.nodeOf($.optKey)],
          }),
          false,
        ]
      },
      () => {
        drawn.drew(reviewShapes.keyedWrites)
        const b1 = Node.binder()
        const b2 = Node.binder()
        return pick<Case>([
          [Path.nodeOf(Arr.keep($.lines, each => Ord.gt(each.qty, 2))), false],
          [Path.nodeOf(Arr.keep($.grid, each => Ord.gt(each.val, 1))), false],
          [
            Node.Rows({
              fold: patchFold,
              over: Node.RowsOver.List({ list: Path.nodeOf($.lines) }),
              where: Option.some(
                Path.nodeOf(Eq.is(Path.make(['id'], Option.some(Schema.String.ast), b1), 'b')),
              ),
              value: Option.none(),
              set: [['id', Path.nodeOf(Expr.lit(pick(['a', 'z'])))]],
              binder: b1,
            }),
            false,
          ],
          [
            Node.Rows({
              fold: patchFold,
              over: Node.RowsOver.List({ list: Path.nodeOf($.grid) }),
              where: Option.some(
                Path.nodeOf(
                  Bool.and(
                    Eq.is(Path.make(['row'], Option.some(Schema.Int.ast), b2), 0),
                    Eq.is(Path.make(['col'], Option.some(Schema.Int.ast), b2), 1),
                  ),
                ),
              ),
              value: Option.none(),
              set: [['col', Path.nodeOf(Expr.lit(0))]],
              binder: b2,
            }),
            false,
          ],
          [Path.nodeOf(Path.make(['lines', 'keyField'])), false],
          [Path.nodeOf(Eq.is(Path.make(['lines', 'keyField']), 'id')), true],
        ])
      },
      () => {
        drawn.drew(reviewShapes.setsHeld)
        return pick<Case>([
          [Path.nodeOf($.structSet), false],
          [
            Node.Call({ op: coreOps['eq.is'], args: [Path.nodeOf($.tags), Path.nodeOf(rawTags)] }),
            true,
          ],
          [Path.nodeOf(Eq.is($.structSet, [{ a: 1, b: 99 }])), true],
        ])
      },
      () => {
        drawn.drew(reviewShapes.structReflexive)
        return pick<Case>([
          [Path.nodeOf(Eq.is($.obj, $.obj)), true],
          [Path.nodeOf(Eq.in($.obj, [])), true],
          [
            Path.nodeOf(
              Bool.and(
                false,
                Expr.fromNode<W, boolean>(
                  Node.Call({ op: coreOps['eq.is'], args: [Path.nodeOf($.obj), Path.nodeOf($.i)] }),
                ),
              ),
            ),
            true,
          ],
        ])
      },
      () => {
        drawn.drew(reviewShapes.relatedEdges)
        const whereA1 = (b: Node.Binder) =>
          Path.nodeOf(Eq.is(Path.make(['a'], Option.some(Schema.Int.ast), b), 1))
        const anyRel = Expr.fromNode<W, boolean>(
          makeRelated(anyFold, { where: () => Path.nodeOf(Expr.lit(true)) }),
        )
        return pick<Case>([
          [makeRelated(findFold, { where: whereA1 }), false],
          [makeRelated(keepFold, { where: whereA1 }), false],
          [
            makeRelated(patchFold, {
              where: whereA1,
              set: () => [['a', Path.nodeOf(Expr.lit(2))]],
            }),
            false,
          ],
          [Path.nodeOf(Bool.or(true, anyRel)), true],
          [Path.nodeOf(Bool.and(false, anyRel)), true],
        ])
      },
      () => {
        drawn.drew(shapes.schemaRule, reviewShapes.foreignPolicy)
        return pick<Case>([
          [Path.nodeOf(addNumOp(0, $.n)), false],
          [Path.nodeOf(concatOp('', $.s)), false],
          [Path.nodeOf(nonNegOp(0, $.i)), false],
          [Path.nodeOf(Bool.not(Eq.among(addNumOp(0, $.n), []))), true],
          [
            Path.nodeOf(
              Bool.and(
                false,
                Eq.is(
                  Expr.fromNode<W, number | null>(
                    Node.Call({ op: ownTotalOp.descriptor, args: [Path.nodeOf($.nullI)] }),
                  ),
                  1,
                ),
              ),
            ),
            true,
          ],
        ])
      },
    ])()

    const reference = evalNode(node, env, foreign)
    const residual = evalNode(residualizeNode(node, partial, foreign, policy), env, foreign)
    let agrees = sameAnswer(reference, residual)
    if (isPredicate) {
      const verdict = judgeNode(node, partial, foreign, policy)
      agrees &&= Verdict.match(verdict, {
        True: () => !Node.isRefusal(reference) && reference === true,
        False: ({ witness }) =>
          Option.match(witness, {
            onNone: () => !Node.isRefusal(reference) && reference !== true,
            onSome: refusal => Node.isRefusal(reference) && sameAnswer(refusal, reference),
          }),
        Unknown: () => true,
      })
    }
    if (!agrees) {
      failures.push(
        inspect({ n, node, env, partial, policy: Boolean(policy), reference, residual }),
      )
    }
  }

  expect(failures.slice(0, 3), `${failures.length} disagreements`).toEqual([])
  expect(drawn.missing(), inspect(drawn.report())).toEqual([])
}, 30_000)

it('agrees across reference, specialize and judge under Abstract.facts (W12 item 20)', () => {
  const Env = Schema.Struct({
    qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    zeroToTen: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
    maybeQty: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
    optScore: Schema.Option(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
    status: Schema.Literals(['open', 'pending', 'closed']),
    note: Text.schema,
    raw: Schema.String,
    pin: Schema.Int.check(Schema.isBetween({ minimum: 4, maximum: 4 })),
  }).pipe(Expr.refine($ => Eq.isNot($.status, 'closed')))
  type FactEnv = typeof Env.Type
  const $ = Path.from(Env)
  const facts = Abstract.facts(Env)

  const random = mulberry32(seed + 20)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const drawn = shapeCounts([
    ...boundary(evaluationBoundary),
    shapes.schemaRule,
    shapes.optionField,
    shapes.untakenBranch,
    shapes.controlText,
  ])

  const failures: Array<string> = []
  let factShrinks = 0

  for (let n = 0; n < 500; n++) {
    const validEnv: FactEnv = {
      qty: pick([1, 2, 50, 100]),
      zeroToTen: pick([0, 1, 5, 10]),
      maybeQty: pick([null, 1, 40, 100]),
      optScore: pick([Option.none<number>(), Option.some(1), Option.some(25)]),
      status: pick(['open', 'pending'] as const),
      note: pick(['', 'ok', 'line\nbreak', '\t']),
      raw: pick(['clean', 'a\u0000b', '\uD800']),
      pin: 4,
    }
    if (validEnv.raw.includes('\u0000') || validEnv.note.includes('\n')) {
      drawn.drew(shapes.controlText)
    }
    drawn.drew(shapes.schemaRule, shapes.optionField)

    const mask = Math.floor(random() * 256)
    const partial: Expr.PartialEnv<FactEnv> = {
      ...(mask & 1 ? { qty: validEnv.qty } : {}),
      ...(mask & 2 ? { zeroToTen: validEnv.zeroToTen } : {}),
      ...(mask & 4 ? { maybeQty: validEnv.maybeQty } : {}),
      ...(mask & 8 ? { optScore: validEnv.optScore } : {}),
      ...(mask & 16 ? { status: validEnv.status } : {}),
      ...(mask & 32 ? { note: validEnv.note } : {}),
      ...(mask & 64 ? { raw: validEnv.raw } : {}),
      ...(mask & 128 ? { pin: validEnv.pin } : {}),
    }

    type Pair = readonly [
      Expr.Expr<FactEnv, unknown>,
      Option.Option<Expr.Expr<FactEnv, boolean | null>>,
    ]
    const [expr, pred] = pick<() => Pair>([
      () => {
        drawn.drew(shapes.untakenBranch)
        return [Expr.when(Ord.gt($.qty, 0), { then: $.note, else: $.raw }), Option.none()]
      },
      () => {
        drawn.drew(shapes.untakenBranch)
        return [
          Expr.when(Ord.gt($.zeroToTen, 0), { then: Num.add($.pin, $.qty), else: 0 }),
          Option.none(),
        ]
      },
      () => [Expr.when(Ord.gt($.maybeQty, 0), { then: 'some', else: 'none' }), Option.none()],
      () => {
        const p = Bool.and(Ord.gt($.qty, 0), Opt.isSome($.optScore))
        return [p, Option.some(p)]
      },
      () => {
        const p = Bool.or(Ord.lt($.qty, 0), Eq.is($.status, 'closed'))
        return [p, Option.some(p)]
      },
      () => {
        const p = Bool.or(Ord.gt($.qty, 0), Eq.is($.raw, 'clean'))
        return [p, Option.some(p)]
      },
      () => [Expr.matchOrElse($.status, { closed: 'done' }, 'active'), Option.none()],
    ])()

    const { expr: residual, receipt } = Expr.specialize(expr, partial, { facts })
    if (receipt.applied.length > 0) factShrinks++

    const reference = Result.merge(Expr.evalResult(expr, validEnv))
    const actual = Result.merge(Expr.evalResult(residual, validEnv))
    let agrees = sameAnswer(reference, actual)

    if (Option.isSome(pred)) {
      const verdict = Expr.judge(pred.value, partial, { facts })
      agrees &&= Verdict.match(verdict, {
        True: () => !Node.isRefusal(reference) && reference === true,
        False: ({ witness }) =>
          Option.match(witness, {
            onNone: () => !Node.isRefusal(reference) && reference !== true,
            onSome: refusal => Node.isRefusal(reference) && sameAnswer(refusal, reference),
          }),
        Unknown: () => true,
      })
    }

    if (!agrees) {
      failures.push(
        inspect({
          n,
          expr: Expr.show(expr),
          residual: Expr.show(residual),
          partial,
          validEnv,
          reference,
          actual,
        }),
      )
    }
  }

  expect(failures.slice(0, 3), `${failures.length} disagreements under Abstract.facts`).toEqual([])
  expect(drawn.missing(), inspect(drawn.report())).toEqual([])
  expect(factShrinks).toBeGreaterThan(100)
}, 30_000)
