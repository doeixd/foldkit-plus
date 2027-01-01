import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path, Rec, Verdict } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'
import { describeSchema } from '../src/operationSchema.js'
import * as Sql from '../src/sql.js'

const Point = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
})

const Home = Schema.TaggedStruct('Home', {})
const User = Schema.TaggedStruct('User', { id: Schema.String })
const Search = Schema.TaggedStruct('Search', { q: Schema.String, page: Schema.NullOr(Schema.Int) })
const Route = Schema.Union([Home, User, Search])

const makeOps = () => {
  const shiftPoint = Operation.validate(
    Operation.define({
      id: 'geom.shift',
      version: 1,
      args: [Point, Schema.Int, Schema.Int],
      returns: Point,
      nulls: 'strict',
    }),
  )

  const routeHref = Operation.validate(
    Operation.define({
      id: 'route.href',
      version: 1,
      args: [Route],
      returns: Schema.String,
      nulls: 'strict',
    }),
  )

  const impls = Operation.implementations(
    'record-ops',
    Operation.implement(shiftPoint, (point, dx, dy) => ({
      x: point.x + dx,
      y: point.y + dy,
    })),
    Operation.implement(routeHref, route => {
      switch (route._tag) {
        case 'Home':
          return '/'
        case 'User':
          return `/users/${route.id}`
        case 'Search':
          return route.page === null
            ? `/search?q=${route.q}`
            : `/search?q=${route.q}&p=${route.page}`
      }
    }),
  )

  return { shiftPoint, routeHref, impls }
}

describe('Operation.define with structs and tagged unions (#724)', () => {
  it('defines and evaluates struct-to-struct and tagged-union-to-scalar operations', () => {
    const { shiftPoint, routeHref, impls } = makeOps()
    expect(shiftPoint.descriptor.returns).toBe('object')
    expect(routeHref.descriptor.returns).toBe('text')

    const State = Schema.Struct({
      origin: Point,
      route: Route,
    })
    const $ = Path.from(State)

    const moved = Expr.evalResult(
      shiftPoint($.origin, 3, -2),
      { origin: { x: 10, y: 5 }, route: { _tag: 'Home' } },
      { foreign: impls },
    )
    expect(Result.isSuccess(moved)).toBe(true)
    if (Result.isSuccess(moved)) {
      expect(moved.success).toEqual({ x: 13, y: 3 })
    }

    const home = Expr.evalResult(
      routeHref($.route),
      { origin: { x: 0, y: 0 }, route: { _tag: 'Home' } },
      { foreign: impls },
    )
    expect(home).toEqual(Result.succeed('/'))

    const user = Expr.evalResult(
      routeHref($.route),
      { origin: { x: 0, y: 0 }, route: { _tag: 'User', id: 'ada' } },
      { foreign: impls },
    )
    expect(user).toEqual(Result.succeed('/users/ada'))

    const search = Expr.evalResult(
      routeHref($.route),
      { origin: { x: 0, y: 0 }, route: { _tag: 'Search', q: 'metakit', page: 2 } },
      { foreign: impls },
    )
    expect(search).toEqual(Result.succeed('/search?q=metakit&p=2'))
  })

  it('refuses invalid struct/union arguments and invalid or non-plain-object return values', () => {
    const { shiftPoint, routeHref, impls } = makeOps()
    const State = Schema.Struct({
      origin: Point,
      route: Route,
    })
    const $ = Path.from(State)

    const badArg = Expr.evalResult(
      shiftPoint($.origin, 1, 1),
      {
        origin: { x: 1.5, y: 2 } as unknown as Schema.Schema.Type<typeof Point>,
        route: { _tag: 'Home' },
      },
      { foreign: impls },
    )
    expect(Result.isFailure(badArg)).toBe(true)
    if (Result.isFailure(badArg)) {
      expect(badArg.failure.reason).toBe('ill-typed')
      expect(badArg.failure.detail).toContain('geom.shift@1: argument 1')
    }

    const badUnionArg = Expr.evalResult(
      routeHref($.route),
      {
        origin: { x: 0, y: 0 },
        route: { _tag: 'Unknown' } as unknown as Schema.Schema.Type<typeof Route>,
      },
      { foreign: impls },
    )
    expect(Result.isFailure(badUnionArg)).toBe(true)
    if (Result.isFailure(badUnionArg)) {
      // The read itself is refused: no member of the union says what such a value holds.
      expect(badUnionArg.failure).toMatchObject({
        reason: 'unsupported',
        detail: 'no alternative of the union takes it',
      })
    }

    const badReturnSchema = Operation.implementations(
      'fractional',
      Operation.implement(shiftPoint, () => ({ x: 1.5, y: 2 })),
    )
    const refusedReturn = Expr.evalResult(
      shiftPoint($.origin, 1, 1),
      { origin: { x: 1, y: 2 }, route: { _tag: 'Home' } },
      { foreign: badReturnSchema },
    )
    expect(Result.isFailure(refusedReturn)).toBe(true)
    if (Result.isFailure(refusedReturn)) {
      expect(refusedReturn.failure.reason).toBe('ill-typed')
      expect(refusedReturn.failure.detail).toContain('geom.shift@1: the implementation gave')
    }

    // `JSON.parse` stands for an answer whose type says nothing.
    const arrayReturn = Operation.implementations(
      'array',
      Operation.implement(shiftPoint, () => JSON.parse('[1,2]')),
    )
    const refusedArray = Expr.evalResult(
      shiftPoint($.origin, 1, 1),
      { origin: { x: 1, y: 2 }, route: { _tag: 'Home' } },
      { foreign: arrayReturn },
    )
    expect(Result.isFailure(refusedArray)).toBe(true)
    if (Result.isFailure(refusedArray)) {
      expect(refusedArray.failure.reason).toBe('ill-typed')
      expect(refusedArray.failure.detail).toContain('expected a object, got an array')
    }

    const dated: ReadonlyArray<Schema.Schema.Type<typeof Point>> = [
      Object.assign(new Date(), { x: 1, y: 2 }),
    ]
    const dateReturn = Operation.implementations(
      'date',
      Operation.implement(shiftPoint, () => dated[0]!),
    )
    const refusedDate = Expr.evalResult(
      shiftPoint($.origin, 1, 1),
      { origin: { x: 1, y: 2 }, route: { _tag: 'Home' } },
      { foreign: dateReturn },
    )
    expect(Result.isFailure(refusedDate)).toBe(true)
    if (Result.isFailure(refusedDate)) {
      expect(refusedDate.failure.reason).toBe('ill-typed')
      expect(refusedDate.failure.detail).toContain('expected a object, got object')
    }
  })

  it('supports residualize, judge, operationFingerprint, and Sql.toWhere refusal by name', async () => {
    const { shiftPoint, routeHref, impls } = makeOps()
    const State = Schema.Struct({
      origin: Point,
      route: Route,
    })
    const $ = Path.from(State)
    const isHomeHref = Eq.is(routeHref($.route), '/')

    // Residualize folds when the route is known, and keeps the call when unknown
    const folded = Path.nodeOf(
      Expr.residualize(isHomeHref, { route: { _tag: 'Home' } }, { foreign: impls }),
    )
    expect(folded._tag).toBe('Lit')
    if (folded._tag === 'Lit') {
      expect(folded.value).toBe(true)
    }

    const partial = Expr.residualize(isHomeHref, {}, { foreign: impls })
    expect(Path.nodeOf(partial)._tag).toBe('Call')

    // Judge settles when known and stays Unknown when missing
    expect(
      Verdict.isTrue(Expr.judge(isHomeHref, { route: { _tag: 'Home' } }, { foreign: impls })),
    ).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(isHomeHref, {}, { foreign: impls }))).toBe(true)

    // Judge also handles struct-returning operations
    const shiftedEquals = Eq.is(shiftPoint($.origin, 1, 0), { x: 2, y: 0 })
    expect(
      Verdict.isTrue(Expr.judge(shiftedEquals, { origin: { x: 1, y: 0 } }, { foreign: impls })),
    ).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(shiftedEquals, {}, { foreign: impls }))).toBe(true)

    // Operation.describe / compare reflect struct & tagged-union schemas
    const RouteV2 = Schema.Union([Home, User])
    const routeHrefAlt = Operation.define({
      id: 'route.href',
      version: 1,
      args: [RouteV2],
      returns: Schema.String,
    })
    expect(
      Option.isNone(
        Operation.compare(Operation.describe(routeHref), Operation.describe(routeHref)),
      ),
    ).toBe(true)
    expect(
      Option.isSome(
        Operation.compare(Operation.describe(routeHref), Operation.describe(routeHrefAlt)),
      ),
    ).toBe(true)

    // Artifact.operationFingerprint on a derived operation over a struct
    const swapPointFn = Fn.make({ p: Point }, ({ p }) =>
      Rec.make(Point, { x: p.y, y: p.x }),
    ).returns(Point)
    const swapPoint = Operation.derived({
      id: 'geom.swap',
      version: 1,
      definition: swapPointFn,
      args: ({ p }) => [p],
    })
    const fp1 = await Effect.runPromise(Artifact.operationFingerprint(swapPoint))
    const fp2 = await Effect.runPromise(Artifact.operationFingerprint(swapPoint))
    expect(fp1).toBe(fp2)
    expect(fp1).toMatch(/^sha256:[0-9a-f]{64}$/)

    const keepPointFn = Fn.make({ p: Point }, ({ p }) =>
      Rec.make(Point, { x: p.x, y: p.y }),
    ).returns(Point)
    const keepPoint = Operation.derived({
      id: 'geom.keep',
      version: 1,
      definition: keepPointFn,
      args: ({ p }) => [p],
    })
    expect(await Effect.runPromise(Artifact.operationFingerprint(keepPoint))).not.toBe(fp1)

    // Sql.toWhere refuses the foreign record operation by name (and refuses struct path reads by name)
    const sqlOpResult = Sql.toWhere(Eq.is(routeHref(null), '/'), { dialect: 'sqlite' })
    expect(Result.isFailure(sqlOpResult)).toBe(true)
    if (Result.isFailure(sqlOpResult)) {
      expect(sqlOpResult.failure.message).toContain('route.href@1')
    }

    const SqlEnv = Schema.Struct({ row: State })
    const $sql = Path.from(SqlEnv)
    const sqlPathResult = Sql.toWhere(Eq.is(routeHref($sql.row.route), '/'), { dialect: 'sqlite' })
    expect(Result.isFailure(sqlPathResult)).toBe(true)
    if (Result.isFailure(sqlPathResult)) {
      expect(sqlPathResult.failure.message).toContain('row.route')
    }
  })

  it('admits nested structs, Option, NullOr, optionalKey, arrays of scalars/structs, and Operation.derived', () => {
    const RichRecord = Schema.Struct({
      label: Schema.String,
      note: Schema.NullOr(Schema.String),
      tag: Schema.Option(Schema.String),
      extra: Schema.optionalKey(Schema.Int),
      scores: Schema.Array(Schema.Int),
      vertices: Schema.Array(Point),
      bounds: Schema.Struct({ min: Point, max: Point }),
    })

    const summarize = Operation.validate(
      Operation.define({
        id: 'geom.summarize',
        version: 1,
        args: [RichRecord],
        returns: Schema.NullOr(Point),
      }),
    )
    expect(summarize.descriptor.returns).toBe('object')
    expect(describeSchema(Point)).toBe('{ x: an integer, y: an integer }')
    expect(describeSchema(Route)).toBe(
      '{ _tag: "Home" } | { _tag: "User", id: text } | { _tag: "Search", q: text, page: an integer | null }',
    )
    expect(describeSchema(RichRecord)).toContain('Option<text>')
    expect(describeSchema(RichRecord)).toContain('an array of an integer')

    const xOfFn = Fn.make({ p: Point }, ({ p }) => p.x).returns(Schema.Int)
    const xOf = Operation.validate(
      Operation.derived({
        id: 'geom.xOf',
        version: 1,
        definition: xOfFn,
        args: ({ p }) => [p],
      }),
    )
    const State = Schema.Struct({ pt: Point })
    const $ = Path.from(State)
    const res = Expr.evalResult(
      xOf($.pt),
      { pt: { x: 42, y: 7 } },
      { foreign: Operation.implementations('derived-ops', xOf.implementation) },
    )
    expect(res).toEqual(Result.succeed(42))
  })

  interface CyclicNode {
    readonly label: string
    readonly next?: CyclicNode
  }
  const Cyclic: Schema.Schema<CyclicNode> = Schema.Struct({
    label: Schema.String,
    next: Schema.optionalKey(Schema.suspend(() => Cyclic)),
  })
  // `define` builds each; `validate`, the Schema walk, refuses it (rule 28).
  it.each([
    {
      op: Operation.define({
        id: 'bad.recordArg',
        args: [Schema.Record(Schema.String, Schema.Int)],
        returns: Schema.Int,
      }),
      message: /Operation\.define: argument 1 of "bad\.recordArg" holds Record<text, an integer>/,
    },
    {
      op: Operation.define({
        id: 'bad.recordReturn',
        args: [Schema.Int],
        returns: Schema.Record(Schema.String, Schema.Int),
      }),
      message: /Operation\.define: result of "bad\.recordReturn" holds Record<text, an integer>/,
    },
    {
      op: Operation.define({ id: 'bad.anyArg', args: [Schema.Any], returns: Schema.Int }),
      message: /Operation\.define: argument 1 of "bad\.anyArg" holds any/,
    },
    {
      op: Operation.define({
        id: 'bad.unknownReturn',
        args: [Schema.Int],
        returns: Schema.Unknown,
      }),
      message: /Operation\.define: result of "bad\.unknownReturn" holds unknown/,
    },
    {
      op: Operation.define({
        id: 'bad.nestedRecordField',
        args: [Schema.Struct({ map: Schema.Record(Schema.String, Schema.Int) })],
        returns: Schema.Int,
      }),
      message: /Operation\.define: argument 1 of "bad\.nestedRecordField"/,
    },
    {
      op: Operation.define({
        id: 'bad.nestedOpaqueField',
        args: [Schema.Struct({ at: Schema.Date })],
        returns: Schema.Int,
      }),
      message: /Operation\.define: argument 1 of "bad\.nestedOpaqueField"/,
    },
    {
      op: Operation.define({
        id: 'bad.nestedEncodedField',
        args: [Schema.Struct({ count: Schema.NumberFromString })],
        returns: Schema.Int,
      }),
      message: /Operation\.define: argument 1 of "bad\.nestedEncodedField"/,
    },
    {
      op: Operation.define({
        id: 'bad.untaggedUnion',
        args: [
          Schema.Union([Schema.Struct({ a: Schema.Int }), Schema.Struct({ b: Schema.String })]),
        ],
        returns: Schema.String,
      }),
      message: /Operation\.define: argument 1 of "bad\.untaggedUnion"/,
    },
    {
      op: Operation.define({
        id: 'bad.nestedOption',
        args: [Schema.Struct({ nested: Schema.Option(Schema.Option(Schema.String)) })],
        returns: Schema.Int,
      }),
      message: /Operation\.define: argument 1 of "bad\.nestedOption"/,
    },
    {
      op: Operation.define({ id: 'bad.cyclicStruct', args: [Cyclic], returns: Schema.Int }),
      message: /Operation\.define: argument 1 of "bad\.cyclicStruct"/,
    },
    {
      op: Operation.define({
        id: 'bad.dupTagUnion',
        args: [
          Schema.Union([
            Schema.TaggedStruct('Same', { a: Schema.Int }),
            Schema.TaggedStruct('Same', { b: Schema.String }),
          ]),
        ],
        returns: Schema.Int,
      }),
      message: /Operation\.define: argument 1 of "bad\.dupTagUnion"/,
    },
  ])(
    'still refuses $op.descriptor.id: a record, any, unknown, an opaque or encoded field, an untagged union',
    ({ op, message }) => {
      expect(() => Operation.validate(op)).toThrow(message)
    },
  )

  it('refuses NUL strings and non-finite numbers nested inside struct returns, and round-trips through Artifact', async () => {
    const Named = Schema.Struct({ name: Schema.String, score: Schema.Number })
    const makeNamed = Operation.define({
      id: 'geom.makeNamed',
      version: 1,
      args: [Schema.String],
      returns: Named,
      nulls: 'strict',
    })
    const State = Schema.Struct({ input: Schema.String })
    const $ = Path.from(State)
    const call = makeNamed($.input)

    const nulResult = Expr.evalResult(
      call,
      { input: 'x' },
      {
        foreign: Operation.implementations(
          'operation-record',
          Operation.implement(makeNamed, () => ({ name: 'a\u0000b', score: 1 })),
        ),
      },
    )
    expect(Result.isFailure(nulResult)).toBe(true)
    if (Result.isFailure(nulResult)) {
      expect(nulResult.failure.reason).toBe('unportable')
    }

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const nonFinite = Expr.evalResult(
        call,
        { input: 'x' },
        {
          foreign: Operation.implementations(
            'operation-record',
            Operation.implement(makeNamed, () => ({ name: 'ok', score: bad })),
          ),
        },
      )
      expect(Result.isFailure(nonFinite)).toBe(true)
      if (Result.isFailure(nonFinite)) {
        expect(nonFinite.failure.reason).toBe('non-finite')
      }
    }

    const encoded = await Effect.runPromise(Artifact.encodeExpr(call))
    const reg = await Effect.runPromise(Artifact.registry(makeNamed))
    const decoded = await Effect.runPromise(
      Artifact.decodeForSchema(encoded, { schema: State, result: Named, registry: reg }),
    )
    const res = Expr.evalResult(
      decoded,
      { input: 'ok' },
      {
        foreign: Operation.implementations(
          'operation-record',
          Operation.implement(makeNamed, s => ({ name: String(s), score: 42 })),
        ),
      },
    )
    expect(res).toEqual(Result.succeed({ name: 'ok', score: 42 }))
  })
})
