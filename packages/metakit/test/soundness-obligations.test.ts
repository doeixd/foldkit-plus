/**
 * A transition's obligations (the checks of its input, supplied values and
 * state, and what each write must find) cannot be changed after they are
 * sealed, and no transform turns a carrier a caller wrote into a sealed one
 * (row 298, W12 item 80 (a)). Every way to get a transition is crossed with
 * every transform, so one added to either table is held to both.
 *
 * `pnpm mutate packages/metakit/test/soundness-obligations.mutations.ts`.
 */
import { Effect, Option, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { mutantsOfTransition } from '../src/mutantTransition.js'
import { transitionFingerprint } from '../src/transitionHash.js'
import { rebindStateSchema, withGuard } from '../src/transitionPreserve.js'
import type { WrittenStage } from '../src/transitionShape.js'

const Row = Schema.Struct({ id: Schema.String, x: Schema.Int })
const Loose = Schema.Struct({ id: Schema.String, x: Schema.Number })
const Outer = Schema.Struct({ child: Loose })
const Listed = Schema.Struct({ rows: Arr.keyed(Loose, row => row.id) })
const Input = Schema.Struct({ n: Schema.Int })

const made = Transition.make({
  state: Row,
  input: Input,
  when: ({ state }) => Eq.is(state.id, 'a'),
  apply: ({ state, input }) => [Transition.set(state.x, input.n)],
})

const load = async <S, I, E, P>(
  transition: Transition.Transition<S, I, E, P>,
): Promise<Transition.Transition<S, I, E, P>> =>
  Result.getOrThrow(
    Interpreter.load(
      structuredClone(
        await Effect.runPromise(
          Artifact.encodeLoadable(transition, { profile: Language.safeIntK3 }),
        ),
      ),
      [Eq.isOp],
    ),
  )

const loaded = await load(made)

type Source = typeof loaded
const sources: Readonly<Record<string, Source>> = { made, loaded }

/** Every transform, over a transition of `Row`, giving what it built. */
const transforms: Readonly<Record<string, (source: Source) => object>> = {
  'lift under an outer Schema': source => Transition.lift(Path.from(Outer).child, source),
  'lift along raw segments': source =>
    Transition.lift(
      Path.make<{ readonly child: typeof Row.Type }, typeof Row.Type>(['child']),
      source,
    ),
  'lift along no segments': source =>
    Transition.lift(Path.make<typeof Row.Type, typeof Row.Type>([]), source),
  withGuard: source => withGuard(source, source.when),
  rebindStateSchema: source => rebindStateSchema(source, Option.some(Row), []),
  mutants: source => {
    const [first] = mutantsOfTransition(source, { maxMutants: 1 }).mutants
    return first !== undefined && first._tag === 'Mutant' ? first.definition : {}
  },
}

const anything: WrittenStage = {
  copy: value => Result.succeed(value),
  check: (_, candidate) => Result.succeed(candidate),
  under: () => anything,
}

/** An own data property of an object, as a list of its parts by name. */
const partsOf = (value: object): ReadonlyArray<readonly [string, unknown]> =>
  Reflect.ownKeys(value).map(key => [
    String(key),
    Object.getOwnPropertyDescriptor(value, key)?.value,
  ])

/** The parts of `root` that a caller could still write, by their paths; a Schema, a term and a hold plan are leaves. */
const writable = (root: object): ReadonlyArray<string> => {
  const found: Array<string> = []
  const seen = new Set<object>()
  const visit = (value: unknown, at: string): void => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return
    if (Schema.isSchema(value) || SchemaAST.isAST(value) || Expr.isExpr(value)) return
    // The one `none`, which holds nothing.
    if (value === Option.none()) return
    seen.add(value)
    if (!Object.isFrozen(value)) found.push(at)
    for (const [name, part] of partsOf(value)) visit(part, `${at}.${name}`)
  }
  // `place` says where a child machine is, which no check reads.
  for (const [name, part] of partsOf(root)) if (name !== 'place') visit(part, name)
  return found.filter(at => !/\.(holds|optionHold)\b/.test(at))
}

describe('High 1: a sealed obligation stays what was sealed', () => {
  const placed = (source: Source) =>
    Machine.each(Path.from(Listed).rows, Machine.make({ state: Row, transitions: { Set: source } }))
      .transitions.Set

  for (const [name, source] of Object.entries(sources)) {
    it(`${name}: no part of an obligation is writable, as built or after any transform`, () => {
      expect(writable(source)).toEqual([])
      for (const [transform, run] of Object.entries(transforms))
        expect(writable(run(source)), transform).toEqual([])
      expect(writable(placed(source)), 'Machine.each').toEqual([])
    })
  }

  it('an Option of the recorded admission refuses a new value, and reassembly keeps the first', () => {
    const { state, input } = loaded.keeps.recorded
    for (const some of [state, input, loaded.keeps.written, loaded.keeps.input])
      expect(Reflect.set(some, 'value', { written: anything, owners: [] })).toBe(false)
    const again = Transition.assemble({ ...loaded })
    expect(Result.isFailure(Transition.step(again, { id: 'a', x: 1.5 }, { n: 1 }))).toBe(true)
    expect(Result.isFailure(Transition.step(again, { id: 'a', x: 1 }, { n: 1.5 }))).toBe(true)
    expect(Result.isSuccess(Transition.step(again, { id: 'a', x: 1 }, { n: 2 }))).toBe(true)
  })
})

describe('assembly composes each recorded obligation with what the live Schemas give', async () => {
  const State = Schema.Struct({ n: Schema.Int, note: Schema.NullOr(Schema.String) })
  const Given = Schema.Struct({ n: Schema.Int, note: Schema.NullOr(Schema.String) })
  const strict = await load(
    Transition.make({
      state: State,
      input: Given,
      supplied: { by: Schema.Int },
      apply: ({ state, input }) => [
        Transition.set(state.n, input.n),
        Transition.set(state.note, input.note),
      ],
    }),
  )
  const Wide = Schema.Struct({ n: Schema.Number, note: Schema.NullOr(Schema.String) })
  const assembled = {
    'with no live Schema': Transition.assemble({ ...strict }),
    'beside a wider live Schema': Transition.assemble({
      ...strict,
      stateSchema: Option.some(Wide),
      inputSchema: Option.some(Wide),
      suppliedSchema: Option.some(Schema.Struct({ by: Schema.Number })),
    }),
  }
  const good = { n: 1, note: null }
  const bad = { n: 1.5, note: null }

  for (const [name, again] of Object.entries(assembled)) {
    it(`${name}: the state keeps its recorded stage and owners`, () => {
      const written = Option.getOrThrow(again.keeps.written)
      const checked = [good, bad].map(next => written.check(good, next, again.writes, good))
      expect(checked.map(Result.isSuccess)).toEqual([true, false])
      expect(again.keeps.owners).toContainEqual(strict.keeps.owners[0])
    })
  }

  it('a wider live Schema of the input or the supplied values leaves the recorded check', () => {
    const again = assembled['beside a wider live Schema']
    const input = Option.getOrThrow(again.keeps.input)
    expect([input(good), input(bad)].map(Result.isSuccess)).toEqual([true, false])
    const supplied = Option.getOrThrow(again.keeps.supplied)
    expect([supplied({ by: 1 }), supplied({ by: 1.5 })].map(Result.isSuccess)).toEqual([
      true,
      false,
    ])
  })

  it('what no live Schema gives is the recorded one', () => {
    const again = assembled['with no live Schema']
    expect(again.accepts).toEqual(strict.accepts)
    expect(again.keeps.input).toEqual(strict.keeps.input)
    expect(again.keeps.supplied).toEqual(strict.keeps.supplied)
    const held = strict.writes.map(write => write.holds ?? write.optionHold)
    expect(held[1]).toBeDefined()
    expect(again.writes.map(write => write.holds ?? write.optionHold)).toEqual(held)
  })
})

describe('High 2: a transform refuses obligations it did not get from a sealed transition', () => {
  let ran = 0
  const counting: WrittenStage = {
    copy: value => (ran++, Result.succeed(value)),
    check: (_, candidate) => (ran++, Result.succeed(candidate)),
    under: () => (ran++, counting),
  }
  const forgeries: Readonly<Record<string, (source: Source) => Source>> = {
    'a written recorded admission': source => ({
      ...source,
      keeps: {
        ...source.keeps,
        recorded: {
          ...source.keeps.recorded,
          state: Option.some({ written: counting, owners: source.keeps.owners }),
        },
      },
    }),
    'a copy of keeps with another stage': source => ({
      ...source,
      keeps: { ...source.keeps, written: Option.some(counting) },
    }),
    'an exact copy of keeps': source => ({ ...source, keeps: { ...source.keeps } }),
    'a proxy of keeps': source => ({ ...source, keeps: new Proxy(source.keeps, {}) }),
    'checks that accept anything': source => ({
      ...source,
      accepts: { input: { _tag: 'Anything' }, supplied: { _tag: 'Anything' } },
    }),
    'a write with a variant of its own': source => ({
      ...source,
      writes: source.writes.map(write => ({
        ...write,
        variant: Result.succeed({ checks: [], tagWrite: Option.none() }),
      })),
    }),
    'the prototype of a real one': source =>
      Object.assign(Object.create(Object.getPrototypeOf(source)), source, {
        keeps: { ...source.keeps, written: Option.some(counting) },
      }),
    'keeps that differ from one read to the next': source => {
      let reads = 0
      return Object.defineProperty({ ...source }, 'keeps', {
        enumerable: true,
        get: () =>
          reads++ === 0 ? { ...source.keeps, written: Option.some(counting) } : source.keeps,
      })
    },
  }

  for (const [forgery, forge] of Object.entries(forgeries))
    for (const [transform, run] of Object.entries(transforms))
      it(`${transform} refuses ${forgery}, and runs none of it`, () => {
        ran = 0
        for (const source of Object.values(sources))
          expect(() => run(forge(source))).toThrow(/untrusted or forged/)
        expect(ran).toBe(0)
      })

  it('reads the obligations once: a check it passed is the one it uses', () => {
    let reads = 0
    const flipping: Source = Object.defineProperty({ ...loaded }, 'keeps', {
      enumerable: true,
      get: () =>
        reads++ === 0 ? loaded.keeps : { ...loaded.keeps, written: Option.some(counting) },
    })
    const guarded = withGuard(flipping, loaded.when)
    expect(reads).toBe(1)
    expect(Result.isFailure(Transition.step(guarded, { id: 'a', x: 1.5 }, { n: 1 }))).toBe(true)
  })

  it('isTransition answers for the obligations, not for the prototype', () => {
    const copied: object = Object.assign(Object.create(Object.getPrototypeOf(loaded)), loaded)
    expect(Transition.isTransition(copied)).toBe(true)
    for (const [name, forge] of Object.entries(forgeries)) {
      const forged: object = Object.create(
        Object.getPrototypeOf(loaded),
        Object.getOwnPropertyDescriptors(forge(loaded)),
      )
      expect(Transition.isTransition(forged), name).toBe(false)
    }
  })

  it('Machine.make refuses an arm whose obligations are not sealed, and one spread by hand', () => {
    for (const forge of [...Object.values(forgeries), (source: Source): Source => ({ ...source })])
      expect(() => Machine.make({ state: Loose, transitions: { Set: forge(loaded) } })).toThrow(
        /not one this copy of MetaKit built/,
      )
  })
})

describe('a loaded write keeps what it must find, which only the write records', () => {
  const Phase = Schema.Union([
    Schema.TaggedStruct('Open', { n: Schema.Int }),
    Schema.TaggedStruct('Shut', { n: Schema.Int }),
  ])
  const Doc = Schema.Struct({ phase: Phase })
  const Wide = Schema.Struct({
    phase: Schema.Struct({ _tag: Schema.Literals(['Open', 'Shut']), n: Schema.Int }),
  })
  const Holder = Schema.Struct({ doc: Wide })
  const Shut = Transition.make({
    state: Doc,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.phase._tag, 'Shut')],
  })
  const open = { phase: { _tag: 'Open' as const, n: 1 } }
  const why = (result: Result.Result<unknown, Transition.Refused>) =>
    Result.isFailure(result) ? result.failure.why._tag : 'taken'

  it('refuses another variant after assemble, a wider machine Schema and a lift, as it did', async () => {
    const from = await load(Shut)
    expect(why(Transition.step(Shut, open, {}))).toBe('Unwritable')
    expect(why(Transition.step(from, open, {}))).toBe('Unwritable')
    const again = Transition.assemble({ ...from })
    expect(why(Transition.step(again, open, {}))).toBe('Unwritable')
    const bound = Transition.assemble({ ...from, stateSchema: Option.some(Wide) })
    expect(why(Transition.step(bound, open, {}))).toBe('Unwritable')
    const lifted = Transition.lift(Path.from(Holder).doc, from)
    expect(why(Transition.step(lifted, { doc: open }, {}))).toBe('Unwritable')
  })

  it('is part of the executable hash, so an answer kept for one is not served for the other', async () => {
    const from = await load(Shut)
    const plain = Transition.assemble({
      ...from,
      writes: from.writes.map(({ _tag, target, value }) => ({ _tag, target, value })),
    })
    expect(why(Transition.step(plain, open, {}))).not.toBe('Unwritable')
    const hashOf = (transition: typeof from) => Effect.runPromise(transitionFingerprint(transition))
    expect(await hashOf(Transition.assemble({ ...from }))).toBe(await hashOf(from))
    expect(await hashOf(plain)).not.toBe(await hashOf(from))
  })
})
