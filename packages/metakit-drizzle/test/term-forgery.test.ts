/**
 * No value is run as a term because it looks like one (`term.ts`). Effect's JSON codec turns the key
 * `"Symbol(metakit/Expr)"` back into the registered symbol wherever a Schema has a symbol-keyed
 * record, so a decoded value can carry a term's mark and a node its sender chose. Every place that
 * takes a term or a value refuses it by name; a genuine term and an honest value work there.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as MetaKit from '@doeixd/metakit'
import { Arr, Eq, Expr, Node, Num, Path, Rec, Transition } from '@doeixd/metakit'
import { call, coreArity, coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { checkResidualizeSoundness } from '@doeixd/metakit/conformance'
import * as Drizzle from '../src/index.js'
import { queryReadiness } from '@doeixd/metakit/graph/readiness'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Kept from '@doeixd/metakit/kept'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import * as Policy from '@doeixd/metakit/policy'
import * as Sql from '@doeixd/metakit/sql'

const NAMED = /an expression this copy of MetaKit did not make/

/** A record open to text and symbol keys: the kind of Schema a mark can come through. */
const Bag = Schema.StructWithRest(Schema.Struct({}), [
  Schema.Record(Schema.String, Schema.Unknown),
  Schema.Record(Schema.Symbol, Schema.Unknown),
])
const Row = Schema.Struct({ owner: Bag, name: Schema.String, n: Schema.Int })
const Message = Schema.Struct({ owner: Bag, name: Schema.Union([Schema.String, Bag]) })

const sent = (value: object) =>
  Schema.decodeUnknownSync(Schema.toCodecJson(Message))(JSON.parse(JSON.stringify(value)))
const chosen = (...segments: ReadonlyArray<string>) => ({
  node: { _tag: 'Path', segments, ast: { _id: 'Option', _tag: 'None' } },
})
const marks = ['metakit/Expr', 'metakit/Path'] as const
const forgedAs = (mark: (typeof marks)[number], ...segments: ReadonlyArray<string>) => ({
  [`Symbol(${mark})`]: true,
  ...chosen(...segments),
})
const forged = sent({
  owner: forgedAs('metakit/Expr', 'row', 'owner'),
  name: forgedAs('metakit/Expr', 'row', 'name'),
})
const honest = sent({ owner: { who: 'mallory' }, name: 'mallory' })
const row = { owner: { who: 'alice' }, name: 'alice', n: 1 }

it('decodes a value that carries the mark, which the rest of this file refuses', () => {
  for (const mark of marks) {
    const { owner } = sent({ owner: forgedAs(mark, 'row'), name: 'x' })
    expect(Object.hasOwn(owner, Symbol.for(mark))).toBe(true)
    expect(Expr.isExpr(owner) || Path.isPath(owner)).toBe(false)
    const path = Path.forEnv({ row: Row }).row.owner
    expect(() => Eq.is(path, owner)).toThrow(NAMED)
  }
})

describe('a decoded value in a program that typechecks', () => {
  const policy = (message: typeof Message.Type) =>
    Policy.make({
      row: Row,
      principal: Schema.Struct({ id: Schema.String }),
      rules: ({ row }) => ({ Read: Eq.is(row.owner, message.owner) }),
    })

  it('does not let its sender choose what a policy compares with', () => {
    const env = { row, principal: { id: 'mallory' } }
    const other = policy(honest)
    expect(Policy.allow(other, other.rules.Read, env)).toBe(false)
    const own = policy(sent({ owner: { who: 'alice' }, name: 'alice' }))
    expect(Policy.allow(own, own.rules.Read, env)).toBe(true)
    expect(() => policy(forged)).toThrow(NAMED)
  })

  it('does not let its sender choose what a guard, a write or an emitted record reads', () => {
    const State = Schema.Struct({ owner: Bag, n: Schema.Int })
    const Input = Schema.Struct({})
    const state = { owner: { who: 'alice' }, n: 0 }
    const guarded = (message: typeof Message.Type) =>
      Transition.make({
        state: State,
        input: Input,
        when: ({ state }) => Eq.is(state.owner, message.owner),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      })
    const refused = Transition.step(guarded(honest), state, {})
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Guard')
    const own = sent({ owner: { who: 'alice' }, name: 'alice' })
    expect(Result.isSuccess(Transition.step(guarded(own), state, {}))).toBe(true)
    expect(() => guarded(forged)).toThrow(NAMED)

    const written = (message: typeof Message.Type) =>
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [Transition.set(state.owner, message.owner)],
        emits: () => [Transition.emit('Set', { owner: honest.owner })],
      })
    const stepped = Transition.step(written(honest), state, {})
    expect(Result.isSuccess(stepped) && stepped.success.state.owner).toEqual({ who: 'mallory' })
    expect(() => written(forged)).toThrow(NAMED)
    expect(() => Transition.emit('Set', { owner: forged.owner })).toThrow(NAMED)
  })

  it('does not let its sender choose a column of a condition, where a text field takes a union', () => {
    const $ = Path.forEnv({ row: Row })
    const table = sqliteTable('rows', { id: integer('id'), name: text('name') })
    const condition = (name: typeof Message.Type.name) =>
      typeof name === 'string' ? Eq.is($.row.name, name) : Eq.is($.row.owner, name)
    const where = Sql.toWhere(condition(honest.name), { dialect: 'sqlite' })
    expect(Result.isSuccess(where) && where.success.params).toEqual(['mallory'])
    const query = Drizzle.toWhere(condition(honest.name), table, { dialect: 'sqlite' })
    expect(Result.isSuccess(query)).toBe(true)
    expect(() => condition(forged.name)).toThrow(NAMED)
  })
})

// A position typed as a term only, which no decoded value fits: a caller reaches it with a cast.
const asTerm = (value: unknown) => value as Expr.Expr<{ readonly row: typeof Row.Type }, boolean>

it('refuses a value given where only a term belongs, before any of it is read', () => {
  const claim = asTerm(forged.owner)
  const env = { row }
  const evaluated = Expr.evalResult(claim, env)
  expect(Result.isFailure(evaluated) && evaluated.failure.detail).toMatch(NAMED)
  expect(Expr.holds(claim, env)).toBe(false)
  const table = sqliteTable('rows', { id: integer('id') })
  const readers: ReadonlyArray<() => unknown> = [
    () => Expr.residualize(claim, {}),
    () => Expr.specialize(claim, {}),
    () => Expr.judge(claim, {}),
    () => Sql.toWhere(claim, { dialect: 'sqlite' }),
    () => Drizzle.toWhere(claim, table),
    () => Transition.label(claim, 'x'),
    () => Expr.show(claim),
    () => Expr.reads(claim),
    () => Expr.match(claim as unknown as Expr.Expr<unknown, 'a'>, { a: 1 }),
    () => Expr.lift(Path.root<{ readonly row: typeof Row.Type }>(), claim),
    () => Compile.expr(claim),
    () => Effect.runSync(Interpreter.prepare(claim)),
    () => Language.readiness(claim, { _tag: 'portable' }),
    () => queryReadiness(claim, {}),
    // With no environment drawn, so no evaluation refuses it first.
    () => checkResidualizeSoundness(claim, Schema.Struct({ row: Row }), () => ({}), { samples: 0 }),
    () => Kept.sum(Row, () => claim as unknown as Expr.Expr<typeof Row.Type, number>),
    () =>
      Policy.make({
        row: Row,
        principal: Schema.Struct({ id: Schema.String }),
        rules: () => ({ Read: claim }),
      }),
    () =>
      Transition.make({
        state: Schema.Struct({ n: Schema.Int }),
        input: Schema.Struct({}),
        apply: ({ state }) => [
          { ...Transition.set(state.n, 1), value: claim as unknown as Expr.Expr<unknown, number> },
        ],
      }),
  ]
  for (const read of readers) expect(read, String(read)).toThrow(NAMED)
  const paths: ReadonlyArray<() => unknown> = [
    () => Expr.lift(claim as unknown as Path.Path<unknown, { readonly s: typeof Every.Type }>, s.n),
    () => Path.compose(claim as unknown as Path.Path<unknown, unknown>, Path.root()),
    () => Path.compose(Path.root(), claim as unknown as Path.Path<unknown, unknown>),
  ]
  for (const read of paths)
    expect(read, String(read)).toThrow(/a path this copy of MetaKit did not make/)
})

it('refuses one in a list body, a record, a list write and a foreign call', () => {
  const Item = Schema.Struct({ owner: Bag })
  const State = Schema.Struct({ items: Schema.Array(Item) })
  const $ = Path.forEnv({ state: State })
  const Same = Operation.define({
    id: 'fixture.same',
    version: 1,
    args: [Bag, Bag],
    returns: Schema.Boolean,
  })
  const doors = (owner: typeof Bag.Type): ReadonlyArray<() => unknown> => [
    () => Arr.any($.state.items, each => Eq.is(each.owner, owner)),
    () => Rec.make(Item, { owner }),
    () => Same(honest.owner, owner),
    () =>
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.append(state.items, { owner })],
      }),
    () =>
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [
          Transition.patchWhere(
            state.items,
            () => true,
            () => ({ owner }),
          ),
        ],
      }),
  ]
  for (const build of doors(honest.owner)) expect(build, String(build)).not.toThrow()
  for (const build of doors(forged.owner)) expect(build, String(build)).toThrow(NAMED)
  // The whole element claims to be a term, where a record of fields is taken too.
  expect(() =>
    Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.append(state.items, forged.owner as never)],
    }),
  ).toThrow(NAMED)
})

/** What a builder makes of `args`: a term's key, or the words it threw. */
const built = (
  build: (...args: ReadonlyArray<unknown>) => unknown,
  args: ReadonlyArray<unknown>,
) => {
  try {
    const answer = build(...args)
    // `Str.wellFormed` is a function of text, and answers any other value with itself.
    const term = Expr.isExpr(answer) && !args.includes(answer)
    return { key: term ? Node.key(Path.nodeOf(answer)) : '' }
  } catch (error) {
    return { threw: String(error) }
  }
}

const Every = Schema.Struct({
  it: Schema.Int,
  n: Schema.Int,
  b: Schema.Boolean,
  t: Schema.String,
  list: Schema.Array(Schema.Int),
})
const s = Path.forEnv({ s: Every }).s
const claimed = { [Symbol.for('metakit/Expr')]: true, ...chosen('s', 'it') }

describe('at every argument of every operator', () => {
  it('refuses it in a call of each core operator', () => {
    for (const [id, arity] of Object.entries(coreArity)) {
      // cast: the entries of a table keyed by the core operators' ids
      const op = coreOps[id as keyof typeof coreOps]
      for (let at = 0; at < arity; at++) {
        const args = (given: unknown) =>
          Array.from({ length: arity }, (_, index) => (index === at ? given : s.n))
        expect(
          built(() => call(op, args(s.it)), []),
          `${id} at ${at}`,
        ).toHaveProperty('key')
        expect(built(() => call(op, args(claimed)), []).threw, `${id} at ${at}`).toMatch(NAMED)
      }
    }
  })

  it('refuses it wherever a builder of the package takes a path into its term', () => {
    const accepted = new Set<string>()
    const taken: Array<string> = []
    for (const [space, module] of Object.entries(MetaKit)) {
      if (typeof module !== 'object' || space === 'Node' || space === 'Path') continue
      for (const [name, builder] of Object.entries(module)) {
        if (typeof builder !== 'function' || !/^[a-z]/.test(name)) continue
        for (const fill of [s.n, s.b, s.t, s.list, Arr.count(s.list)]) {
          for (let length = 1; length <= 4; length++) {
            for (let at = 0; at < length; at++) {
              const args = (given: unknown) =>
                Array.from({ length }, (_, index) =>
                  index === at ? given : index === 0 ? fill : s.n,
                )
              // cast: each export is tried with arguments of any kind; most calls throw
              const build = builder as (...args: ReadonlyArray<unknown>) => unknown
              const genuine = built(build, args(s.it))
              // A builder's options record is not a term: of a path there it reads `it.then` and the like.
              if (genuine.key === undefined || !genuine.key.includes('"it"]')) continue
              const place = `${space}.${name} at ${at} of ${length}`
              accepted.add(`${space}.${name}`)
              const answer = built(build, args(claimed))
              if (answer.threw === undefined || !NAMED.test(answer.threw)) taken.push(place)
            }
          }
        }
      }
    }
    expect(taken).toEqual([])
    // The sweep reaches the operators: each of these takes a path.
    expect([...accepted]).toEqual(
      expect.arrayContaining([
        'Eq.is',
        'Num.add',
        'Str.concat',
        'Bool.and',
        'Opt.getOrElse',
        'Ord.lt',
      ]),
    )
    expect(accepted.size).toBeGreaterThan(60)
  })
})

it('makes a term that cannot be changed, and takes no copy of one for it', () => {
  const term = Num.add(s.n, 1)
  for (const made of [term, s.n, Path.make<unknown, number>(['n']), Path.compose(s, Path.root())]) {
    expect(Object.isFrozen(made)).toBe(true)
    const node = Path.nodeOf(made)
    const key = Object.getOwnPropertySymbols(made).find(
      symbol => Reflect.get(made, symbol) === node,
    )
    if (key === undefined) throw new Error('expected to find the term’s node')
    expect(Reflect.set(made, key, chosen('s', 'it').node)).toBe(false)
    expect(Expr.isExpr({ ...made })).toBe(false)
    expect(Expr.isExpr(Object.create(made))).toBe(false)
  }
  expect(() => Num.add(1, { ...term })).toThrow(NAMED)
})

it('says nothing of the value it refuses', () => {
  const secret = sent({
    owner: { ...forgedAs('metakit/Expr', 'row', 'hunter2'), hunter2: 'hunter2' },
    name: 'x',
  })
  const { row } = Path.forEnv({ row: Row })
  const answer = built(() => Eq.is(row.owner, secret.owner), [])
  expect(answer.threw).toMatch(NAMED)
  expect(answer.threw).not.toContain('hunter2')
})
