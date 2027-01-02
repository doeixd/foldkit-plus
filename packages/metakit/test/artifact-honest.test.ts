/**
 * An honest artifact is read back, and only an honest one. Each term reads one
 * subject; each subject is asked plain and as every Schema that may hold it
 * otherwise (nullable, an `Option`, an omitted field, suspended, and one in
 * another). For each cell: the decoded term has the term's hash and gives its
 * answers, where the subject is there and where it is not; and the artifact with
 * the form of any position changed is refused by name. The sender and the
 * receiver each ask the Schema what a place is, so a wrapper only one of them
 * opens shows here.
 * `pnpm mutate packages/metakit/test/artifact-honest.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Str,
  Time,
  Transition,
} from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { fromWire } from '../src/wireRead.js'
import { coreOps } from '../src/build.js'
import { HELD_READS } from '../src/heldRead.js'
import * as Keyed from '../src/keyed.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import { agrees, referenceOutcome } from './support/holdLaw.js'

const attempt = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.result(effect))
const viaJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

/** A term over a subject that may be absent, whatever environment holds it. */
type Term<A> = <E>(x: Path.PathAccessor<E, A | null>) => Expr.Expr<E, unknown>

/** The terms asked of one subject, and two values it may have. */
interface Subject<S extends Schema.Top> {
  readonly schema: S
  readonly values: readonly [S['Type'], S['Type']]
  readonly terms: Readonly<Record<string, Term<S['Type']>>>
  /** What a term gives, where the decoder must know it: a record a term makes says how its fields are held. */
  readonly results?: Readonly<Record<string, Schema.Top>>
}
const subject = <S extends Schema.Top>(given: Subject<S>): Subject<Schema.Top> =>
  // cast: a term is only ever given a path to this subject's own Schema.
  given as unknown as Subject<Schema.Top>

const Message = Schema.Union([
  Schema.TaggedStruct('Set', { count: Schema.Int, who: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct('Name', { label: Schema.String }),
])
const Line = Schema.Struct({ n: Schema.Int, says: Message })
const Lines = Arr.keyed(Line, line => line.n)
/** Two variants that declare each field, and none of them alike. */
const Shape = Schema.Union([
  Schema.TaggedStruct('Round', {
    size: Schema.Int,
    left: Schema.optionalKey(Schema.Int),
    held: Schema.Option(Schema.Int),
    box: Schema.NullOr(Schema.Struct({ z: Schema.Int })),
  }),
  Schema.TaggedStruct('Named', {
    size: Schema.String,
    left: Schema.Int,
    held: Schema.Int,
    box: Schema.Struct({ z: Schema.String }),
  }),
])
interface Tree {
  readonly n: number
  readonly next: Tree | null
  readonly kids: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  n: Schema.Int,
  next: Schema.NullOr(Schema.suspend(() => Tree)),
  kids: Schema.Array(Schema.suspend(() => Tree)),
})

/** Schemas that give themselves again: as a member of their own union, and as the value of an `Option`. */
const Again: Schema.Codec<number> = Schema.Union([Schema.Int, Schema.suspend(() => Again)])
const Chain: Schema.Codec<Option.Option<unknown>> = Schema.suspend(() => Schema.Option(Chain))

const set = { _tag: 'Set', count: 1, who: null } as const
const name = { _tag: 'Name', label: 'a' } as const
const round = { _tag: 'Round', size: 1, held: Option.none(), box: null } as const
const named = { _tag: 'Named', size: 'a', left: 2, held: 3, box: { z: 'b' } } as const
const leaf: Tree = { n: 1, next: null, kids: [] }

const subjects: ReadonlyArray<Subject<Schema.Top>> = [
  subject({
    schema: Schema.Int,
    values: [1, 3],
    terms: {
      'Num.add': x => Num.add(x, 1),
      'Num.sub': x => Num.sub(x, 1),
      'Num.mul': x => Num.mul(x, 2),
      'Num.neg': x => Num.neg(x),
      'Num.min': x => Num.min(x, 2),
      'Num.max': x => Num.max(x, 2),
      'Num.abs': x => Num.abs(x),
      'Num.clamp': x => Num.clamp(x, 0, 2),
      'Num.div': x => Num.div(x, 2, { rounding: 'toward-zero' }),
      'Num.rem': x => Num.rem(x, 2),
      'Num.mulScaled': x => Num.mulScaled(x, 10, { shift: 1 }),
      'Time.addDays': x => Time.addDays(x, 1),
      'Time.addMonths': x => Time.addMonths(x, 1),
      'Time.daysBetween': x => Time.daysBetween(x, 9),
      'Time.startOfMonth': x => Time.startOfMonth(x),
      'Time.overlaps': x => Time.overlaps(x, 5, 2, 4),
      'Arr.make': x => Arr.make(Schema.Array(Schema.NullOr(Schema.Int)), [x, 2]),
      'Ord.lt': x => Ord.lt(x, 2),
      'Ord.lte': x => Ord.lte(x, 2),
      'Ord.gt': x => Ord.gt(x, 2),
      'Ord.gte': x => Ord.gte(x, 2),
      'Ord.between': x => Ord.between(x, 0, 2),
      'Eq.is': x => Eq.is(x, 1),
      'Eq.among': x => Eq.among(x, [1, 2]),
      'Eq.inSet': x => Eq.inSet(x, [1, 2]),
      'Eq.equals': x => Eq.equals(x, x),
      'Opt.isSome': x => Opt.isSome(x),
      'Opt.getOrElse': x => Opt.getOrElse(x, 0),
      'Opt.map': x => Opt.map(x, v => Num.add(v, 1)),
      'Opt.match': x => Opt.match(x, { onNone: () => 0, onSome: v => Num.add(v, 1) }),
    },
  }),
  subject({
    schema: Schema.String,
    values: ['a', 'bc'],
    terms: {
      'Str.len': x => Str.len(x),
      'Str.concat': x => Str.concat(x, 'z'),
      'Str.startsWith': x => Str.startsWith(x, 'a'),
      'Str.endsWith': x => Str.endsWith(x, 'a'),
      'Str.contains': x => Str.contains(x, 'a'),
      'Str.trim': x => Str.trim(x),
      'Str.lt': x => Str.lt(x, 'b'),
      'Str.lte': x => Str.lte(x, 'b'),
      'Str.gt': x => Str.gt(x, 'b'),
      'Str.gte': x => Str.gte(x, 'b'),
      'Str.lowerAscii': x => Str.lowerAscii(x),
      'Str.upperAscii': x => Str.upperAscii(x),
    },
  }),
  subject({
    schema: Schema.Boolean,
    values: [true, false],
    terms: {
      'Bool.not': x => Bool.not(x),
      'Bool.and': x => Bool.and(x, true),
      'Bool.or': x => Bool.or(x, false),
      'Expr.when': x => Expr.when(x, { then: 1, else: 2 }),
    },
  }),
  subject({
    schema: Schema.Literals(['a', 'b']),
    values: ['a', 'b'],
    terms: { 'Expr.matchOrElse': x => Expr.matchOrElse(x, { a: 1 }, 2) },
  }),
  subject({
    schema: Schema.Array(Schema.Int),
    values: [[1, 3], []],
    terms: {
      'Arr.any': x => Arr.any(x, i => Ord.gt(i, 1)),
      'Arr.every': x => Arr.every(x, i => Ord.gt(i, 1)),
      'Arr.count': x => Arr.count(x, i => Ord.gt(i, 1)),
      'Arr.keep': x => Arr.keep(x, i => Ord.gt(i, 1)),
      'Arr.count of all': x => Arr.count(x),
      'Arr.isEmpty': x => Arr.isEmpty(x),
      'Arr.has': x => Arr.has(x, 1),
      'Arr.at': x => Arr.at(x, 0),
      'Arr.with': x => Arr.with(x, 0, 2),
    },
  }),
  subject({
    schema: Sets.of(Schema.String),
    values: [new Set(['a', 'b']), new Set<string>()],
    terms: {
      'Sets.union': x => Sets.union(x, ['c']),
      'Sets.intersect': x => Sets.intersect(x, ['a']),
      'Sets.difference': x => Sets.difference(x, ['a']),
      'Sets.include': x => Sets.include(x, 'c'),
      'Sets.exclude': x => Sets.exclude(x, 'a'),
    },
  }),
  subject({
    schema: Lines,
    values: [
      Keyed.make(Lines, [
        { n: 1, says: set },
        { n: 2, says: name },
      ]),
      Keyed.make(Lines, []),
    ],
    terms: { 'a fold over keyed rows': x => Arr.any(x, i => Eq.is(i.n, 1)) },
  }),
  subject({
    schema: Schema.Array(Line),
    values: [
      [
        { n: 1, says: set },
        { n: 2, says: name },
      ],
      [],
    ],
    terms: {
      'Arr.sum': x => Arr.sum(x, i => i.n),
      'Arr.max': x => Arr.max(x, i => i.n),
      'Arr.find': x => Arr.find(x, i => Eq.is(i.n, 1)),
      'Rec.get': x =>
        Rec.get(
          Arr.find(x, i => Eq.is(i.n, 1)),
          i => i.n,
        ),
      'Arr.countDistinct': x => Arr.countDistinct(x, i => i.n),
      'a case in a fold': x =>
        Arr.any(x, i => Expr.matchTags(i.says, { Set: s => Ord.gt(s.count, 0) }, false)),
    },
  }),
  subject({
    schema: Line,
    values: [
      { n: 1, says: set },
      { n: 2, says: name },
    ],
    terms: {
      'a field': x => Num.add(x.n, 1),
      'the whole': x => Opt.isSome(x),
      'Rec.pick': x => Rec.pick(x, line => [line.n]),
      'a case on a field': x => Expr.matchTags(x.says, { Set: s => s.count }, 0),
    },
    results: { 'Rec.pick': Schema.NullOr(Schema.Struct({ n: Schema.Int })) },
  }),
  subject({
    schema: Tree,
    values: [leaf, { n: 2, next: leaf, kids: [leaf] }],
    terms: {
      'a field past one Suspend': x => Num.add(x.next.n, 1),
      'a field past two': x => Opt.isSome(x.next.next.n),
      'a fold over suspended elements': x => Arr.any(x.kids, kid => Eq.is(kid.n, 1)),
    },
  }),
  subject({
    schema: Again,
    values: [1, 3],
    terms: {
      'a member met again': x => Num.add(x, 1),
      'whether one met again is there': x => Opt.isSome(x),
    },
  }),
  subject({
    schema: Message,
    values: [set, name],
    terms: {
      'Expr.matchTags': x => Expr.matchTags(x, { Set: s => s.count }, 0),
      'the narrowed whole': x => Expr.matchTags(x, { Set: s => Opt.isSome(s) }, false),
      'a nullable field of a case': x => Expr.matchTags(x, { Set: s => s.who }, 'z'),
    },
  }),
  subject({
    schema: Shape,
    values: [round, named],
    terms: {
      'a field two variants declare otherwise': x => Opt.isSome(x.size),
      'one a variant may leave out': x => Opt.getOrElse(x.left, 0),
      'one a variant holds in an `Option`': x => Opt.getOrElse(x.held, 0),
      'a field below one': x => Opt.isSome(x.box.z),
      'one read in its case': x => Expr.matchTags(x, { Round: s => s.size }, 0),
    },
  }),
]

/** A Schema that may hold a subject otherwise, how it holds a value, and what it holds for none. */
interface Holder {
  readonly schema: (inner: Schema.Top) => Schema.Top
  readonly held: (value: unknown) => unknown
  readonly none: Option.Option<unknown>
}
const same = (value: unknown): unknown => value
/** What stands for a field left out. */
const LEFT_OUT = Symbol('left out')
const later = (inner: Schema.Top): Schema.Top => Schema.suspend(() => inner)
const holders: Readonly<Record<string, Holder>> = {
  plain: { schema: inner => inner, held: same, none: Option.none() },
  NullOr: { schema: Schema.NullOr, held: same, none: Option.some(null) },
  Option: { schema: Schema.Option, held: Option.some, none: Option.some(Option.none()) },
  optionalKey: { schema: Schema.optionalKey, held: same, none: Option.some(LEFT_OUT) },
  optional: { schema: Schema.optional, held: same, none: Option.some(undefined) },
  suspend: { schema: later, held: same, none: Option.none() },
  'NullOr(suspend)': {
    schema: inner => Schema.NullOr(later(inner)),
    held: same,
    none: Option.some(null),
  },
  'suspend(NullOr)': {
    schema: inner => later(Schema.NullOr(inner)),
    held: same,
    none: Option.some(null),
  },
  'Option(suspend)': {
    schema: inner => Schema.Option(later(inner)),
    held: Option.some,
    none: Option.some(Option.none()),
  },
  'suspend(Option)': {
    schema: inner => later(Schema.Option(inner)),
    held: Option.some,
    none: Option.some(Option.none()),
  },
  'optionalKey(NullOr)': {
    schema: inner => Schema.optionalKey(Schema.NullOr(inner)),
    held: same,
    none: Option.some(LEFT_OUT),
  },
}

const cells = subjects.flatMap(({ schema, values, terms, results }) =>
  Object.entries(terms).flatMap(([term, make]) =>
    Object.entries(holders).map(([at, holder]) => ({
      name: `${term}, ${at}`,
      make,
      schema,
      values,
      holder,
      result: results?.[term] ?? Schema.Unknown,
    })),
  ),
)

/** Every operator a term of the table calls. */
const asked = new Set<string>()

/** Operators no term of a reader's makes, and what does. */
const unasked: Readonly<Record<string, string>> = {
  'arr.move': 'a write that moves a row of a list (`Transition.move`)',
  'value.as': 'written by a composition alone; its guide is asked in artifact-guide.test.ts',
}

describe('an honest artifact is read back, and only an honest one', () => {
  it.each(cells)('$name', async ({ make, schema, values, holder, result }) => {
    const Held = Schema.Struct({ x: holder.schema(schema) })
    const env = { row: Held }
    const none = Option.toArray(holder.none).map(x => ({ row: x === LEFT_OUT ? {} : { x } }))
    // cast: a row whose field is left out is one the struct takes where the holder's Schema says so.
    const envs = [
      ...values.map(value => ({ row: { x: holder.held(value) } })),
      ...none,
    ] as ReadonlyArray<Path.EnvOf<typeof env>>
    const Root = Schema.Struct(env)
    // cast: the holder's Schema is made of the subject's, whose values the term reads.
    const placed = (row: unknown) =>
      make((row as { readonly x: Path.PathAccessor<unknown, unknown> }).x)
    const doors = [
      {
        slices: true,
        expr: Expr.in(env, ({ row }) => placed(row)),
        decode: (raw: unknown) => Artifact.decodeExpr(raw, { env, result }),
      },
      {
        slices: false,
        expr: placed(Path.from(Root).row),
        decode: (raw: unknown) => Artifact.decodeForSchema(raw, { schema: Root, result }),
      },
    ]
    for (const { slices, expr, decode } of doors) {
      const wire = await Effect.runPromise(Artifact.encodeExpr(expr))
      for (const entry of wire.nodes) if (entry._tag === 'Call') asked.add(entry.op.id)
      const decoded = await attempt(decode(viaJson(wire)))
      const read = Result.getOrThrow(decoded)
      expect(await Effect.runPromise(Artifact.fingerprint(read))).toBe(
        await Effect.runPromise(Artifact.fingerprint(expr)),
      )
      const same = (other: typeof read) => {
        for (const each of envs) {
          const want = referenceOutcome(expr, each)
          const got = referenceOutcome(other, each)
          expect(agrees(want, got), JSON.stringify({ each, want, got })).toBe(true)
        }
      }
      same(read)
      for (const [index, entry] of wire.nodes.entries()) {
        if (entry._tag !== 'Path') continue
        const { positions } = fromWire(entry.forms, entry.segments.length)
        for (const [position, own] of (entry.forms === undefined ? [] : positions).entries())
          for (const form of HELD_READS) {
            if (form === own) continue
            const forms = positions.map((each, p) => (p === position ? form : each))
            const nodes = wire.nodes.map((each, i) => (i === index ? { ...entry, forms } : each))
            const changed = await attempt(decode(viaJson({ ...wire, nodes })))
            const where = `${Path.format(entry.segments)} position ${position}: ${own} as ${form}`
            // A term over slices starts in a record no Schema describes, which either word reads alike.
            const alike = slices && position === 0 && entry.bound === undefined
            if (alike && Result.isSuccess(changed)) same(changed.success)
            else
              expect(Result.isFailure(changed) && changed.failure, where).toMatchObject({
                fact: 'read',
              })
          }
      }
    }
  })

  it('refuses an `Option` of itself as any `Option` in another', () => {
    const Root = Schema.Struct({ x: Chain, y: Schema.Option(Schema.Option(Schema.Int)) })
    expect(() => Opt.isSome(Path.from(Root).y)).toThrow('is a nested Option')
    expect(() => Opt.isSome(Path.from(Root).x)).toThrow('is a nested Option')
  })

  it.each(Object.entries(holders).filter(([, { none }]) => Option.isSome(none)))(
    'a read beneath a place that may hold none is not proven to give a value: %s',
    async (_, holder) => {
      const env = { row: Schema.Struct({ x: holder.schema(Line), says: holder.schema(Message) }) }
      const read = Expr.in(env, ({ row }) => {
        // cast: the holder's Schema is made of the subject's, whose values the terms read.
        const { x, says } = row as unknown as {
          readonly x: Path.PathAccessor<unknown, typeof Line.Type | null>
          readonly says: Path.PathAccessor<unknown, typeof Message.Type | null>
        }
        return Expr.matchTags(says, { Set: s => s.count, Name: () => x.n }, 0)
      })
      const inCase = Expr.in(env, ({ row }) => {
        // cast: as above.
        const { says } = row as unknown as {
          readonly says: Path.PathAccessor<unknown, typeof Message.Type | null>
        }
        return Expr.matchTags(says, { Set: s => s.count }, 0)
      })
      const as = async (expr: Expr.Expr<never, unknown>, result: Schema.Top) =>
        attempt(
          Artifact.decodeExpr(viaJson(await Effect.runPromise(Artifact.encodeExpr(expr))), {
            env,
            result,
          }),
        )
      expect(await as(read, Schema.Int)).toMatchObject({
        _tag: 'Failure',
        failure: { phase: 'type' },
      })
      expect(await as(read, Schema.NullOr(Schema.Int))).toMatchObject({ _tag: 'Success' })
      // A case on a place says that it holds a value.
      expect(await as(inCase, Schema.Int)).toMatchObject({ _tag: 'Success' })
    },
  )

  it('a field one variant may leave out is not proven to be there', async () => {
    const env = { row: Schema.Struct({ x: Shape }) }
    const wire = await Effect.runPromise(Artifact.encodeExpr(Expr.in(env, ({ row }) => row.x.left)))
    const as = (result: Schema.Top) => attempt(Artifact.decodeExpr(viaJson(wire), { env, result }))
    expect(await as(Schema.Int)).toMatchObject({ _tag: 'Failure', failure: { phase: 'type' } })
    expect(await as(Schema.NullOr(Schema.Int))).toMatchObject({ _tag: 'Success' })
  })

  it('a bundle of a step from one phase is read back, though other phases lack the field it reads', async () => {
    const Timer = Schema.Struct({
      limit: Schema.Int,
      note: Schema.NullOr(Schema.String),
      phase: Schema.Union([
        Schema.TaggedStruct('Idle', {}),
        Schema.TaggedStruct('Running', { ticks: Schema.Int }),
        Schema.TaggedStruct('Paused', { ticks: Schema.Int, note: Schema.String }),
      ]),
    })
    const { phase, from } = Machine.phases(Timer, state => state.phase)
    const Keep = from(phase.Paused).to(phase.Paused, ({ state, variant }) => [
      Transition.set(state.limit, variant.ticks),
      Transition.set(variant.note, 'kept'),
    ])
    const profile = Language.safeIntK3
    const bundle = await Effect.runPromise(Artifact.encodeTransitionBundle(Keep, { profile }))
    const decoded = Artifact.decodeBundle(viaJson(bundle), {
      env: { state: Timer, input: Schema.Struct({}), supplied: Schema.Struct({}) },
      profile,
    })
    expect(await Effect.runPromise(decoded)).toEqual(bundle)
    // The slot reads null in another phase; a null written there is one no variant takes.
    expect(bundle.slots).toContainEqual({
      path: ['state', 'phase', 'ticks'],
      kind: 'int',
      nullable: true,
    })
    expect(bundle.writes.find(({ target }) => target[1] === 'note')?.absence).toEqual({
      write: 'refused',
      forms: [],
    })
  })

  it('asks every operator of the language', () => {
    expect(Object.keys(coreOps).filter(id => !asked.has(id))).toEqual(Object.keys(unasked))
  })
})
