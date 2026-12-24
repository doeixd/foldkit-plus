/**
 * Text with a lone surrogate, read by a compiled step (row 296 step 2, #904).
 * Evaluation makes text well formed where a path reads it, so a stored
 * `'\ud800'` is `'\ufffd'` in every write, guard and record that reads it.
 * One table of the places a step reads a stored value holds the step compiled
 * in the process, the module `Compile.source` prints and the loaded bundle to
 * `Transition.step`.
 *
 * `pnpm mutate packages/metakit/test/compiled-text-domain.mutations.ts`
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Effect, Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import { coreOps } from '../src/build.js'
import * as Compile from '../src/compile.js'
import { Arr, Eq, Expr, Opt, Rec, Str, Transition } from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'
import * as Keyed from '../src/keyed.js'
import * as Language from '../src/language.js'
import * as Lowered from '../src/lowered.js'

const folder = join(import.meta.dirname, `.compiled-text-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const lone = '\ud800'
const Row = Schema.Struct({ id: Schema.String, label: Schema.String })
const Rows = Arr.keyed(Row, row => row.id)
const State = Schema.Struct({
  s: Schema.String,
  t: Schema.String,
  n: Schema.NullOr(Schema.Int),
  held: Schema.Option(Schema.String),
  inner: Schema.Struct({ text: Schema.String }),
  other: Schema.Struct({ text: Schema.String }),
  texts: Schema.Array(Schema.String),
  copies: Schema.Array(Schema.String),
  list: Schema.Array(Row),
  rows: Rows,
})
const Empty = Schema.Struct({})
const start = {
  s: '',
  t: `a${lone}b`,
  n: 0,
  held: Option.some(lone),
  inner: { text: lone },
  other: { text: '' },
  texts: [lone, 'b'],
  copies: [],
  list: [
    { id: 'x', label: lone },
    { id: lone, label: 'second' },
  ],
  rows: Keyed.make(Rows, [
    { id: 'x', label: lone },
    { id: 'y', label: 'second' },
  ]),
}

const steps = {
  'a field': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [Transition.set(state.s, state.t)],
  }),
  'a field below a record': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [Transition.set(state.s, state.inner.text)],
  }),
  'a whole record': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [Transition.set(state.other, state.inner)],
  }),
  'a record made of fields': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [
      Transition.set(state.other, Rec.make(State.fields.other, { text: state.t })),
    ],
  }),
  'a whole list': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [Transition.set(state.copies, state.texts)],
  }),
  'an Option': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [Transition.set(state.s, Opt.getOrElse(state.held, ''))],
  }),
  'a guard': Transition.make({
    state: State,
    input: Empty,
    when: ({ state }) => Eq.is(state.t, 'a\ufffdb'),
    apply: ({ state }) => [Transition.set(state.n, 1)],
  }),
  'a match': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [
      Transition.set(state.n, Expr.matchOrElse(state.t, { 'a\ufffdb': 1 }, 2)),
    ],
  }),
  'an operand of text': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [
      Transition.set(state.s, Str.concat(state.t, state.t)),
      Transition.set(state.n, Str.len(state.t)),
    ],
  }),
  'a row of a list': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [
      Transition.set(
        state.n,
        Arr.count(state.list, row => Eq.is(row.label, '\ufffd')),
      ),
    ],
  }),
  'a row of a keyed list': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [
      Transition.set(
        state.n,
        Arr.count(state.rows, row => Eq.is(row.label, '\ufffd')),
      ),
    ],
  }),
  'an element that is text': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [
      Transition.set(
        state.n,
        Arr.count(state.texts, text => Eq.is(text, '\ufffd')),
      ),
    ],
  }),
  'kept elements': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [
      Transition.set(
        state.copies,
        Arr.keep(state.texts, text => Eq.isNot(text, 'b')),
      ),
    ],
  }),
  'an appended element': Transition.make({
    state: State,
    input: Empty,
    apply: ({ state }) => [Transition.append(state.texts, state.inner.text)],
  }),
  'an emitted field': Transition.make({
    state: State,
    input: Empty,
    apply: () => [],
    emits: ({ state }) => [Transition.emit('Seen', { t: state.t, inner: state.inner })],
  }),
}
const fromInput = Transition.make({
  state: State,
  input: Schema.Struct({ text: Schema.String, inner: Schema.Struct({ text: Schema.String }) }),
  apply: ({ state, input }) => [
    Transition.set(state.s, input.text),
    Transition.set(state.other, input.inner),
  ],
})
const fromSupplied = Transition.make({
  state: State,
  input: Empty,
  supplied: { now: Schema.String },
  apply: ({ state, supplied }) => [Transition.set(state.s, supplied.now)],
})

/** What a step left, without the two fields no step here writes, whose form differs by reader. */
const left = (state: object, emitted: unknown) => {
  const fields: Record<string, unknown> = { ...state }
  delete fields['rows']
  delete fields['held']
  return { state: fields, emitted }
}

/** The start as a page holds it: a plain Option and a keyed table. */
const pageStart = {
  ...start,
  held: { _tag: 'Some', value: lone },
  rows: Lowered.keyed('id', Keyed.toArray(start.rows)),
}

const Answer = Schema.Struct({
  ok: Schema.Literal(true),
  state: Schema.Record(Schema.String, Schema.Unknown),
  emitted: Schema.Array(Schema.Unknown),
})
/** A compiled step's answer as `left` shows the reference's; a refusal fails here. */
const answered = (answer: unknown) => {
  const { state, emitted } = Schema.decodeUnknownSync(Answer)(answer)
  return left(state, emitted)
}

let printed = 0
/** The step as a page runs it, from the module `Compile.source` prints. */
const onPage = async (compiled: Parameters<typeof Compile.source>[0]) => {
  const file = join(folder, `s${printed++}.mjs`)
  writeFileSync(file, Compile.source(compiled))
  const module: { readonly default: (...args: ReadonlyArray<unknown>) => unknown } = await import(
    /* @vite-ignore */ pathToFileURL(file).href
  )
  return module.default
}

/** The steps a bundle's profile declines by name: its slots are scalars, not records, lists or Options. */
const declined: ReadonlySet<string> = new Set([
  'a whole record',
  'a record made of fields',
  'a whole list',
  'kept elements',
  'an appended element',
  'an emitted field',
  'an Option',
  'a row of a list',
  'a row of a keyed list',
  'an element that is text',
  'input',
])
/** The step as `loadables()` ships it, encoded, sent as data and loaded; none where the profile declines it. */
const loadedOf = async <S, I, E, P>(name: string, step: Transition.Transition<S, I, E, P>) => {
  const encoded = await Effect.runPromise(
    Effect.result(Artifact.encodeLoadable(step, { profile: Language.safeIntK3 })),
  )
  expect(Result.isFailure(encoded)).toBe(declined.has(name))
  return Result.getSuccess(encoded).pipe(
    Option.map(sent =>
      Result.getOrThrow(Interpreter.load(structuredClone(sent), Object.values(coreOps))),
    ),
  )
}

describe('a compiled step reads stored text well formed', () => {
  it.each(Object.entries(steps))('%s', async (name, step) => {
    const { state, emitted } = Result.getOrThrow(Transition.step(step, start, {}))
    const expected = left(state, emitted)
    // Each step shows the text it read, so a reader that answers `start` cannot agree.
    expect(expected).not.toEqual(left(start, []))
    for (const loaded of Option.toArray(await loadedOf(name, step))) {
      const answer = Result.getOrThrow(Transition.step(loaded, start, {}))
      expect(left(answer.state, answer.emitted)).toEqual(expected)
    }
    const compiled = Compile.transition(step)
    for (const answer of [compiled(start, {}), (await onPage(compiled))(pageStart, {})])
      expect(answered(answer)).toEqual(expected)
  })

  it('normalizes the copied record, list and keys while leaving their sources alone', async () => {
    const Held = Schema.Struct({
      record: Schema.Struct({ text: Schema.String }),
      list: Schema.Array(Schema.String),
      open: Schema.Unknown,
      records: Schema.Array(Schema.Struct({ text: Schema.String })),
      lists: Schema.Array(Schema.Array(Schema.String)),
      opens: Schema.Array(Schema.Unknown),
    })
    const Copy = Transition.make({
      state: Held,
      input: Empty,
      apply: ({ state }) => [
        Transition.append(state.records, state.record),
        Transition.append(state.lists, state.list),
        Transition.append(state.opens, state.open),
      ],
    })
    const pair = lone + '\udfff'
    const below = { record: { text: lone }, list: [lone], open: { [lone]: [lone], [pair]: [pair] } }
    const from = { ...below, records: [], lists: [], opens: [] }
    const expected = {
      ...below,
      records: [{ text: '\ufffd' }],
      lists: [['\ufffd']],
      opens: [{ '\ufffd': ['\ufffd'], [pair]: [pair] }],
    }
    expect(Result.getOrThrow(Transition.step(Copy, from, {})).state).toEqual(expected)
    const compiled = Compile.transition(Copy)
    const page = await onPage(compiled)
    for (const answer of [compiled(from, {}), page(from, {})])
      expect(answered(answer).state).toEqual(expected)
    const collision = { ...from, open: { [lone]: 1, '\ufffd': 2 } }
    for (const answer of [compiled(collision, {}), page(collision, {})])
      expect(answer).toMatchObject({
        ok: false,
        why: { _tag: 'Evaluation', refusal: { reason: 'unsupported', at: 'path' } },
      })
  })

  it('input and supplied values', async () => {
    const input = { text: lone, inner: { text: lone } }
    const given = Result.getOrThrow(Transition.step(fromInput, start, input))
    expect(given.state.s).toBe('\ufffd')
    for (const loaded of Option.toArray(await loadedOf('input', fromInput))) {
      const answer = Result.getOrThrow(Transition.step(loaded, start, input))
      expect(left(answer.state, answer.emitted)).toEqual(left(given.state, given.emitted))
    }
    const compiled = Compile.transition(fromInput)
    for (const answer of [compiled(start, input), (await onPage(compiled))(pageStart, input)])
      expect(answered(answer)).toEqual(left(given.state, given.emitted))

    const now = { now: lone }
    const supplied = Result.getOrThrow(Transition.step(fromSupplied, start, {}, now))
    expect(supplied.state.s).toBe('\ufffd')
    for (const loaded of Option.toArray(await loadedOf('supplied', fromSupplied))) {
      const answer = Result.getOrThrow(Transition.step(loaded, start, {}, now))
      expect(left(answer.state, answer.emitted)).toEqual(left(supplied.state, supplied.emitted))
    }
    const compiledSupplied = Compile.transition(fromSupplied)
    for (const answer of [
      compiledSupplied(start, {}, now),
      (await onPage(compiledSupplied))(pageStart, {}, now),
    ])
      expect(answered(answer)).toEqual(left(supplied.state, supplied.emitted))
  })
})
