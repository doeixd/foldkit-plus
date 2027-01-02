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
import { Arr, Eq, Expr, Path, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import { mutantsOfMachine } from '../src/mutantMachine.js'
import { mutantsOfTransition } from '../src/mutantTransition.js'
import { transitionFingerprint } from '../src/transitionHash.js'
import { rebindStateSchema, withGuard } from '../src/transitionPreserve.js'
import type { WrittenStage } from '../src/transitionShape.js'
import { HoldPlan } from '../src/writeHolds.js'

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
  'Compile.Front.transition': source => Compile.Front.transition(Kit.Front.standard, source),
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

/** `source` placed on each row of a list. */
const placed = (source: Source) =>
  Machine.each(Path.from(Listed).rows, Machine.make({ state: Row, transitions: { Set: source } }))
    .transitions.Set

/** An own data property of an object, as a list of its parts by name. */
const partsOf = (value: object): ReadonlyArray<readonly [string, unknown]> =>
  Reflect.ownKeys(value).map(key => [
    String(key),
    Object.getOwnPropertyDescriptor(value, key)?.value,
  ])

/** The parts of `root` that a caller could still write, by their paths; a Schema and a term are leaves, and so is the Schema a keyed list's own key was read from. */
const writable = (root: object): ReadonlyArray<string> => {
  const found: Array<string> = []
  const seen = new Set<object>()
  const visit = (value: unknown, at: string): void => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return
    if (Schema.isSchema(value) || SchemaAST.isAST(value) || Expr.isExpr(value)) return
    // The one `none`, which holds nothing.
    if (value === Option.none()) return
    seen.add(value)
    // A frozen Set or Map still takes new members.
    if (!Object.isFrozen(value) || value instanceof Set || value instanceof Map) found.push(at)
    for (const [name, part] of partsOf(value)) visit(part, `${at}.${name}`)
  }
  // `place` says where a child machine is, which no check reads.
  for (const [name, part] of partsOf(root)) if (name !== 'place') visit(part, name)
  return found.filter(at => !/\.structuredRef\b/.test(at))
}

describe('the hold plan of a write', () => {
  class Registry {
    readonly names: ReadonlyArray<string> = []
  }
  const ofTheProgram = new Registry()
  const Row = Schema.Struct({
    id: Schema.String,
    none: Schema.OptionFromNullOr(Schema.Int),
    omitted: Schema.optionalKey(Schema.NullOr(Schema.Int)),
    keyed: Arr.keyed(
      Schema.Struct({ id: Schema.String, at: Schema.Option(Schema.Int) }),
      r => r.id,
    ),
    set: Sets.of(Schema.Option(Schema.Int)),
    tuple: Schema.Tuple([Schema.Option(Schema.Int), Schema.String]),
    list: Schema.Array(Schema.Option(Schema.Int)),
    record: Schema.Record(Schema.String, Schema.Option(Schema.Int)),
    tagged: Schema.Union([
      Schema.TaggedStruct('A', { v: Schema.Option(Schema.Int) }),
      Schema.TaggedStruct('B', { v: Schema.NullOr(Schema.Int) }),
    ]),
    beside: Schema.Union([
      Schema.Option(Schema.Int),
      Schema.String.annotate({ registry: ofTheProgram }),
    ]),
    both: Schema.Union([Schema.Option(Schema.Int), Schema.Array(Schema.Option(Schema.Int))]),
  })
  const Whole = Schema.Struct({ row: Row })
  const targets = [[], ...Object.keys(Row.fields).map(name => [name]), ['tagged', 'v']]

  /** The hold of the write of `below` in the row, as a transition holds it. */
  const holdAt = (below: ReadonlyArray<string>, lifted: boolean) => {
    const whole = Transition.make({
      state: Whole,
      input: Schema.Struct({ row: Row }),
      apply: ({ state, input }) => [Transition.set(state.row, input.row)],
    })
    const write = { ...whole.writes[0]!, target: ['row', ...below] }
    const built = Transition.assemble({ ...whole, writes: [write] })
    const holder = lifted
      ? Transition.lift(
          Path.make<{ readonly outer: typeof Whole.Type }, typeof Whole.Type>(['outer']),
          built,
        )
      : built
    const { holds, optionHold } = holder.writes[0]!
    return Option.getOrThrow(Option.fromUndefinedOr(holds ?? optionHold))
  }

  // Recursive links belong to local receivers and must never enter a stored write.
  const kinds: Readonly<Record<Exclude<HoldPlan['_tag'], 'Recur'>, true>> = {
    Absence: true,
    Option: true,
    Keyed: true,
    Set: true,
    Array: true,
    Fields: true,
    Variants: true,
    ByVariant: true,
    Union: true,
  }
  const seen = new Set<string>()
  const tagsIn = (plan: unknown): void => {
    if (typeof plan !== 'object' || plan === null) return
    const tag: unknown = Reflect.get(plan, '_tag')
    if (typeof tag === 'string' && (Object.hasOwn(kinds, tag) || tag === 'Recur')) seen.add(tag)
    for (const [name, part] of partsOf(plan)) if (name !== 'of') tagsIn(part)
  }

  it.each(targets.map(below => [`row ${below.join('.')}`.trim(), below] as const))(
    'of %s cannot be changed, as built or lifted',
    (_, below) => {
      const built = holdAt(below, false)
      tagsIn(built.held)
      expect(writable(built)).toEqual([])
      expect(writable(holdAt(below, true))).toEqual([])
    },
  )

  it('covers every writable kind and contains no receiver links', () => {
    expect([...seen].sort()).toEqual(Object.keys(kinds).sort())
  })

  it('freezes nothing of the program that the Schema its tests are of holds', () => {
    const whole = holdAt(['beside'], false).held
    const held = HoldPlan.$is('Absence')(whole) ? Option.getOrThrow(whole.inner) : whole
    if (!HoldPlan.$is('Option')(held) || held.beside === undefined) throw new Error(held._tag)
    expect(Object.isFrozen(held)).toBe(true)
    // `schemaFreeze.ts` froze the Schema, and knows which of its parts are the program's.
    expect(Object.isFrozen(held.beside.of)).toBe(true)
    expect(Object.isFrozen(ofTheProgram)).toBe(false)
  })

  it('has no set of keys a caller could add to', () => {
    const row = holdAt([], false).held
    const held = HoldPlan.$is('Absence')(row) ? Option.getOrThrow(row.inner) : row
    if (!HoldPlan.$is('Fields')(held)) throw new Error(held._tag)
    expect(held.known).not.toBeInstanceOf(Set)
    expect([held.known.has('id'), held.known.has('other')]).toEqual([true, false])
  })
})

describe('High 1: a sealed obligation stays what was sealed', () => {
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
    const taken = (input: typeof good, by: number) =>
      Result.isSuccess(Transition.step(again, good, input, { by }))
    expect([taken(good, 1), taken(bad, 1), taken(good, 1.5)]).toEqual([true, false, false])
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
      accepts: { input: [], supplied: [] },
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
    'a copy that changes nothing': source => ({ ...source }),
    'a proxy of the transition': source => new Proxy(source, {}),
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

  it('a step and a machine run none of them', () => {
    ran = 0
    for (const [name, forge] of Object.entries(forgeries))
      for (const source of Object.values(sources))
        expect(() => Transition.step(forge(source), { id: 'a', x: 1 }, { n: 1.5 }), name).toThrow(
          /untrusted or forged/,
        )
    expect(ran).toBe(0)
  })

  it('isTransition answers for the one that was built, not for a copy, a proxy or its prototype', () => {
    for (const [name, source] of Object.entries(sources))
      expect(Transition.isTransition(source), name).toBe(true)
    const copied: object = Object.assign(Object.create(Object.getPrototypeOf(loaded)), loaded)
    expect(Transition.isTransition(copied)).toBe(false)
    expect(Transition.isTransition(Object.create(loaded))).toBe(false)
    for (const [name, forge] of Object.entries(forgeries))
      expect(Transition.isTransition(forge(loaded)), name).toBe(false)
  })

  it('a reader carried by a copy of one does not make it one', () => {
    const Slot = Kit.readerSlot<number>()('soundness-obligations/slot')
    for (const source of Object.values(sources)) {
      expect(Transition.isTransition(Kit.carry(source, Slot, 1))).toBe(true)
      for (const [name, forge] of Object.entries(forgeries))
        expect(Transition.isTransition(Kit.carry(forge(source), Slot, 1)), name).toBe(false)
    }
  })

  it('a carried reader stays on a machine’s arm, and on what a front makes of a transition', () => {
    const Slot = Kit.readerSlot<number>()('soundness-obligations/kept')
    for (const [name, source] of Object.entries(sources)) {
      const carrying = Kit.carry(source, Slot, 7)
      const arm = Machine.make({ state: Loose, transitions: { Set: carrying } }).transitions.Set
      const kept = {
        'an arm': arm,
        'a fronted one': Compile.Front.transition(Kit.Front.standard, carrying),
      }
      for (const [how, each] of Object.entries(kept)) {
        expect(Kit.hasReader(each, Slot), `${name}, ${how}`).toBe(true)
        expect(Transition.isTransition(each), `${name}, ${how}`).toBe(true)
      }
    }
  })

  it('no part of one built can be replaced, whichever way it was built', () => {
    const arm = Machine.make({ state: Loose, transitions: { Set: loaded } }).transitions.Set
    const [mutant] = mutantsOfMachine(
      Machine.make({ state: Loose, transitions: { Set: loaded } }),
    ).mutants.flatMap(each => (each._tag === 'Mutant' ? [each.definition] : []))
    const mutantArm = mutant!.transitions.Set
    expect(mutantArm.name).toBe('Set')
    const built: Readonly<Record<string, object>> = {
      ...sources,
      ...Object.fromEntries(
        Object.entries(transforms).map(([name, run]) => [name, run(loaded)] as const),
      ),
      'an arm of a machine': arm,
      'an arm of a mutant machine': mutantArm,
      'Machine.each': placed(loaded),
    }
    for (const [name, transition] of Object.entries(built)) {
      expect(Transition.isTransition(transition), name).toBe(true)
      for (const part of ['when', 'keeps', 'accepts', 'writes', 'emits', 'stateSchema'])
        expect(Reflect.set(transition, part, undefined), `${name}.${part}`).toBe(false)
    }
  })

  it('Machine.make refuses an arm whose obligations are not sealed, and one spread by hand', () => {
    for (const forge of [...Object.values(forgeries), (source: Source): Source => ({ ...source })])
      expect(() => Machine.make({ state: Loose, transitions: { Set: forge(loaded) } })).toThrow(
        /must come from a Transition or transform of this copy of MetaKit/,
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

  /** `transition` written for a page, its one write changed by `change`, and loaded. */
  const loadedWith = async <S, I, E, P>(
    transition: Transition.Transition<S, I, E, P>,
    change: (write: Record<string, unknown>) => void,
  ): Promise<Transition.Transition<S, I, E, P>> => {
    const written = structuredClone(
      await Effect.runPromise(Artifact.encodeLoadable(transition, { profile: Language.safeIntK3 })),
    )
    // cast: the plain data the loader reads
    change(written.bundle.writes[0] as unknown as Record<string, unknown>)
    return Result.getOrThrow(Interpreter.load(written, [Eq.isOp]))
  }
  const hashOf = <S, I, E, P>(transition: Transition.Transition<S, I, E, P>) =>
    Effect.runPromise(transitionFingerprint(transition))

  const Kept = Schema.Struct({ x: Schema.optionalKey(Schema.NullOr(Schema.String)) })
  const Clear = Transition.make({
    state: Kept,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.x, null)],
  })

  it('and what the state Schema beside it asks: neither replaces the other', async () => {
    const free = await loadedWith(Shut, write => delete write['requires'])
    expect(why(Transition.step(free, open, {}))).not.toBe('Unwritable')
    const bound = Transition.assemble({ ...free, stateSchema: Option.some(Doc) })
    expect(why(Transition.step(bound, open, {}))).toBe('Unwritable')
  })

  it('is part of the executable hash, so an answer kept for one is not served for the other', async () => {
    const from = await load(Shut)
    expect(await hashOf(Transition.assemble({ ...from }))).toBe(await hashOf(from))
    const free = await loadedWith(Shut, write => delete write['requires'])
    expect(why(Transition.step(free, open, {}))).not.toBe('Unwritable')
    expect(await hashOf(free)).not.toBe(await hashOf(from))

    const clears = await load(Clear)
    expect(await hashOf(Transition.assemble({ ...clears }))).toBe(await hashOf(clears))
    const omits = await loadedWith(Clear, write => {
      write['absence'] = { write: 'omit', forms: ['null', 'omitted'] }
    })
    const stored = [clears, omits].map(
      each => Result.getOrThrow(Transition.step(each, { x: 'hi' }, {})).state,
    )
    expect(stored).toEqual([{ x: null }, {}])
    expect(await hashOf(omits)).not.toBe(await hashOf(clears))

    // Beside a state Schema that stores a null, the definition still says what a null stores.
    const bound = Transition.assemble({ ...omits, stateSchema: Option.some(Kept) })
    expect(Result.getOrThrow(Transition.step(bound, { x: 'hi' }, {})).state).toEqual({})
  })

  const Two = Schema.Struct({ a: Schema.NullOr(Schema.String), b: Schema.NullOr(Schema.String) })
  const Both = Transition.make({
    state: Two,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.a, null), Transition.set(state.b, 'b')],
  })
  type Writes = Transition.Transition<typeof Two.Type, {}>['writes']
  const changes: Readonly<Record<string, (writes: Writes) => ReadonlyArray<object>>> = {
    'a bare equation': ([a, b]) => [{ _tag: a!._tag, target: a!.target, value: a!.value }, b!],
    'a write moved to another place': ([a]) => [{ ...a!, target: ['b'] }],
    'the variant of one with the hold of another': ([a, b]) => [
      { ...a!, optionHold: b!.optionHold },
    ],
    'a write without its hold': ([a]) => [{ ...a!, optionHold: undefined }],
    'a copy of its hold': ([a]) => [{ ...a!, optionHold: { ...a!.optionHold } }],
  }

  it.each(Object.entries(changes))(
    'assemble refuses %s, with and without a live Schema',
    async (_, change) => {
      const from = await load(Both)
      for (const stateSchema of [Option.none(), Option.some(Two)])
        expect(() =>
          // cast: writes of no loaded definition are what is asked about
          Transition.assemble({ ...from, stateSchema, writes: change(from.writes) as Writes }),
        ).toThrow(/is not one of the loaded definition's/)
      // Of a transition its Schemas say all of, any equation is taken.
      expect(() =>
        Transition.assemble({ ...Both, writes: change(Both.writes) as Writes }),
      ).not.toThrow()
    },
  )

  it('assemble refuses the writes of another loaded definition, whose state they were sealed for', async () => {
    const from = await load(Both)
    const others = {
      'one of the same shape': await load(
        Transition.make({
          state: Schema.Struct({ a: Schema.NullOr(Schema.Int), b: Schema.NullOr(Schema.String) }),
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.a, null)],
        }),
      ),
      'the same one loaded again': await load(Both),
    }
    for (const [name, other] of Object.entries(others))
      expect(
        // cast: writes of another definition are what is asked about
        () => Transition.assemble({ ...from, writes: other.writes as unknown as Writes }),
        name,
      ).toThrow(/is not one of the loaded definition's/)
  })

  it('takes the writes kept in another order, or some of them', async () => {
    const from = await load(Both)
    const [a, b] = from.writes
    const turned = Transition.assemble({ ...from, writes: [b!, a!] })
    expect(Result.getOrThrow(Transition.step(turned, { a: 'a', b: null }, {})).state).toEqual({
      a: null,
      b: 'b',
    })
    expect(Transition.assemble({ ...from, writes: [a!] }).writes).toHaveLength(1)
  })

  describe('a machine whose Schema stores a null another way leaves the arm the hold of its own', () => {
    const Narrow = Schema.Struct({ x: Schema.optional(Schema.String) })
    const placed = (arm: Transition.Transition<typeof Kept.Type, {}>) =>
      // cast: a machine state narrower than the arm's
      Machine.make({ state: Narrow as unknown as typeof Kept, transitions: { Clear: arm } })
        .transitions.Clear
    const start = { x: 'hi' }

    it('in the step and the compiled step', async () => {
      const arms = { live: placed(Clear), loaded: placed(await load(Clear)) }
      for (const [name, arm] of Object.entries(arms)) {
        expect(why(Transition.step(arm, start, {})), name).toBe('Invalid')
        expect(Compile.transition(arm)(start, {}), name).toMatchObject({
          ok: false,
          why: { _tag: 'Invalid' },
        })
      }
    })

    it('and a value that is no null is held as the machine holds it', async () => {
      const Tags = Schema.Struct({ x: Schema.NullOr(Schema.String) })
      const Opt = Schema.Struct({
        x: Schema.NullOr(Schema.Union([Schema.Option(Schema.String), Schema.String])),
      })
      const from = await load(
        Transition.make({
          state: Tags,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, null)],
        }),
      )
      const bound = Transition.assemble({ ...from, stateSchema: Option.some(Opt as never) })
      const held = bound.writes[0]!.optionHold!.held
      expect(held).toMatchObject({ _tag: 'Absence', write: 'null' })
      expect(held._tag === 'Absence' && Option.isSome(held.inner)).toBe(true)
    })
  })
})
