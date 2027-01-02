import { Effect, Option, Result, Schema as S } from 'effect'
import { expect, expectTypeOf, it } from 'vitest'
import * as RowsAgg from '@doeixd/metakit/aggregates'
import * as Relation from '../src/relation.js'
import { Eq, Node, Path } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'
import { keptExecutable, keptFingerprint } from '../src/keptHash.js'

const Required = S.Struct({ v: S.UndefinedOr(S.Int) })
const Optional = S.Struct({ v: S.optional(S.Int) })
const Source = S.Struct({ child: Required })
const Rows = S.Array(Source)
const project = Kept.map(Source, () => Path.of<typeof Source.Type>().child)
const req = Kept.filter(Required, () => true)
const opt = Kept.map(Optional, row => row)
const keepReq = Kept.pipe(Rows, project, req)
const keepOpt = Kept.pipe(Rows, project, opt)
const keepIdent = Kept.pipe(
  Rows,
  project,
  Kept.map(Required, row => row),
)
const entries = [['a', { child: { v: undefined } }] as const]
const terminal = Kept.pipe(Rows, project)
it('changes the actual row for an optional receiver and tells the two declarations apart', () => {
  expect(Kept.evaluatePipeline(keepReq, entries)).toStrictEqual(Kept.keptValue([{ v: undefined }]))
  expect(Kept.evaluatePipeline(keepOpt, entries)).toStrictEqual(Kept.keptValue([{}]))
  const a = Effect.runSync(keptFingerprint(keepIdent))
  const b = Effect.runSync(keptFingerprint(keepOpt))
  expect(a).not.toEqual(b)
  const copy = Kept.pipe(
    Rows,
    project,
    Kept.map(S.Struct({ v: S.optional(S.Int) }), row => row),
  )
  expect(Effect.runSync(keptFingerprint(copy))).toEqual(b)
})
it('preserves terminal maps and unfiltered counts', () => {
  expect(Kept.evaluatePipeline(terminal, entries)).toEqual(Kept.keptValue([{ v: null }]))
  expect(Kept.pipelineOutcome(Kept.initPipeline(terminal, entries))).toEqual(
    Kept.keptValue([{ v: null }]),
  )
  const count = Kept.pipeFold(terminal, Kept.count(Required))
  expect(Kept.evaluatePipeline(count, entries)).toEqual(Kept.keptValue(1))
  const one = Effect.runSync(keptExecutable(terminal))
  const two = Effect.runSync(keptExecutable(count))
  for (const out of [one, two]) expect(JSON.stringify(out.payload)).not.toContain('"receiver"')
})
it('declines an unidentified receiver interface while continuing to evaluate', () => {
  let calls = 0
  const check = Required.check(
    S.makeFilter(() => {
      calls++
      return true
    }),
  )
  const pipeline = Kept.pipe(
    Rows,
    project,
    Kept.filter(check, () => true),
  )
  expect(Kept.evaluatePipeline(pipeline, entries)).toStrictEqual(Kept.keptValue([{ v: undefined }]))
  expect(Result.isFailure(Effect.runSync(Effect.result(keptFingerprint(pipeline))))).toBe(true)
  expect(calls).toBe(0)
})
it('handles genuine and projected Option rows in recursive schemas', () => {
  interface Tree {
    readonly v: Option.Option<number>
    readonly next?: Tree
  }
  const Tree: S.Schema<Tree> = S.Struct({
    v: S.Option(S.Int),
    next: S.optionalKey(S.suspend(() => Tree)),
  })
  const R = S.Struct({ tree: Tree })
  const tree = { v: Option.some(4), next: { v: Option.none() } }
  const rows = [['a', { tree }] as const]
  const p = Kept.pipe(
    S.Array(R),
    Kept.map(R, () => Path.of<typeof R.Type>().tree),
    Kept.filter(Tree, () => true),
  )
  expect(Kept.evaluatePipeline(p, rows)).toStrictEqual(Kept.keptValue([tree]))
  expect(Kept.pipelineOutcome(Kept.initPipeline(p, rows))).toStrictEqual(Kept.keptValue([tree]))
})
for (const [name, pipeline] of [
  [
    'declared',
    Kept.pipe(
      Rows,
      Kept.map(Source, row => row.child),
      req,
    ),
  ],
  ['untyped', keepReq],
] as const)
  it(name + ' reads each descriptor once before receiving a mapped value', () => {
    let count = 0
    const input = new Proxy(
      { v: undefined },
      {
        getOwnPropertyDescriptor(t, key) {
          if (key === 'v') count++
          return Reflect.getOwnPropertyDescriptor(t, key)
        },
      },
    )
    expect(Kept.evaluatePipeline(pipeline, [['a', { child: input }]])).toStrictEqual(
      Kept.keptValue([{ v: undefined }]),
    )
    expect(count).toBe(1)
  })
it('a map reads the admitted number beside an Option from the same snapshot', () => {
  const Row = S.Struct({ marker: S.Option(S.Int), n: S.Int })
  const pipeline = Kept.pipe(
    S.Array(Row),
    Kept.map(Row, row => row.n),
  )
  let reads = 0
  const source = new Proxy(
    { marker: Option.some(3), n: 1 },
    {
      getOwnPropertyDescriptor(target, key) {
        const field = Reflect.getOwnPropertyDescriptor(target, key)
        return key === 'n' && field && ++reads > 1 ? { ...field, value: 2 } : field
      },
    },
  )
  expect(Kept.evaluatePipeline(pipeline, [['a', source]])).toEqual(Kept.keptValue([1]))
  expect(reads).toBe(1)
})

it('rejects a forged path without invoking getter claims', () => {
  let reads = 0
  const forged = {
    ...req,
    predicate: {
      ...req.predicate,
      input: new Proxy(req.predicate.input!, {
        get() {
          reads++
          throw new Error('getter')
        },
      }),
    },
  }
  // @ts-expect-error JavaScript can supply an unmade row term.
  expect(() => Kept.evaluatePipeline(Kept.pipe(Rows, project, forged), entries)).toThrow(/path/)
  expect(reads).toBe(0)
})

it('keeps the exact aggregate row and its receiver even after a projection', () => {
  const Marker = S.TaggedStruct('Some', { value: S.Int })
  const Child = S.Struct({ v: S.Option(Marker) })
  const Input = S.Struct({ c: Child })
  const body = RowsAgg.any(Child, row => Eq.is(row.v.value, 1))
  const fold = Kept.fromAggregate(body)
  const { rowSchema, ...bare } = body
  if (false) {
    // @ts-expect-error A bare aggregate has no declared receiver.
    Kept.fromAggregate(bare)
    // @ts-expect-error The body needs Child, not the supplied unrelated row.
    Kept.fromAggregate({ ...body, rowSchema: S.Struct({ other: S.Int }) })
  }
  expect(rowSchema).toBe(Child)
  expectTypeOf(fold).toEqualTypeOf<Kept.FoldSpec<typeof Child.Type, unknown>>()
  const pipe = Kept.pipeFold(
    Kept.pipe(
      S.Array(Input),
      Kept.map(Input, () => Path.of<typeof Input.Type>().c),
    ),
    fold,
  )
  expect(
    Kept.evaluatePipeline(pipe, [['a', { c: { v: Option.some(Marker.make({ value: 1 })) } }]]),
  ).toEqual(Kept.keptValue(true))
})
it('captures the receiving root before hash execution', () => {
  const mutable = { ...req }
  const h = keptFingerprint(Kept.pipe(Rows, project, mutable))
  Object.assign(
    mutable,
    Kept.filter(Optional, () => true),
  )
  expect(Effect.runSync(h)).toEqual(Effect.runSync(keptFingerprint(keepReq)))
})
it('rejects a claimed receiving root getter without calling it', () => {
  let calls = 0
  const forged = {
    ...req,
    predicate: {
      ...req.predicate,
      get input() {
        calls++
        return Path.forSchema(Required)
      },
    },
  }
  // @ts-expect-error JavaScript can supply an unmade row term.
  expect(() => Kept.pipe(Rows, project, forged)).toThrow(/path/)
  // A stage changed after the pipeline was built is refused by each reader of it.
  const mutable = { ...req }
  const p = Kept.pipe(Rows, project, mutable)
  Object.assign(mutable, forged)
  expect(() => Kept.evaluatePipeline(p, entries)).toThrow(/path/)
  expect(Result.isFailure(Effect.runSync(Effect.result(keptFingerprint(p))))).toBe(true)
  expect(calls).toBe(0)
})
it('binds the terminal predicate at hash request time', () => {
  const fixed = Kept.count(Required, () => true)
  const mutable = { ...fixed }
  const before = keptFingerprint(Kept.pipeFold(terminal, mutable))
  Object.assign(
    mutable,
    Kept.count(Required, () => false),
  )
  expect(Effect.runSync(before)).toEqual(
    Effect.runSync(keptFingerprint(Kept.pipeFold(terminal, fixed))),
  )
})
it('preserves the captured sort direction', () => {
  const fixed = Kept.sort(Required, [{ by: () => 1, direction: 'asc' }])
  const clause = { ...fixed.orderBy[0]! }
  const before = keptFingerprint(Kept.pipe(Rows, project, { ...fixed, orderBy: [clause] }))
  Object.assign(clause, { direction: 'desc' })
  expect(Effect.runSync(before)).toEqual(
    Effect.runSync(keptFingerprint(Kept.pipe(Rows, project, fixed))),
  )
})
it('distinguishes declarations with identical constant map terms', () => {
  const optional = Kept.pipe(
    Rows,
    project,
    Kept.map(Optional, () => 1),
  )
  const required = Kept.pipe(
    Rows,
    project,
    Kept.map(Required, () => 1),
  )
  expect(Effect.runSync(keptFingerprint(optional))).not.toEqual(
    Effect.runSync(keptFingerprint(required)),
  )
})
it('a child path cannot be used as a receiving root', () => {
  const forged = { ...req, predicate: { ...req.predicate, input: Path.forSchema(Source).child } }
  // @ts-expect-error JavaScript can supply an unmade row term.
  expect(() => Kept.pipe(Rows, project, forged)).toThrow(/root/)
  // A stage changed after the pipeline was built is refused by each reader of it.
  const mutable = { ...req }
  const p = Kept.pipe(Rows, project, mutable)
  Object.assign(mutable, forged)
  expect(() => Kept.evaluatePipeline(p, entries)).toThrow(/root/)
  expect(() => Kept.evaluatePipeline(p, [])).toThrow(/root/)
  expect(() => Kept.initPipeline(p, [])).toThrow(/root/)
  expect(Result.isFailure(Effect.runSync(Effect.result(keptFingerprint(p))))).toBe(true)
})

const Parent = S.Struct({ id: S.Int })
const Line = S.Struct({ owner: S.Int })
const relates = Relation.define({
  name: 'lines',
  from: Line,
  by: r => r.owner,
  to: Parent,
  key: p => p.id,
})
const matches = Kept.count(Line, () => true)
const joinDigest = () => Effect.runSync(keptFingerprint(Kept.join(relates, matches)))

it('captures a join fold before its effect runs', () => {
  const mutable = { ...matches }
  const pending = keptFingerprint(Kept.join(relates, mutable))
  Object.assign(
    mutable,
    Kept.count(Line, () => false),
  )
  expect(Effect.runSync(keptFingerprint(Kept.join(relates, mutable)))).not.toEqual(joinDigest())
  expect(Effect.runSync(pending)).toEqual(joinDigest())
})

it('captures a term and its binder together', () => {
  const term = { ...matches.where! }
  // @ts-expect-error A copied term is syntax only. It cannot be run.
  const pending = keptFingerprint(Kept.join(relates, { ...matches, where: term }))
  Object.assign(term, { binder: Node.binder() })
  expect(Effect.runSync(pending)).toEqual(joinDigest())
})

it('refuses an unmade relation before reading its claims', () => {
  const join = Kept.join(relates)
  let reads = 0
  const fake = new Proxy(relates, {
    get(target, key, receiver) {
      reads++
      return Reflect.get(target, key, receiver)
    },
  })
  const result = Effect.runSync(Effect.result(keptFingerprint({ ...join, relation: fake })))
  expect(result).toMatchObject({ _tag: 'Failure', failure: { reason: 'opaque' } })
  expect(reads).toBe(0)
})

it('does not execute row syntax accessors when hashing', () => {
  let calls = 0
  const term = {
    ...matches.where!,
    get binder() {
      calls++
      return undefined
    },
  }
  // @ts-expect-error A copied term is not executable.
  const pending = keptFingerprint(Kept.join(relates, { ...matches, where: term }))
  expect(Effect.runSync(Effect.result(pending))).toMatchObject({
    _tag: 'Failure',
    failure: { reason: 'opaque' },
  })
  expect(calls).toBe(0)
})
