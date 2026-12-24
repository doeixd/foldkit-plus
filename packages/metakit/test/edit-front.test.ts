import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import { Front, Normalize, Pass, Pipeline } from '@doeixd/metakit/kit'
import * as Lowered from '@doeixd/metakit/lowered'
import { Law } from '@doeixd/metakit/pass/laws'
import { jsPipelines } from '../src/compileJsPipeline.js'
import { specializingFront } from '../src/passes/specialize.js'

const Row = Schema.Struct({ id: Schema.Int, text: Schema.String })
const Rows = Arr.keyed(Row, row => row.id)
const State = Schema.Struct({ rows: Rows })
const stored = [{ id: 1, text: '\ud800' }]
const read = [{ id: 1, text: '\ufffd' }]
const fresh = { id: 2, text: '\ud801' }
const state = { rows: Keyed.make(Rows, stored) }
const page = { rows: Lowered.keyed('id', stored) }

const skip = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [
    Transition.set(
      state.rows,
      Expr.when(Eq.is(input.id, 1), {
        then: state.rows,
        else: Transition.append(state.rows, input).value,
      }),
    ),
  ],
})
const remove = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.remove(state.rows, input.id)],
})
const append = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.append(state.rows, input)],
})
const fields = Transition.make({
  state: State,
  input: Row,
  apply: ({ state, input }) => [Transition.insert(state.rows, { id: input.id, text: input.text })],
})

it.each([
  ['conditional append', skip, stored[0]!],
  ['removal', remove, fresh],
] as const)('specialization keeps the untouched rows of a %s', (_, edit, input) => {
  const front = specializingFront({ partial: { state, input } })
  const specialized = Compile.Front.transition(front, edit)
  expect(Result.getOrThrow(Transition.step(specialized, state, input)).state).toBe(state)
  const next = Compile.transition(edit, { front })(page, input)
  if (!next.ok) throw next.why
  expect(Lowered.rows('stored', next.state.rows)).toStrictEqual(stored)
})

const Input = Schema.Union([
  Schema.TaggedStruct('Add', { row: Row }),
  Schema.TaggedStruct('Keep', {}),
  Schema.TaggedStruct('Clear', {}),
])
const choose = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [
    Transition.set(
      state.rows,
      Expr.matchTags(
        input,
        {
          Add: ({ row }) => Transition.append(state.rows, row).value,
          Keep: () => state.rows,
        },
        [],
      ),
    ),
  ],
})

it.each([
  [{ _tag: 'Add', row: fresh }, [...read, { id: 2, text: '\ufffd' }]],
  [{ _tag: 'Keep' }, read],
  [{ _tag: 'Clear' }, []],
] as const)(
  'a Match arm gives a term even when it reads the destination (%o)',
  (input, expected) => {
    const next = Result.getOrThrow(Transition.step(choose, state, input))
    expect(Keyed.toArray(next.state.rows)).toStrictEqual(expected)
    const compiled = Compile.transition(choose)(page, input)
    if (!compiled.ok) throw compiled.why
    expect(Lowered.rows('stored', compiled.state.rows)).toStrictEqual(expected)
  },
)

it('refuses a rewrite turning a term into a storage edit', () => {
  const front = specializingFront({ partial: { input: { _tag: 'Add' } } })
  expect(() => Compile.Front.transition(front, choose)).toThrow(
    expect.objectContaining({
      at: 'front',
      reason: 'unsupported',
      detail: expect.stringContaining('stored list edit'),
    }),
  )
})

it('does not give a nested opaque arm access to storage', () => {
  const opaque = Node.Opaque({
    name: 'nested',
    gives: Node.storedResult,
    reads: Option.some([]),
    run: () => {
      throw new Error('ran a stored callback')
    },
  })
  const step = Transition.make({
    state: State,
    input: Row,
    apply: ({ state, input }) => [
      Transition.set(
        state.rows,
        Expr.when(Eq.is(input.id, 2), {
          then: Expr.fromNode<unknown, ReadonlyArray<typeof Row.Type>>(opaque),
          else: Transition.append(state.rows, input).value,
        }),
      ),
    ],
  })
  const failure = Option.getOrThrow(Result.getFailure(Transition.step(step, state, fresh)))
  expect(failure.why).toMatchObject({
    _tag: 'Evaluation',
    refusal: { at: 'opaque', reason: 'unsupported' },
  })
})

it.each([
  ['append', append, ['Lit', 'Path']],
  ['insert fields', fields, ['Lit', 'Call', 'Lit', 'Path', 'Path']],
  ['conditional append', skip, ['Lit', 'Call', 'Path']],
  ['remove', remove, ['Lit', 'Call']],
] as const)('Law.trace witnesses precisely the terms rewritten for %s', (_, step, expected) => {
  const visited: Node.Node[] = []
  const traced: Node.Node[] = []
  const pass = Pass.rewrite({
    id: 'test.edit',
    version: 1,
    rewrite: (node: Node.Node) => {
      visited.push(node)
      return node
    },
  })
  const front = Front.standard.pipe(Pipeline.after(Normalize.pass, pass))
  const witness = Law.witness({
    pass,
    law: 'same',
    check: (node, result) => {
      traced.push(node)
      expect(Result.getOrThrow(result)).toBe(node)
      return Option.none()
    },
  })
  const run = Pipeline.runSyncWithTrace(jsPipelines(front).transition, step)
  expect(Result.isSuccess(run.result)).toBe(true)
  expect(Law.trace(run, [witness])).toEqual(Result.succeed(Option.none()))
  expect(visited.map(node => node._tag)).toEqual(expected)
  expect(traced).toStrictEqual(visited)
})
