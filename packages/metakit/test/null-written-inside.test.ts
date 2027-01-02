/**
 * A null written where the place holds no absence refuses the step as
 * `Invalid`, however deep in the value written it stands: evaluation, the
 * compiled step, the checker and the prover say the same (semantics §6, step 5).
 */
import { Rec, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Prove from '@doeixd/metakit/prove'
import * as Verdict from '@doeixd/metakit/verdict'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const { Int, NullOr, Struct, TaggedStruct } = Schema
const Row = Struct({ d: Schema.String, k: Int })
const Closed = TaggedStruct('Closed', { k: Int })
const Open = TaggedStruct('Open', { d: Schema.String, k: Int })
const Phase = Schema.Union([Closed, Open])
const One = Struct({ a: Schema.String, x: Int })
const Untagged = Schema.Union([One, Struct({ b: Int })])
const Deep = Struct({ phase: Phase })
/** The places of a state the prover makes a witness of: it makes none where a union has no tag. */
const Plain = Struct({
  none: NullOr(Schema.String),
  text: Schema.String,
  row: Row,
  rows: Schema.Array(Row),
})
const State = Struct({
  none: NullOr(Schema.String),
  text: Schema.String,
  row: Row,
  phase: Phase,
  untagged: Untagged,
  deep: Deep,
  maybeRow: Schema.Option(Row),
  maybePhase: Schema.Option(Phase),
  rows: Schema.Array(Row),
})
const start: typeof State.Type = {
  none: null,
  text: 'a',
  row: { d: 'a', k: 1 },
  phase: { _tag: 'Closed', k: 1 },
  untagged: { a: 'a', x: 1 },
  deep: { phase: { _tag: 'Closed', k: 1 } },
  maybeRow: Option.none(),
  maybePhase: Option.none(),
  rows: [],
}

// The types refuse each of these writes: a state from elsewhere may still hold the null.
const { set } = Transition as any
const { make } = Rec as any
const { append } = Transition as any

const writes: Readonly<Record<string, readonly [target: string, write: (s: any) => unknown]>> = {
  'a field': ['text', s => set(s.text, s.none)],
  'a field of a record': ['row.d', s => set(s.row.d, s.none)],
  'a record': ['row', s => set(s.row, make(Row, { d: s.none, k: 1 }))],
  'a member of a union': ['phase', s => set(s.phase, make(Open, { d: s.none, k: 1 }))],
  'a member, from a field another member lacks': [
    'phase',
    s => set(s.phase, make(Open, { d: s.phase.d, k: 1 })),
  ],
  'a member with no tag': ['untagged', s => set(s.untagged, make(One, { a: s.none, x: 1 }))],
  'a member in a record': [
    'deep',
    s => set(s.deep, make(Deep, { phase: make(Open, { d: s.none, k: 1 }) })),
  ],
  'a record in an Option': ['maybeRow', s => set(s.maybeRow, make(Row, { d: s.none, k: 1 }))],
  'a member in an Option': ['maybePhase', s => set(s.maybePhase, make(Open, { d: s.none, k: 1 }))],
  'a row added to a list': ['rows', s => append(s.rows, make(Row, { d: s.none, k: 1 }))],
}

/** What the checker leaves open: it follows no value into a list. */
const open = ['a row added to a list']

it.each(Object.entries(writes))('%s', (name, [target, write]) => {
  const move = Transition.make({
    state: State,
    input: Struct({}),
    apply: ({ state }) => [write(state) as never],
  })
  const at = target.split('.')
  const why = {
    _tag: 'Invalid',
    origin: { _tag: 'Write', target: at },
    at: at.map(field => ({ _tag: 'Field', name: field })),
  }
  const stepped = Transition.step(move, start, {})
  expect(Result.isFailure(stepped) && stepped.failure.why).toMatchObject(why)
  expect(Compile.transition(move)(start, {})).toMatchObject({ ok: false, why })

  const verdict = Abstract.checkTransition(State, move)
  if (open.includes(name)) expect(Verdict.isUnknown(verdict)).toBe(true)
  // Its witness is replayed, so a `False` is a step that is refused so.
  else expect(verdict).satisfy(Verdict.isFalse)
})

it.each(['a field', 'a record', 'a row added to a list'])('the prover refutes %s', async name => {
  const move = Transition.make({
    state: Plain,
    input: Struct({}),
    apply: ({ state }) => [writes[name]![1](state) as never],
  })
  const verdict = await Effect.runPromise(Prove.transition(Plain, move, { timeoutMs: 20_000 }))
  expect(verdict).toSatisfy(Verdict.isFalse)
})
