/**
 * Every reader of a transition asks every check its input and supplied values
 * owe: the live Schema's and those a loaded definition recorded. Each way to
 * have both is crossed with each reader and each value, and the reference
 * step answers for all of them, so a reader that takes one check for the
 * whole of what is owed fails here.
 *
 * `pnpm mutate packages/metakit/test/admission-readers.mutations.ts`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Change from '@doeixd/metakit/change'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'
import { transitionFingerprint } from '../src/transitionHash.js'

const profile = Language.safeIntK3
const written = async <S, I, E, P>(transition: Transition.Transition<S, I, E, P>) =>
  structuredClone(await Effect.runPromise(Artifact.encodeLoadable(transition, { profile })))
const load = async <S, I, E, P>(
  transition: Transition.Transition<S, I, E, P>,
): Promise<Transition.Transition<S, I, E, P>> =>
  Result.getOrThrow(Interpreter.load(await written(transition), []))

const Row = Schema.Struct({ id: Schema.String, n: Schema.Int })
// `tag` and `by` are read by no term, so a definition may be written whatever number they are.
const Given = Schema.Struct({ n: Schema.Int, tag: Schema.Int })
const Wider = Schema.Struct({ n: Schema.Int, tag: Schema.Number })
const Crossing = Schema.Struct({ n: Schema.Int, tag: Schema.Number.check(Schema.isGreaterThan(0)) })
const By = Schema.Struct({ by: Schema.Int })
const ByWider = Schema.Struct({ by: Schema.Number })

const Put = Transition.make({
  state: Row,
  input: Given,
  supplied: { by: Schema.Int },
  apply: ({ state, input }) => [Transition.set(state.n, input.n)],
})
const loaded = await load(Put)

/** `Put`'s definition, stating a wider check of each value before its own. */
const twoChecks = async () => {
  const definition = await written(Put)
  const wider = await written(
    Transition.make({
      state: Row,
      input: Wider,
      supplied: { by: Schema.Number },
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    }),
  )
  return Result.getOrThrow(
    Interpreter.load(
      {
        ...definition,
        accepts: {
          input: [...wider.accepts.input, ...definition.accepts.input],
          supplied: [...wider.accepts.supplied, ...definition.accepts.supplied],
        },
      },
      [],
    ),
  )
}

type Carrier = Transition.Transition<typeof Row.Type, typeof Wider.Type, never, typeof ByWider.Type>

/** Each way to owe a recorded check, alone or beside a live Schema that is wider or crosses it. */
const carriers: Readonly<Record<string, Carrier>> = {
  'the recorded checks beside a live state': Transition.assemble({
    ...loaded,
    stateSchema: Option.some(Row),
  }),
  'live Schemas wider than the recorded checks': Transition.assemble({
    ...loaded,
    stateSchema: Option.some(Row),
    inputSchema: Option.some(Wider),
    suppliedSchema: Option.some(ByWider),
  }),
  'live Schemas that cross the recorded checks': Transition.assemble({
    ...loaded,
    stateSchema: Option.some(Row),
    inputSchema: Option.some(Crossing),
    suppliedSchema: Option.some(By),
  }),
  'two recorded checks, the wider first': Transition.assemble({
    ...(await twoChecks()),
    stateSchema: Option.some(Row),
  }),
}

const values: Readonly<
  Record<string, { readonly input: typeof Given.Type; readonly by: typeof By.Type }>
> = {
  'both good': { input: { n: 1, tag: 1 }, by: { by: 1 } },
  'an input the recorded check refuses': { input: { n: 1, tag: 1.5 }, by: { by: 1 } },
  'an input a crossing Schema refuses': { input: { n: 1, tag: -1 }, by: { by: 1 } },
  'a supplied value the recorded check refuses': { input: { n: 1, tag: 1 }, by: { by: 1.5 } },
}

const state = { id: 'a', n: 0 }

/** The stage that refused, or `admitted`. */
const stageOf = (
  result: Result.Result<
    unknown,
    { readonly _tag: string; readonly why?: { readonly _tag: string } }
  >,
): string =>
  Result.isSuccess(result) ? 'admitted' : (result.failure.why?._tag ?? result.failure._tag)

type Reader = (carrier: Carrier, value: (typeof values)[string]) => string | Promise<string>

const readers: Readonly<Record<string, Reader>> = {
  'Transition.refusal': (carrier, { input, by }) => {
    const refused = (supplied: typeof By.Type) =>
      Transition.refusal(carrier, { state, input, supplied }).outcome === 'refused'
    if (refused({ by: 1 })) return 'Input'
    return refused(by) ? 'Supplied' : 'admitted'
  },
  'Compile.transition': (carrier, { input, by }) => {
    const stepped = Compile.transition(carrier)(state, input, by)
    return stepped.ok ? 'admitted' : stepped.why._tag
  },
  'Sql.toUpdate': (carrier, { input, by }) =>
    stageOf(Sql.toUpdate('t', carrier, input, { dialect: 'sqlite', supplied: by })),
  'Machine.dispatch': (carrier, { input, by }) =>
    stageOf(
      Machine.dispatch(
        Machine.make({ state: Row, transitions: { Put: carrier } }),
        state,
        { _tag: 'Put', input },
        { supplied: by },
      ),
    ),
}

const expected: Readonly<Record<string, ReadonlyArray<string>>> = {
  'the recorded checks beside a live state': ['admitted', 'Input', 'admitted', 'Supplied'],
  'live Schemas wider than the recorded checks': ['admitted', 'Input', 'admitted', 'Supplied'],
  'live Schemas that cross the recorded checks': ['admitted', 'Input', 'Input', 'Supplied'],
  'two recorded checks, the wider first': ['admitted', 'Input', 'admitted', 'Supplied'],
}

describe('every reader asks every check a value owes', () => {
  describe.each(Object.entries(carriers))('%s', (name, carrier) => {
    it('Transition.step asks them all', () => {
      expect(
        Object.values(values).map(({ input, by }) =>
          stageOf(Transition.step(carrier, state, input, by)),
        ),
      ).toEqual(expected[name])
    })
    it.each(Object.entries(readers))('%s answers as the step', async (_, read) => {
      const answers: Array<string> = []
      for (const value of Object.values(values)) answers.push(await read(carrier, value))
      expect(answers).toEqual(expected[name])
    })
    it('Artifact.encodeLoadable writes none of them down as less', async () => {
      const refused = await Effect.runPromise(
        Effect.flip(Artifact.encodeLoadable(carrier, { profile })),
      )
      expect(refused._tag).toBe('BundleRefusedError')
    })
  })

  it.each(['input', 'supplied'] as const)('a loaded step alone asks both of %s', async part => {
    const both = await twoChecks()
    const bad =
      values[`${part === 'input' ? 'an input' : 'a supplied value'} the recorded check refuses`]!
    expect(stageOf(Transition.step(both, state, bad.input, bad.by))).toBe(
      part === 'input' ? 'Input' : 'Supplied',
    )
  })
})

it('a compiled step declines where the first check of a value has no plain form and the second has one', () => {
  const Even = Schema.Struct({ n: Schema.Int, tag: Schema.Int.check(Schema.isMultipleOf(2)) })
  const beside = (inputSchema: typeof Given) =>
    Transition.assemble({
      ...loaded,
      stateSchema: Option.some(Row),
      inputSchema: Option.some(inputSchema),
    })
  const plain = (carrier: ReturnType<typeof beside>) =>
    carrier.accepts.input.map(check => Option.isSome(Transition.portableCheck(check)))
  expect([plain(beside(Even)), plain(beside(Given))]).toEqual([
    [false, true],
    [true, true],
  ])
  expect(() => Compile.source(Compile.transition(beside(Even)))).toThrow(
    /a check that has no plain form/,
  )
  expect(() => Compile.source(Compile.transition(beside(Given)))).not.toThrow()
})

/** What stands where a list of checks should, made of a list that is one. */
const noLists: Readonly<Record<string, (checks: ReadonlyArray<object>) => unknown>> = {
  'the one check an earlier version wrote': ([check]) => check,
  'nothing at all': () => undefined,
  'an object with the entries and length of a list': checks => ({
    ...checks,
    length: checks.length,
  }),
  'a list with a hole': checks => Object.assign([...checks], { length: checks.length + 1 }),
  'a list with a hole its prototype fills': checks =>
    Object.setPrototypeOf(
      Object.assign([...checks], { length: checks.length + 1 }),
      Object.assign(Object.create(Array.prototype), { [checks.length]: checks[0] }),
    ),
  'a list of nulls': () => [null],
}

describe.each(['input', 'supplied'] as const)('accepts.%s, where a caller gives it', part => {
  it.each(Object.entries(noLists))('is refused by name as %s', async (_, instead) => {
    const definition = await written(Put)
    const loadedOf = (accepts: object) =>
      // cast: what no type lets by is what is asked about
      Interpreter.load({ ...definition, accepts } as unknown as typeof definition, [])
    const refused = loadedOf({ ...definition.accepts, [part]: instead(definition.accepts[part]) })
    expect(Result.isFailure(refused) && refused.failure).toMatchObject({
      _tag: 'MissingAdmission',
      of: part,
    })
    expect(Result.isFailure(refused) && refused.failure.message).toContain(`accepts.${part}`)

    const planned = (accepts: object) =>
      Effect.runSync(
        // cast: as above
        Change.plan({ ...Put, accepts } as unknown as typeof Put, Path.from(Row).id),
      )
    expect(() => planned({ ...Put.accepts, [part]: instead(Put.accepts[part]) })).toThrow(
      `accepts.${part} of a transition is not a list of checks`,
    )
    expect(() => planned({ ...Put.accepts })).not.toThrow()
  })

  it('is refused at load where the definition has no accepts', async () => {
    const { accepts: _, ...rest } = await written(Put)
    // cast: as above
    const refused = Interpreter.load(rest as unknown as Awaited<ReturnType<typeof written>>, [])
    expect(Result.isFailure(refused) && refused.failure._tag).toBe('MissingAdmission')
  })
})

const Page = Schema.Struct({ rows: Arr.keyed(Row, row => row.id) })
const page = Schema.decodeSync(Page)({ rows: [{ id: 'a', n: 0 }] })

/** A step that records its input as `recorded`, given the wider Schema. */
const recording = async (recorded: typeof Given | typeof Wider) => {
  const child = await load(
    Transition.make({
      state: Row,
      input: recorded,
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    }),
  )
  return Transition.assemble({ ...child, inputSchema: Option.some(Wider) })
}

/** That step placed on each row. */
const placed = async (recorded: typeof Given | typeof Wider) => {
  const Put = await recording(recorded)
  return Machine.make({
    state: Page,
    transitions: Machine.each(
      Path.from(Page).rows,
      Machine.make({ state: Row, transitions: { Put } }),
    ).transitions,
  }).transitions.Put
}

describe('a recorded check of a child placed by Machine.each is a check of the placed input', () => {
  it('so the compiled step refuses what the step refuses', async () => {
    const put = await placed(Given)
    const compiled = Compile.transition(put)
    const bad = { id: 'a', n: 2, tag: 1.5 }
    const good = { id: 'a', n: 2, tag: 1 }
    expect(stageOf(Transition.step(put, page, bad))).toBe('Input')
    expect(compiled(page, bad)).toMatchObject({ ok: false, why: { _tag: 'Input' } })
    expect(stageOf(Transition.step(put, page, good))).toBe('admitted')
    expect(compiled(page, good)).toMatchObject({ ok: true })
  })
})

it('two steps that record different checks beside one Schema have different hashes', async () => {
  const [a, b] = await Promise.all(
    [Given, Wider].map(async recorded =>
      Effect.runPromise(transitionFingerprint(await recording(recorded))),
    ),
  )
  expect(a).not.toBe(b)
})
