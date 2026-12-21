/**
 * Writing back the absence that was read changes nothing, through every door
 * that writes and in every form a field may hold no value (#926). The table
 * is generated: each set of the four forms of absence (a none, a null, a key
 * left out, a held undefined) a field's Schema can admit, crossed with each
 * form it holds and each door. The oracle is `docs/semantics.md`, "No value",
 * and no reader: a written null keeps the form held, and gives back the very
 * state; over a held value it stores the first form the Schema admits. A new
 * form is a row of `wraps` or `bodies`, a new door a row of `doors`.
 *
 * `small-agreement.test.ts` holds the other readers (SQL, the Abstract
 * checker, the prover) to the step this holds to the document.
 * `pnpm mutate packages/metakit/test/written-null-forms.mutations.ts`.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as History from '@doeixd/metakit/history'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { toHeldOptions } from './support/smallAgreement.js'

type Value = Schema.Codec<unknown>

/** The forms of absence, in the order `semantics.md` stores them over a value. */
const order = ['none', 'null', 'left out', 'undefined'] as const
type Form = (typeof order)[number]

interface Field {
  readonly label: string
  readonly schema: Value
  readonly admits: ReadonlyArray<Form>
  /** A value the field holds. */
  readonly value: unknown
}

/** A field's Schema inside its outer forms: with no `Option`, one alone, one beside another member. */
const bodies = [
  { label: 'Int', schema: Schema.Int, value: 1, holdsNone: false },
  {
    label: 'Option(Int)',
    schema: Schema.Option(Schema.Int),
    value: Option.some(1),
    holdsNone: true,
  },
  {
    label: 'Union(Option(Int), String)',
    schema: Schema.Union([Schema.Option(Schema.Int), Schema.String]),
    value: Option.some(1),
    holdsNone: true,
  },
] as const

interface Wrap {
  readonly form: Form
  readonly label: string
  readonly wrap: (inner: Value) => Value
}

/** The outer forms, innermost first: a key's own is outermost. */
const wraps: ReadonlyArray<Wrap> = [
  { form: 'undefined', label: 'UndefinedOr', wrap: inner => Schema.UndefinedOr(inner) },
  { form: 'null', label: 'NullOr', wrap: inner => Schema.NullOr(inner) },
  { form: 'left out', label: 'optionalKey', wrap: inner => Schema.optionalKey(inner) },
]

const subsets = wraps.reduce<ReadonlyArray<ReadonlyArray<Wrap>>>(
  (all, wrap) => [...all, ...all.map(each => [...each, wrap])],
  [[]],
)

/** Every field that admits an absence: each body inside each set of outer forms. */
const fields: ReadonlyArray<Field> = bodies.flatMap(({ label, schema, value, holdsNone }) =>
  subsets
    .filter(subset => holdsNone || subset.length > 0)
    .map(subset => ({
      label: subset.reduce<string>((inner, each) => `${each.label}(${inner})`, label),
      schema: subset.reduce<Value>((inner, each) => each.wrap(inner), schema),
      value,
      admits: order.filter(form =>
        form === 'none' ? holdsNone : subset.some(each => each.form === form),
      ),
    })),
)

interface Row {
  readonly id: string
  readonly a?: unknown
}
/** The row, typed with a key that may be left out: which forms `field` admits is a value here, not a type. */
const rowSchema = (field: Field): Schema.Codec<Row> =>
  Schema.Struct({ id: Schema.String, a: field.schema })
const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && 'id' in value && value.id === 'k'

const rowIn: Readonly<Record<Form, Row>> = {
  none: { id: 'k', a: Option.none() },
  null: { id: 'k', a: null },
  'left out': { id: 'k' },
  undefined: { id: 'k', a: undefined },
}

/** Whether `value` is a none as a state holds it, or as a page does (`Compile.Held`). */
const isNone = (value: unknown): boolean =>
  Option.isOption(value)
    ? Option.isNone(value)
    : typeof value === 'object' && value !== null && '_tag' in value && value._tag === 'None'

/** The form a row holds no value in, or `a value`. */
const formOf = (row: unknown): Form | 'a value' | 'no row' => {
  if (!isRow(row)) return 'no row'
  if (!Object.hasOwn(row, 'a')) return 'left out'
  if (row.a === null) return 'null'
  if (row.a === undefined) return 'undefined'
  return isNone(row.a) ? 'none' : 'a value'
}

/** What a door left: the row, and whether the state is the very one given; or its refusal by name. */
type Left =
  | { readonly row: unknown; readonly same: boolean }
  | { readonly refused: string }
  | { readonly declined: string }
type Door = (field: Field, start: Row) => Left | Promise<Left>

const NoInput = Schema.Struct({})

/** The outcome of a step from `state`, its row read by `rowOf`. */
const left = <S, E extends { readonly message: string }>(
  state: NoInfer<S>,
  stepped: Result.Result<{ readonly state: S }, E>,
  rowOf: (state: S) => unknown,
): Left =>
  Result.match(stepped, {
    onFailure: ({ message }) => ({ refused: message }),
    onSuccess: after => ({ row: rowOf(after.state), same: after.state === state }),
  })

/** `outcome` of a write of the whole record, a new object: which state holds it says nothing. */
const rebuilt = (outcome: Left): Left => ('row' in outcome ? { ...outcome, same: true } : outcome)

const folder = join(import.meta.dirname, `.written-null-forms-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))
let printedCount = 0

/** What `compile` gives, run as a page imports it, from `state`; the reason where `Compile` declines. */
const onPage = async (
  compile: () => Parameters<typeof Compile.source>[0],
  state: object,
  rowOf: (state: unknown) => unknown,
): Promise<Left> => {
  let text: string
  try {
    text = Compile.source(compile())
  } catch (error) {
    if (error instanceof LowerUnsupportedError) return { declined: error.message }
    throw error
  }
  const file = join(folder, `step${printedCount++}.mjs`)
  writeFileSync(file, text)
  const page: {
    readonly default: (state: unknown, input: unknown) => Compile.Outcome<unknown, unknown>
  } = await import(pathToFileURL(file).href)
  const held = toHeldOptions(state)
  const out = page.default(held, {})
  return out.ok
    ? { row: rowOf(out.state), same: out.state === held }
    : { refused: JSON.stringify(out.why) }
}

const setNull = (field: Field) =>
  Transition.make({
    state: rowSchema(field),
    input: NoInput,
    apply: $ => [Transition.set($.state.a, null)],
  })

const inRecord = (field: Field) => {
  const state = Schema.Struct({ r: rowSchema(field) })
  return Transition.make({
    state,
    input: NoInput,
    apply: $ => [Transition.set($.state.r.a, null)],
  })
}

const patchList = (field: Field) =>
  Transition.make({
    state: Schema.Struct({ rows: Schema.Array(rowSchema(field)) }),
    input: NoInput,
    apply: $ => [Transition.patch($.state.rows, 'k', () => ({ a: null }))],
  })

const eachClear = (field: Field, start: Row) => {
  const child = rowSchema(field)
  const Rows = Arr.keyed(child, row => row.id)
  const { clear } = Machine.each(
    Path.from(Schema.Struct({ rows: Rows })).rows,
    Machine.make({ state: child, transitions: { clear: setNull(field) } }),
  ).transitions
  return { clear, state: { rows: Keyed.make(Rows, [start]) } }
}

const firstRow = (state: unknown): unknown =>
  typeof state === 'object' && state !== null && 'rows' in state && Array.isArray(state.rows)
    ? state.rows[0]
    : undefined

const Counter = Schema.Struct({ n: Schema.Int })
const countWith = <I extends Schema.Codec<unknown>>(input: I) =>
  Machine.make({
    state: Counter,
    transitions: {
      Send: Transition.make({
        state: Counter,
        input,
        apply: $ => [Transition.set($.state.n, 1)],
      }),
    },
  })

const sameCounter = Migration.make({
  from: Counter,
  to: Counter,
  transform: ({ from }) => Migration.carry(from, Counter, {}),
})

const doors = {
  'a := null': (field, start) =>
    left(start, Transition.step(setNull(field), start, {}), state => state),
  'a := a': (field, start) => {
    const back = Transition.make({
      state: rowSchema(field),
      input: NoInput,
      apply: $ => [Transition.set($.state.a, $.state.a)],
    })
    return left(start, Transition.step(back, start, {}), state => state)
  },
  'a := input.v': (field, start) => {
    const copy = Transition.make({
      state: rowSchema(field),
      input: Schema.Struct({ v: Schema.Null }),
      apply: $ => [Transition.set($.state.a, $.input.v)],
    })
    return left(start, Transition.step(copy, start, { v: null }), state => state)
  },
  'Path.set': (field, start) => {
    const after = Path.set(Path.from(rowSchema(field)).a, start, null)
    return { row: after, same: after === start }
  },
  'r.a := null': (field, start) => {
    const state = { r: start }
    return left(state, Transition.step(inRecord(field), state, {}), after => after.r)
  },
  'a field of a variant := null': (field, start) => {
    const Open: Schema.Codec<{
      readonly _tag: 'Open'
      readonly id: string
      readonly a?: unknown
    }> = Schema.Struct({
      _tag: Schema.Literal('Open'),
      id: Schema.String,
      a: field.schema,
    })
    // Each member holds `a` by a Schema of its own, so the plan is told by the tag held (`ByVariant`).
    const Shut = Schema.Struct({ _tag: Schema.Literal('Shut'), a: Schema.Int })
    const state = Schema.Struct({
      p: Schema.Union([Open, Shut]),
    })
    const clear = Transition.make({
      state,
      input: NoInput,
      apply: $ => [Transition.set($.state.p.a, null)],
    })
    const from = { p: { _tag: 'Open' as const, ...start } }
    return left(from, Transition.step(clear, from, {}), after => after.p)
  },
  'r := a record holding null': (field, start) => {
    const state = Schema.Struct({ r: rowSchema(field) })
    const whole = Transition.make({
      state,
      input: Schema.Struct({ v: Schema.Struct({ id: Schema.String, a: Schema.Null }) }),
      apply: $ => [Transition.set($.state.r, $.input.v)],
    })
    const stepped = Transition.step(whole, { r: start }, { v: { id: 'k', a: null } })
    return rebuilt(left({ r: start }, stepped, after => after.r))
  },
  'r := Transition.replace with a: null': (field, start) => {
    const Rows = Schema.Struct({ id: Schema.String, a: field.schema })
    const state: Schema.Codec<{ readonly r: Row }> = Schema.Struct({ r: Rows })
    const replace = Transition.make({
      state,
      input: NoInput,
      apply: $ => [Transition.replace($.state.r, Rows, { id: $.state.r.id, a: null })],
    })
    return rebuilt(left({ r: start }, Transition.step(replace, { r: start }, {}), after => after.r))
  },
  'a patch of a list': (field, start) => {
    const state = { rows: [start] }
    return left(state, Transition.step(patchList(field), state, {}), after => after.rows[0])
  },
  'a patch of a keyed list': (field, start) => {
    const Rows = Arr.keyed(rowSchema(field), row => row.id)
    const patch = Transition.make({
      state: Schema.Struct({ rows: Rows }),
      input: NoInput,
      apply: $ => [Transition.patch($.state.rows, 'k', () => ({ a: null }))],
    })
    const state = { rows: Keyed.make(Rows, [start]) }
    return left(state, Transition.step(patch, state, {}), after => after.rows.toArray()[0])
  },
  'Machine.each': (field, start) => {
    const { clear, state } = eachClear(field, start)
    return left(state, Transition.step(clear, state, { id: 'k' }), after => after.rows.toArray()[0])
  },
  'Machine.applyObserved': (field, start) => {
    const clear = inRecord(field)
    const state = { r: start }
    return Result.match(Machine.stepObserved(clear, state, {}), {
      onFailure: ({ message }) => ({ refused: message }),
      onSuccess: ({ writes }) => ({
        row: Machine.applyObserved(state, writes, {
          schema: Schema.Struct({ r: rowSchema(field) }),
        }).r,
        same: writes.length === 0,
      }),
    })
  },
  'Compile.transition: a := null': (field, start) =>
    onPage(
      () => Compile.transition(setNull(field)),
      start,
      state => state,
    ),
  'Compile.transition: a patch of a list': (field, start) =>
    onPage(() => Compile.transition(patchList(field)), { rows: [start] }, firstRow),
  'a loaded bundle: a := null': async (field, start) => {
    const encoded = await Effect.runPromise(
      Effect.result(Artifact.encodeLoadable(setNull(field), { profile: Language.safeIntK3 })),
    )
    if (Result.isFailure(encoded)) return { declined: encoded.failure._tag }
    const loaded = Interpreter.load(structuredClone(encoded.success), Object.values(coreOps))
    return left(start, Transition.step(Result.getOrThrow(loaded), start, {}), state => state)
  },
  'a kept command of a migration': (field, start) => {
    const machine = countWith(Schema.Struct({ v: rowSchema(field) }))
    const migrated = Migration.machine({
      from: machine,
      to: machine,
      state: sameCounter,
      commands: ({ from, to }) => [Migration.keep(from.Send, to.Send)],
    })
    const sent = { _tag: 'Sent', arm: 'Send', input: { v: start }, supplied: {} } as const
    return Result.match(History.upcastCommand(migrated, { n: 0 }, sent), {
      onFailure: ({ message }) => ({ refused: message }),
      // The command is carried, not written: a value in it is given back too.
      onSuccess: ({ input }) => ({ row: input.v, same: true }),
    })
  },
} satisfies Readonly<Record<string, Door>>
type DoorName = keyof typeof doors

/** The doors that give back what the row holds: a value too, where the others write a null over it. */
const givesBack: ReadonlySet<string> = new Set<DoorName>([
  'a := a',
  'a kept command of a migration',
])

/** One asking of the table that the document decides otherwise than the code. */
interface Found {
  readonly field: string
  readonly held: Form | 'a value'
  readonly got: string
}

/**
 * The doors that still do otherwise, each with what closes it and every way
 * it does. Each must still be found, so its fix takes it off here.
 */
const open: Partial<
  Record<DoorName, { readonly closes: string; readonly is: (found: Found) => boolean }>
> = {
  'r := Transition.replace with a: null': {
    closes:
      'row 296, step 4 (decision 5): the record is built in the form its own place stores, before the place it is written to is known',
    is: ({ held }) => held !== 'none' && held !== 'a value',
  },
}

/** Every row of the table the door was asked, and those the document decides otherwise. */
const ask = async (door: Door, isGivenBack: boolean) => {
  const found: Array<Found> = []
  let asked = 0
  let declined = 0
  for (const field of fields)
    for (const start of [...field.admits.map(form => rowIn[form]), { id: 'k', a: field.value }]) {
      const held = formOf(start)
      if (held === 'no row') throw new Error('a start of the table is a row')
      const outcome = await door(field, start)
      if ('declined' in outcome) {
        declined++
        continue
      }
      asked++
      // Over a value, the first form the Schema admits, and a new state.
      const isAbsent = held !== 'a value'
      const got =
        'refused' in outcome
          ? `refused: ${outcome.refused}`
          : `${formOf(outcome.row)}${isAbsent && !outcome.same ? ', another state' : ''}`
      if (got !== (isAbsent || isGivenBack ? held : field.admits[0]))
        found.push({ field: field.label, held, got })
    }
  return { asked, declined, found }
}

describe('a written null keeps the form of absence held (#926)', () => {
  it('asks of every set of forms a Schema can admit', () => {
    expect(new Set(fields.map(({ admits }) => admits.join())).size).toBe(2 ** order.length - 1)
  })

  it.each(Object.entries(doors))('%s', async (name, door) => {
    const { asked, declined, found } = await ask(door, givesBack.has(name))
    expect(asked).toBeGreaterThan(0)
    // `Compile` and a bundle decline some Schemas by name; every other door answers for each.
    expect(declined > 0).toBe(name.startsWith('Compile') || name.startsWith('a loaded'))
    const known = Object.entries(open).find(([each]) => each === name)?.[1]
    expect(found.filter(each => known === undefined || !known.is(each))).toEqual([])
    if (known !== undefined)
      expect(
        found.length,
        `no longer reproduces, drop it from \`open\`: ${known.closes}`,
      ).toBeGreaterThan(0)
  })

  describe('a null onto a field that admits none is refused, with one reason and place in both steps', () => {
    const field: Field = { label: 'Int', schema: Schema.Int, value: 1, admits: [] }
    const row = { id: 'k', a: 1 }
    const whyOf = <A>(stepped: Result.Result<A, { readonly why: unknown }>): unknown =>
      Result.match(stepped, { onFailure: ({ why }) => why, onSuccess: () => 'committed' })

    it('by a patch, at the list it writes', () => {
      const patch = patchList(field)
      const state = { rows: [row] }
      const why = whyOf(Transition.step(patch, state, {}))
      expect(why).toMatchObject({
        _tag: 'Invalid',
        at: [{ name: 'rows' }],
      })
      expect(Compile.transition(patch)(state, {})).toMatchObject({ ok: false, why })
    })

    it('by Machine.each, at the field its child writes', () => {
      const { clear, state } = eachClear(field, row)
      const why = whyOf(Transition.step(clear, state, { id: 'k' }))
      expect(why).toMatchObject({
        _tag: 'Invalid',
        at: [{ name: 'rows' }, { key: 'k' }, { name: 'a' }],
      })
      expect(Compile.transition(clear)(state, { id: 'k' })).toMatchObject({ ok: false, why })
    })
  })

  it.each(fields)('an upcast command stores a null its term gives into $label', field => {
    const from = countWith(
      Schema.Struct({ v: Schema.Struct({ id: Schema.String, a: Schema.Null }) }),
    )
    const to = countWith(rowSchema(field))
    const migrated = Migration.machine({
      from,
      to,
      state: sameCounter,
      commands: arms => [
        Migration.upcast(arms.from.Send, arms.to.Send, { input: ({ input }) => input.v }),
      ],
    })
    const sent = {
      _tag: 'Sent',
      arm: 'Send',
      input: { v: { id: 'k', a: null } },
      supplied: {},
    } as const
    const upcast = Result.map(History.upcastCommand(migrated, { n: 0 }, sent), ({ input }) =>
      formOf(input),
    )
    // Nothing is held where it goes, so it is the first form the Schema admits.
    expect(upcast).toEqual(Result.succeed(field.admits[0]))
  })
})
