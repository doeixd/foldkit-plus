/**
 * A patch of a keyed list (`Transition.patch`) rewrites fields of the row at a
 * key, and the step does not decode what it wrote: a patch can leave a row its
 * own Schema refuses. The prover checks a patch row by row against the row's
 * Schema. It proves a patch whose writes keep every row inside its checks, and
 * refutes one that can break a row's check with a witness the step replays. A
 * patch that moves a row onto another row's key is refused by the step
 * (`duplicate-key`), so it is never a counterexample. Over a list with no
 * length bound the prover reads one row, which stands for every row where
 * nothing else the step asks reads the list.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Expr, Ord, Transition, type Verdict } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { valuesForSchema } from '../src/conformanceValues.js'

// TLS wherever a service is public.
const Service = Schema.Struct({
  port: Schema.Int,
  public: Schema.Boolean,
  tls: Schema.Boolean,
}).pipe(Expr.refine($ => Bool.or(Bool.not($.public), $.tls)))

const Bounded = Schema.Struct({
  services: Arr.keyed(Service, each => each.port).check(Schema.isMaxLength(3)),
})
const Open = Schema.Struct({ services: Arr.keyed(Service, each => each.port) })
type Config = typeof Open.Type

const Port = Schema.Struct({ port: Schema.Int })

// Each pair differs only in the Schema it is made over, which the prover compares by identity.
const Expose = {
  bounded: Transition.make({
    state: Bounded,
    input: Port,
    apply: ({ state, input }) => [
      Transition.patch(state.services, input.port, () => ({ public: true })),
    ],
  }),
  open: Transition.make({
    state: Open,
    input: Port,
    apply: ({ state, input }) => [
      Transition.patch(state.services, input.port, () => ({ public: true })),
    ],
  }),
}

const ExposeSecurely = {
  bounded: Transition.make({
    state: Bounded,
    input: Port,
    apply: ({ state, input }) => [
      Transition.patch(state.services, input.port, () => ({ public: true, tls: true })),
    ],
  }),
  open: Transition.make({
    state: Open,
    input: Port,
    apply: ({ state, input }) => [
      Transition.patch(state.services, input.port, () => ({ public: true, tls: true })),
    ],
  }),
}

const prove = <I>(
  state: Schema.Codec<Config, unknown>,
  transition: Transition.Transition<Config, I>,
) => Effect.runPromise(Prove.transition(state, transition, { timeoutMs: 20_000 }))

/** That `verdict` is `False` and its witness is a state the Schema takes whose step leaves one it refuses. */
const replays = <I>(
  state: Schema.Codec<Config, unknown>,
  transition: Transition.Transition<Config, I>,
  verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>,
  input: (witness: Readonly<Record<string, unknown>>) => I,
): void => {
  expect(verdict._tag).toBe('False')
  if (verdict._tag !== 'False') return
  const witness = Option.getOrThrow(verdict.witness)
  const before = { services: witness['state.services'] }
  expect(Schema.is(state)(before)).toBe(true)
  if (!Schema.is(state)(before)) return
  const stepped = Transition.run(transition, before, input(witness))
  expect(Result.isSuccess(stepped)).toBe(true)
  if (Result.isSuccess(stepped)) expect(Schema.is(state)(stepped.success)).toBe(false)
}

const portOf = (witness: Readonly<Record<string, unknown>>) => ({
  port: Schema.decodeUnknownSync(Schema.Int)(witness['input.port']),
})

describe('a patch of a bounded keyed list', () => {
  it('is refuted with a witness the step replays where it can break the row rule', async () => {
    replays(Bounded, Expose.bounded, await prove(Bounded, Expose.bounded), portOf)
  }, 60_000)

  it('is proved where its writes keep the row rule', async () => {
    expect((await prove(Bounded, ExposeSecurely.bounded))._tag).toBe('True')
  }, 60_000)

  it('reads the fields it leaves off the row as the Schema took them', async () => {
    // Before the step a public service has TLS, so taking TLS from a private one is safe.
    const Hide = Transition.make({
      state: Bounded,
      input: Port,
      apply: ({ state, input }) => [
        Transition.patch(state.services, input.port, each => ({
          tls: Bool.and(each.public, each.tls),
        })),
      ],
    })
    expect((await prove(Bounded, Hide))._tag).toBe('True')
  }, 60_000)

  it('reads which rows it takes', async () => {
    // Only a private service loses TLS, which its rule allows.
    const Relax = Transition.make({
      state: Bounded,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.services,
          each => Bool.not(each.public),
          () => ({
            tls: false,
          }),
        ),
      ],
    })
    expect((await prove(Bounded, Relax))._tag).toBe('True')
  }, 60_000)

  it('is left undecided where a field it sets has a check no rule reads', async () => {
    const Weight = Schema.Literals([1, 2, 3])
    const Picky = Schema.Struct({
      services: Arr.keyed(
        Schema.Struct({
          port: Schema.Int,
          weight: Weight.check(Schema.makeFilter(weight => (weight === 2 ? 'not two' : undefined))),
        }),
        each => each.port,
      ).check(Schema.isMaxLength(2)),
    })
    const Weigh = Transition.make({
      state: Picky,
      input: Schema.Struct({ port: Schema.Int, weight: Weight }),
      apply: ({ state, input }) => [
        Transition.patch(state.services, input.port, () => ({ weight: input.weight })),
      ],
    })
    const verdict = await Effect.runPromise(Prove.transition(Picky, Weigh, { timeoutMs: 20_000 }))
    expect(verdict._tag).not.toBe('True')
  }, 60_000)

  // A text length is no rule of the row, so only the field's own goal keeps a write past it from
  // a proof. The solver counts characters where the Schema counts UTF-16 units, so the
  // counterexample it finds need not replay, and the answer may be `Unknown` rather than `False`.
  it('is not proved where a field it sets can pass that field’s own length', async () => {
    const Ranged = Schema.Struct({
      services: Arr.keyed(
        Schema.Struct({ port: Schema.Int, name: Schema.String.check(Schema.isMaxLength(4)) }),
        each => each.port,
      ).check(Schema.isMaxLength(2)),
    })
    const Weigh = Transition.make({
      state: Ranged,
      input: Schema.Struct({ port: Schema.Int, name: Schema.String }),
      apply: ({ state, input }) => [
        Transition.patch(state.services, input.port, () => ({ name: input.name })),
      ],
    })
    const verdict = await Effect.runPromise(Prove.transition(Ranged, Weigh, { timeoutMs: 20_000 }))
    expect(verdict._tag).not.toBe('True')
    // And the step can leave such a row: a name of five characters.
    const start = Schema.decodeUnknownSync(Ranged)({ services: [{ port: 1, name: 'a' }] })
    const stepped = Transition.run(Weigh, start, { port: 1, name: 'abcde' })
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isSuccess(stepped)) expect(Schema.is(Ranged)(stepped.success)).toBe(false)
  }, 60_000)
})

describe('a patch that rewrites the key', () => {
  const Sku = Schema.Literals(['A', 'B', 'C', 'D'])
  const Item = Schema.Struct({ sku: Sku, qty: Schema.Int })
  const Items = Schema.Struct({
    items: Arr.keyed(Item, each => each.sku).check(Schema.isMaxLength(3)),
  })
  const Rename = Schema.Struct({ sku: Sku, to: Sku })
  const rename = Transition.make({
    state: Items,
    input: Rename,
    apply: ({ state, input }) => [
      Transition.patch(state.items, input.sku, () => ({ sku: input.to })),
    ],
  })

  // Where the new key is another row's the step refuses, which leaves no state to refute.
  it('is proved where keys can collide, since the step refuses a collision', async () => {
    const states = valuesForSchema(Items, { seed: 3, count: 24, size: 4 }).values
    const inputs = valuesForSchema(Rename, { seed: 5, count: 12, size: 4 }).values
    let collided = 0
    for (const state of states) {
      for (const given of inputs) {
        const stepped = Transition.run(rename, state, given)
        if (Result.isFailure(stepped)) {
          if (stepped.failure.why._tag === 'Evaluation') {
            expect(stepped.failure.why.refusal.reason).toBe('duplicate-key')
            collided += 1
          }
          continue
        }
        expect(Schema.is(Items)(stepped.success)).toBe(true)
      }
    }
    expect(collided).toBeGreaterThan(0)
    expect(
      (await Effect.runPromise(Prove.transition(Items, rename, { timeoutMs: 20_000 })))._tag,
    ).toBe('True')
  }, 60_000)

  it('is refuted where the new key is one the key field refuses', async () => {
    const Id = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }))
    const Rows = Schema.Struct({
      rows: Arr.keyed(Schema.Struct({ id: Id, qty: Schema.Int }), each => each.id).check(
        Schema.isMaxLength(2),
      ),
    })
    const Move = Schema.Struct({ id: Id, to: Schema.Int })
    const move = Transition.make({
      state: Rows,
      input: Move,
      apply: ({ state, input }) => [
        Transition.patch(state.rows, input.id, () => ({ id: input.to })),
      ],
    })
    const verdict = await Effect.runPromise(Prove.transition(Rows, move, { timeoutMs: 20_000 }))
    expect(verdict._tag).toBe('False')
    if (verdict._tag !== 'False') return
    const witness = Option.getOrThrow(verdict.witness)
    const before = { rows: witness['state.rows'] }
    expect(Schema.is(Rows)(before)).toBe(true)
    if (!Schema.is(Rows)(before)) return
    const stepped = Transition.run(move, before, {
      id: Schema.decodeUnknownSync(Id)(witness['input.id']),
      to: Schema.decodeUnknownSync(Schema.Int)(witness['input.to']),
    })
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isSuccess(stepped)) expect(Schema.is(Rows)(stepped.success)).toBe(false)
  }, 60_000)
})

describe('a patch of a keyed list with no length bound', () => {
  it('is refuted over one row, with a witness the step replays', async () => {
    replays(Open, Expose.open, await prove(Open, Expose.open), portOf)
  }, 60_000)

  it('is proved over one row, which stands for every row', async () => {
    expect((await prove(Open, ExposeSecurely.open))._tag).toBe('True')
  }, 60_000)

  // A guard that counts the rows reads more than one, so one row stands for no list.
  it('is left undecided where the step reads the list beside the patch', async () => {
    const Crowded = Transition.make({
      state: Open,
      input: Port,
      when: ({ state }) => Ord.gte(state.services.pipe(Arr.count()), 2),
      apply: ({ state, input }) => [
        Transition.patch(state.services, input.port, () => ({ public: true, tls: true })),
      ],
    })
    expect((await prove(Open, Crowded))._tag).toBe('Unknown')
  }, 60_000)
})

describe('the machine of the Nix note', () => {
  it('refutes Expose with a replayed witness and proves ExposeSecurely', async () => {
    const start = Schema.decodeUnknownSync(Bounded)({ services: [] })
    const machine = Machine.make({
      state: Bounded,
      start,
      transitions: { Expose: Expose.bounded, ExposeSecurely: ExposeSecurely.bounded },
    })
    const report = await Effect.runPromise(Prove.machine(machine, { strict: false }))
    const entry = (tag: string) => report.entries.find(each => each.tag === tag)
    expect(entry('ExposeSecurely')?.status).toBe('proved')
    expect(entry('Expose')?.status).toBe('refuted')
    const witness = Option.getOrThrow(
      Option.fromUndefinedOr(entry('Expose')).pipe(Option.flatMap(each => each.witness)),
    )
    expect(Schema.is(Bounded)(witness.before)).toBe(true)
    expect(Schema.is(Bounded)(witness.after)).toBe(false)
    expect(
      Keyed.toArray((witness.after as Config).services).some(row => row.public && !row.tls),
    ).toBe(true)
  }, 60_000)
})
