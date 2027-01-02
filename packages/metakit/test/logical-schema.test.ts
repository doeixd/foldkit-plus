/**
 * A read with no Schema of its own, given the one its place declares: it takes
 * it exactly where the conversion to the logical domain gives what that
 * Schema's own read gives, and says nothing where it may give another.
 */
import { describedPath } from '../src/build.js'
import { BigDecimal, DateTime, Duration, Effect, HashSet, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Compile from '../src/compile.js'
import * as Sql from '../src/sql.js'
import { heldFormOf } from '../src/heldForms.js'
import { heldKindOf } from '../src/heldKind.js'
import { Arr, Eq, Expr, Node, Opt, Path, Sets } from '../src/index.js'
import { toLogicalValue } from '../src/logicalDomain.js'
import { readsLogically, resultOf } from '../src/logicalSchema.js'
import { readBy } from '../src/readBy.js'
import { isNullOp } from '../src/ops/optOps.js'
import { UNDECLARED_OPTION } from '../src/portable.js'
import { freeRead } from '../src/readPlan.js'

const Line = Schema.Struct({ id: Schema.Int, on: Schema.Boolean })
interface Tree {
  readonly n: number
  readonly kids: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  n: Schema.Int,
  kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
})
const time = DateTime.makeUnsafe(0)

/** Each Schema, a value of it, whether the conversion keeps that value, whether it takes it, and whether the Schema says what it gives. */
const rows: ReadonlyArray<
  readonly [
    name: string,
    schema: Schema.Top,
    value: unknown,
    kept: boolean,
    taken: boolean,
    said: boolean,
  ]
> = [
  ['a number', Schema.Int, 1, true, true, true],
  ['a literal', Schema.Literals(['a', 'b']), 'a', true, true, true],
  ['a record', Line, { id: 1, on: true }, true, true, false],
  ['a list', Schema.Array(Line), [{ id: 1, on: true }], true, true, false],
  ['a keyed list', Arr.keyed(Line, row => row.id), [{ id: 1, on: true }], true, true, false],
  ['a tree', Tree, { n: 1, kids: [{ n: 2, kids: [] }] }, true, true, false],
  ['a time', Schema.Struct({ at: Schema.DateTimeUtc }), { at: time }, true, true, false],
  ['a span', Schema.Struct({ of: Schema.Duration }), { of: Duration.millis(1) }, true, true, false],
  [
    'a decimal',
    Schema.Struct({ d: Schema.BigDecimal }),
    { d: BigDecimal.make(1n, 0) },
    true,
    true,
    false,
  ],
  [
    'an Option inside',
    Schema.Struct({ v: Schema.Option(Schema.Int) }),
    { v: Option.some(1) },
    false,
    true,
    false,
  ],
  [
    'Options in a list',
    Schema.Array(Schema.Option(Schema.Int)),
    [Option.none()],
    false,
    true,
    true,
  ],
  ['a set', Sets.of(Schema.Int), new Set([2, 1]), false, true, true],
  ['a set as Effect holds it', Schema.HashSet(Schema.Int), HashSet.make(1), false, true, true],
  [
    'an undefined inside',
    Schema.Struct({ v: Schema.UndefinedOr(Schema.Int) }),
    { v: undefined },
    false,
    true,
    false,
  ],
  ['a bigint', Schema.Struct({ v: Schema.BigInt }), { v: 1n }, false, false, false],
]

describe('what the conversion does to the values of a Schema', () => {
  it.each(rows)('%s', (name, schema, value, kept, taken, said) => {
    const { ast } = schema
    const given = toLogicalValue(value, 'here')
    expect(Node.isRefusal(given)).toBe(!taken)
    expect(given === value).toBe(kept)
    expect(readsLogically(ast)).toBe(taken)
    expect(resultOf(freeRead(1), Option.some(ast))).toEqual(said ? Option.some(ast) : Option.none())
    const declared = { ...freeRead(1), terminal: 'declared' } as const
    expect(resultOf(declared, Option.some(ast))).toEqual(Option.some(ast))
    const typedRead = () => Path.from(Schema.Struct({ p: schema })).p
    // No path is built through a set only Effect declares: `Sets.of` is the one a term reads.
    if (said && name !== 'a set as Effect holds it')
      expect(Expr.evaluate(typedRead() as never, { p: value } as never)).toEqual(given)
  })

  it('a record with a key it does not declare is why a record is not said', () => {
    const stored = { p: { id: 1, on: true, extra: 2 } }
    expect(Expr.evaluate(Path.from(Schema.Struct({ p: Line })).p, stored)).toEqual({
      id: 1,
      on: true,
    })
    expect(Expr.evaluate(Path.of<typeof stored>().p, stored)).toEqual(stored.p)
  })

  it('opens the Option a read ends on, and asks only of what is inside', () => {
    const one = Option.some(Schema.Option(Schema.Int).ast)
    expect(resultOf(freeRead(1), one)).toEqual(one)
    const two = Option.some(Schema.Option(Schema.Array(Schema.Option(Schema.Int))).ast)
    expect(resultOf(freeRead(1), two)).toEqual(two)
    const inside = Option.some(Schema.Option(Schema.Array(Line)).ast)
    expect(resultOf(freeRead(1), inside)).toEqual(Option.none())
  })

  it('says nothing of a value whose Schema says nothing', () => {
    expect(readsLogically(Schema.Unknown.ast)).toBe(false)
    expect(readsLogically(Schema.Struct({ v: Schema.Unknown }).ast)).toBe(false)
    // An Option there is opened, and a check on the record around it may have asked for one.
    expect(resultOf(freeRead(1), Option.some(Schema.Struct({ v: Schema.Unknown }).ast))).toEqual(
      Option.none(),
    )
  })

  it.each([
    Schema.DateTimeUtc,
    Schema.Date,
    Schema.Duration,
    Schema.BigDecimal,
    Schema.ReadonlySet(Schema.Int),
    Schema.HashSet(Schema.Int),
    Schema.DateTimeZoned,
    Schema.TimeZone,
  ])('names a declaration as `heldFormOf` does (%#)', ({ ast }) => {
    const form = Option.match(heldFormOf(ast), { onNone: () => undefined, onSome: f => f._tag })
    expect(heldKindOf(ast)).toBe(form === 'Refused' ? undefined : form)
  })
})

describe('who asks it', () => {
  const Env = Schema.Struct({
    row: Schema.Struct({ on: Schema.Boolean, v: Schema.Option(Schema.Int) }),
  })
  type Row = typeof Env.Type.row

  it('a decoder admits a free read whose converted value fits the result', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(Path.of<typeof Env.Type>().row.on))
    const read = await Effect.runPromise(
      Artifact.decodeExpr(wire, {
        env: Env.fields,
        result: Schema.Boolean,
        allowUntypedReads: true,
      }),
    )
    expect(Expr.evaluate(read, { row: { on: true, v: Option.none() } })).toBe(true)
  })

  it('a decoder admits a converted read that carries the Schema of what it gives', async () => {
    const typed = Path.nodeOf(Path.from(Env).row.on)
    if (!Node.$is('Path')(typed)) throw new Error('not a path')
    const forms = { ...typed.forms, terminal: 'logical' } as const
    const node = describedPath({
      segments: typed.segments,
      ast: resultOf(forms, Option.some(Schema.Boolean.ast)),
      forms,
    })
    const wire = await Effect.runPromise(Artifact.encodeExpr(Expr.fromNode(node)))
    const read = await Effect.runPromise(
      Artifact.decodeExpr(wire, { env: Env.fields, result: Schema.Boolean }),
    )
    expect(Node.key(Path.nodeOf(read))).toBe(Node.key(node))
  })

  it('and one of a record that holds an Option, which answers as the typed read does', async () => {
    const wire = await Effect.runPromise(Artifact.encodeExpr(Path.of<typeof Env.Type>().row))
    const read = await Effect.runPromise(
      Artifact.decodeExpr(wire, {
        env: Env.fields,
        result: Env.fields.row,
        allowUntypedReads: true,
      }),
    )
    for (const v of [Option.some(1), Option.none<number>()]) {
      const env = { row: { on: true, v } }
      expect(Expr.evaluate(read, env)).toEqual(Expr.evaluate(Path.from(Env).row, env))
    }
  })

  it('and refuses one whose value the conversion refuses', async () => {
    const Big = Schema.Struct({ row: Schema.Struct({ on: Schema.Boolean, big: Schema.BigInt }) })
    const wire = await Effect.runPromise(Artifact.encodeExpr(Path.of<typeof Big.Type>().row))
    const read = Effect.result(
      Artifact.decodeExpr(wire, {
        env: Big.fields,
        result: Big.fields.row,
        allowUntypedReads: true,
      }),
    )
    expect(await Effect.runPromise(read)).toMatchObject({ _tag: 'Failure' })
  })

  it('a whole read placed at a typed scalar goes to an artifact and back with its Schema', async () => {
    const term = Expr.lift(Path.from(Env).row.on, Path.root<boolean>())
    const wire = await Effect.runPromise(Artifact.encodeExpr(term))
    const read = await Effect.runPromise(
      Artifact.decodeExpr(wire, { env: Env.fields, result: Schema.Boolean }),
    )
    expect(Node.key(Path.nodeOf(read))).toBe(Node.key(Path.nodeOf(term)))
  })

  it('a whole read placed at a place read by its Schema is the read of that place', () => {
    const { row } = Path.from(Env)
    const at = (term: Expr.Expr<typeof Env.Type, unknown>) => {
      const node = Path.nodeOf(term)
      return Node.$is('Path')(node) ? node.ast : undefined
    }
    expect(at(Expr.lift(row.on, Path.root<boolean>()))).toEqual(Option.some(Schema.Boolean.ast))
    expect(at(Path.compose(row, Path.root<Row>()))).toEqual(Option.some(Env.fields.row.ast))
    expect(() => Expr.lift(row, Path.root<Row>())).toThrow('is read by its Schema')
  })

  it('a loaded definition gives a free read its Schema only where the value is kept', () => {
    const free = Path.of<{ readonly state: Row }>().state
    const written = (value: Expr.Expr<{ readonly state: Row }, unknown>) => ({
      target: ['on'],
      value,
    })
    const step = readBy(
      { when: Eq.is(free.on, true), writes: [written(free.v), written(free)], emits: [] },
      { state: Option.some(Env.fields.row), input: Option.none(), supplied: Option.none() },
    )
    const schemaOf = (node: Node.Node) => (Node.$is('Path')(node) ? node.ast : undefined)
    const when = Path.nodeOf(step.when)
    const [read] = Node.$is('Call')(when) ? when.args : []
    expect(read && schemaOf(read)).toEqual(Option.some(Schema.Boolean.ast))
    expect(
      step.writes.map(({ value }) => Option.isSome(schemaOf(Path.nodeOf(value)) ?? Option.none())),
    ).toEqual([true, false])
  })
})

describe('a set Effect declares', () => {
  const held = new Set([Option.some(2), Option.some(1)])
  it.each([
    ['ReadonlySet', Schema.ReadonlySet(Schema.Option(Schema.Int)), held],
    ['HashSet', Schema.HashSet(Schema.Option(Schema.Int)), HashSet.fromIterable(held)],
  ])('is converted by a page as evaluation converts it, inside a record (%s)', (_, members, s) => {
    const One = Schema.Struct({ s: members, n: Schema.Int })
    const Two = Schema.Union([One, Schema.Struct({ s: Schema.Int, m: Schema.Int })])
    for (const lifted of [
      Path.from(Schema.Struct({ row: One })).row,
      Path.from(Schema.Struct({ row: Two })).row,
    ]) {
      const value = { row: { s, n: 1 } }
      const converted = { s: [1, 2], n: 1 }
      expect(Expr.evaluate(lifted, value)).toEqual(converted)
      expect(Compile.expr(lifted)(value)).toEqual({ ok: true, value: converted })
      const plain = { row: { s: new Set([{ _tag: 'Some', value: 1 }]), n: 1 } }
      expect(Compile.expr(lifted)(plain)).toEqual({ ok: true, value: { s: [1], n: 1 } })
    }
  })
})

describe('a node cannot claim what its read does not give', () => {
  const Boxed = Schema.Struct({ v: Schema.Option(Schema.Int) })
  const logical = { positions: ['exact', 'exact'], terminal: 'logical' } as const
  const made = (schema: Schema.Top, terminal: 'logical' | 'declared') => () =>
    describedPath({
      segments: ['x'],
      ast: Option.some(schema.ast),
      forms: { ...logical, terminal },
    })

  it('refuses a converted read with a Schema the conversion changes, and keeps one it does not', () => {
    expect(made(Boxed, 'logical')).toThrow(/no Schema of a value the read converts/)
    expect(made(Boxed, 'declared')().ast).toEqual(Option.some(Boxed.ast))
    // Only the walk's answer lets a Schema in, never a caller's word for it.
    const plain = Schema.Record(Schema.String, Schema.Int)
    expect(made(plain, 'logical')).toThrow(/no Schema of a value the read converts/)
    expect(resultOf(logical, Option.some(plain.ast))).toEqual(Option.some(plain.ast))
    expect(made(plain, 'logical')().ast).toEqual(Option.some(plain.ast))
  })
})

describe('a typed read whose artifact lost what its read is', () => {
  const Held = Schema.Struct({ row: Schema.Struct({ v: Schema.Option(Schema.Int) }) })
  it.each([
    ['says nothing of it', undefined, /carries no forms/],
    [
      'says it converts',
      { positions: ['exact', 'exact'], terminal: 'logical' },
      /logical terminal/,
    ],
  ])('is refused where the artifact %s', async (_, forms, reason) => {
    const wire = JSON.parse(
      JSON.stringify(await Effect.runPromise(Artifact.encodeExpr(Path.from(Held).row))),
    )
    for (const node of wire.nodes) {
      delete node.forms
      if (forms !== undefined) node.forms = forms
    }
    const decoded = Artifact.decodeExpr(wire, { env: Held.fields, result: Held.fields.row })
    const failed = await Effect.runPromise(Effect.flip(decoded))
    expect(failed.message).toMatch(reason)
  })
})

describe('a Schema that builds another at every depth', () => {
  /** Counts how often it is opened, and stops the test where nothing else does. */
  const endless = () => {
    const opened = { count: 0 }
    const next = (): Schema.Codec<unknown> =>
      Schema.Struct({
        v: Schema.Int,
        next: Schema.suspend(() => {
          if (++opened.count > 100_000) throw new Error('never ends')
          return next()
        }),
      })
    return { opened, schema: next() }
  }

  it('is read as one that says nothing of its values', () => {
    expect(readsLogically(endless().schema.ast)).toBe(false)
    expect(resultOf(freeRead(1), Option.some(endless().schema.ast))).toEqual(Option.none())
  })

  it('still compiles, and refuses an Option it does not declare, as evaluation does', () => {
    const { schema } = endless()
    const { outer } = Path.from(Schema.Struct({ outer: schema }))
    const read = Compile.expr(outer)
    const plain = { outer: { v: 1, next: { v: 2, next: 3 } } }
    expect(read(plain)).toEqual({ ok: true, value: plain.outer })
    expect(Expr.evalResult(outer, plain)).toEqual(Result.succeed(plain.outer))
    const wrapped = { outer: { v: 1, next: { v: 2, next: Option.some(3) } } }
    const refusal = { detail: UNDECLARED_OPTION }
    expect(read(wrapped)).toMatchObject({ ok: false, refusal })
    expect(Expr.evalResult(outer, wrapped)).toMatchObject({ failure: refusal })
  })
})

it('asks a Schema once, however many reads end on it', () => {
  const { ast } = Schema.Struct({ n: Schema.Int })
  const { propertySignatures } = ast
  let asked = 0
  Object.defineProperty(ast, 'propertySignatures', {
    get: () => {
      asked++
      return propertySignatures
    },
  })
  resultOf(freeRead(1), Option.some(ast))
  const first = asked
  expect(first).toBeGreaterThan(0)
  for (let i = 0; i < 5; i++) resultOf(freeRead(1), Option.some(ast))
  expect(asked).toBe(first)
})

it('a statement asks a struct for its presence by its place, whatever the read gives', () => {
  const Held = Schema.Struct({ n: Schema.Int, v: Schema.Option(Schema.Int) })
  const { p } = Path.from(Schema.Struct({ p: Schema.NullOr(Held) }))
  const options = { dialect: 'sqlite', rowPrefix: Path.root<unknown>() } as const
  const declared = Sql.toWhere(Opt.isNone(p), options)
  expect(Result.isSuccess(declared)).toBe(true)
  expect(Sql.toWhere(Opt.isNone(Path.compose(p, Path.root<unknown>())), options)).toEqual(declared)
  // A read that converts carries no Schema, and still knows its place by its root.
  if (!Node.$is('Path')(Path.nodeOf(p))) throw new Error('not a path')
  const free = describedPath({ ...Path.nodeOf(p), ast: Option.none(), forms: freeRead(1) })
  expect(Sql.toWhere(Expr.fromNode(Node.Call({ op: isNullOp, args: [free] })), options)).toEqual(
    declared,
  )
})

it('a page refuses a plain Some record where its Schema does not say whether it is an Option', () => {
  const some = { _tag: 'Some', value: 1 }
  const at = (place: 'undecided' | null) =>
    toLogicalValue(some, 'here', { guide: { guide: [], at: place } })
  expect(at(null)).toEqual(some)
  expect(at('undecided')).toMatchObject({ reason: 'unsupported', at: 'here' })
})
