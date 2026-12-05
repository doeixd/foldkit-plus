import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Arr from '../src/ops/arr.js'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Machine from '../src/machine.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'
import * as Pairs from '../src/pairs.js'

const Todo = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  completed: Schema.Boolean,
})
type Todo = typeof Todo.Type

const AppModel = Schema.Struct({
  todos: Schema.Array(Todo),
})
type AppModel = typeof AppModel.Type

const TodoMachine = Machine.make({
  state: Todo,
  transitions: {
    Renamed: Transition.make({
      state: Todo,
      input: Schema.Struct({ title: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.title, input.title)],
    }),
    Toggled: Transition.make({
      state: Todo,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.completed, Bool.not(state.completed))],
    }),
    ArchiveIfDone: Transition.make({
      state: Todo,
      input: Schema.Struct({ title: Schema.String }),
      when: ({ state }) => state.completed,
      apply: ({ state, input }) => [Transition.set(state.title, input.title)],
    }),
  },
})

const EachApp = Machine.compose({
  state: AppModel,
  transitions: {
    MovedTodo: Transition.make({
      state: AppModel,
      input: Schema.Struct({ id: Schema.String, toIndex: Schema.Int }),
      apply: ({ state, input }) => [Transition.move(state.todos, input.id, input.toIndex)],
    }),
  },
  children: {
    '': Machine.each(Path.from(AppModel).todos, each => each.id, TodoMachine),
  },
})

const PatchApp = Machine.make({
  state: AppModel,
  transitions: {
    Renamed: Transition.make({
      state: AppModel,
      input: Schema.Struct({ id: Schema.String, title: Schema.String }),
      apply: ({ state, input }) => [
        Transition.patch(state.todos, input.id, () => ({ title: input.title })),
      ],
    }),
  },
})

describe('Machine.each & Transition.move (Bout 3.2)', () => {
  it('replays RenamedTodo via Machine.each identically to Transition.patch, preserving identity on no-ops', () => {
    const start: AppModel = {
      todos: [
        { id: 'a', title: 'Milk', completed: false },
        { id: 'b', title: 'Eggs', completed: true },
        { id: 'c', title: 'Bread', completed: false },
      ],
    }

    // Deterministic seeded sequence including hits, no-op same-title renames, and missing ids.
    const steps: ReadonlyArray<{ readonly id: string; readonly title: string }> = [
      { id: 'a', title: 'Oat milk' },
      { id: 'a', title: 'Oat milk' }, // no-op: same title
      { id: 'missing', title: 'Ghost' }, // no-op: missing key
      { id: 'c', title: 'Sourdough' },
      { id: 'b', title: 'Eggs' }, // no-op: unchanged
      { id: 'b', title: 'Organic eggs' },
    ]

    let eachState = start
    let patchState = start
    for (const input of steps) {
      const [nextEach] = Machine.update(EachApp, eachState, { _tag: 'Renamed', input })
      const [nextPatch] = Machine.update(PatchApp, patchState, { _tag: 'Renamed', input })
      expect(nextEach).toEqual(nextPatch)
      if (nextPatch === patchState) {
        expect(nextEach).toBe(eachState)
      }
      eachState = nextEach
      patchState = nextPatch
    }
  })

  it('enforces child guards and lets disjoint-field child transitions commute', () => {
    const state: AppModel = {
      todos: [
        { id: 'a', title: 'Milk', completed: false },
        { id: 'b', title: 'Eggs', completed: true },
      ],
    }
    const refused = Machine.dispatch(EachApp, state, {
      _tag: 'ArchiveIfDone',
      input: { id: 'a', title: '[archived] Milk' },
    })
    expect(Result.isFailure(refused)).toBe(true)

    const accepted = Machine.dispatch(EachApp, state, {
      _tag: 'ArchiveIfDone',
      input: { id: 'b', title: '[archived] Eggs' },
    })
    expect(Result.isSuccess(accepted)).toBe(true)
    if (Result.isSuccess(accepted)) {
      expect(accepted.success.state.todos[1]?.title).toBe('[archived] Eggs')
    }

    // Renamed sets `title`, Toggled sets `completed`: disjoint fields commute!
    const verdict = Pairs.commutes(EachApp.transitions.Renamed, EachApp.transitions.Toggled)
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  it('refuses a key field that does not exist on the element schema', () => {
    const todos = Path.from(AppModel).todos
    // @ts-expect-error `missing` is not a field of a todo
    expect(() => Machine.each(todos, each => each.missing, TodoMachine)).toThrow(
      '[metakit] Machine.each: the element of "todos" has no key field "missing"; give the field each element is identified by.',
    )
  })

  it('refuses a key field that is transformed, naming the field', () => {
    const Row = Schema.Struct({ id: Schema.NumberFromString, title: Schema.String })
    const Rows = Schema.Struct({ rows: Schema.Array(Row) })
    const RowMachine = Machine.make({
      state: Row,
      transitions: {
        Renamed: Transition.make({
          state: Row,
          input: Schema.Struct({ title: Schema.String }),
          apply: ({ state, input }) => [Transition.set(state.title, input.title)],
        }),
      },
    })
    expect(() => Machine.each(Path.from(Rows).rows, each => each.id, RowMachine)).toThrow(
      /the key field "id" of "rows" must be a plain string/,
    )
  })

  it('accepts a union of literals as the key', () => {
    const Row = Schema.Struct({ id: Schema.Literals(['a', 'b']), title: Schema.String })
    const Rows = Schema.Struct({ rows: Schema.Array(Row) })
    const RowMachine = Machine.make({ state: Row, transitions: {} })
    expect(() => Machine.each(Path.from(Rows).rows, each => each.id, RowMachine)).not.toThrow()
  })

  it('refuses a selector that returns anything but one field of the element', () => {
    const todos = Path.from(AppModel).todos
    const message =
      '[metakit] Machine.each: a key selector returns one field of the element it is handed, as each => each.id'
    // @ts-expect-error a path of the model, not a field of the element
    expect(() => Machine.each(todos, () => todos, TodoMachine)).toThrow(message)
    // @ts-expect-error a field under a field is not one field of the element
    expect(() => Machine.each(todos, each => each.title.length, TodoMachine)).toThrow(message)
  })

  it('moves elements by key, clamps bounds, is idempotent, and commutes with nothing', () => {
    const start: AppModel = {
      todos: [
        { id: 'a', title: 'A', completed: false },
        { id: 'b', title: 'B', completed: false },
        { id: 'c', title: 'C', completed: false },
      ],
    }

    // Move 'c' to index 0 -> ['c', 'a', 'b']
    const [m1] = Machine.update(EachApp, start, {
      _tag: 'MovedTodo',
      input: { id: 'c', toIndex: 0 },
    })
    expect(m1.todos.map(t => t.id)).toEqual(['c', 'a', 'b'])

    // Moving 'c' to index 0 again is a no-op keeping identity!
    const [m1Again] = Machine.update(EachApp, m1, {
      _tag: 'MovedTodo',
      input: { id: 'c', toIndex: 0 },
    })
    expect(m1Again).toBe(m1)

    // Clamping out-of-range indices: toIndex 99 -> end; toIndex -5 -> start.
    const [m2] = Machine.update(EachApp, m1, {
      _tag: 'MovedTodo',
      input: { id: 'c', toIndex: 99 },
    })
    expect(m2.todos.map(t => t.id)).toEqual(['a', 'b', 'c'])
    const [m3] = Machine.update(EachApp, m2, {
      _tag: 'MovedTodo',
      input: { id: 'c', toIndex: -5 },
    })
    expect(m3.todos.map(t => t.id)).toEqual(['c', 'a', 'b'])

    // Missing key keeps identity.
    const [mMissing] = Machine.update(EachApp, m3, {
      _tag: 'MovedTodo',
      input: { id: 'z', toIndex: 1 },
    })
    expect(mMissing).toBe(m3)

    // Algebraic properties: idempotent, commutes with nothing.
    expect(Verdict.isTrue(Pairs.idempotent(EachApp.transitions.MovedTodo))).toBe(true)
    expect(
      Verdict.isUnknown(
        Pairs.commutes(EachApp.transitions.MovedTodo, EachApp.transitions.MovedTodo),
      ),
    ).toBe(true)
    expect(
      Verdict.isUnknown(Pairs.commutes(EachApp.transitions.MovedTodo, EachApp.transitions.Renamed)),
    ).toBe(true)

    // Duplicate keys stay strictly idempotent (Bout 3.8 H2).
    const dupes: AppModel = {
      todos: [
        { id: 'a', title: 'first', completed: false },
        { id: 'b', title: 'mid', completed: false },
        { id: 'a', title: 'second', completed: false },
      ],
    }
    const [d1] = Machine.update(EachApp, dupes, {
      _tag: 'MovedTodo',
      input: { id: 'a', toIndex: 2 },
    })
    expect(d1.todos.map(t => `${t.id}:${t.title}`)).toEqual(['b:mid', 'a:first', 'a:second'])
    const [d2] = Machine.update(EachApp, d1, {
      _tag: 'MovedTodo',
      input: { id: 'a', toIndex: 2 },
    })
    expect(d2).toBe(d1)
  })

  it('rewrites child emits, augments inputSchema with key, and avoids nested Rows capture (Bout 3.8 C1, H3, H4)', () => {
    const Tagged = Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      primaryTag: Schema.String,
      tags: Schema.Array(Schema.String),
    })
    const Box = Schema.Struct({ items: Schema.Array(Tagged) })
    const ChildMachine = Machine.make({
      state: Tagged,
      transitions: {
        Notify: Transition.make({
          state: Tagged,
          input: Schema.Struct({}),
          when: ({ state }) => Arr.any(state.tags, tag => Eq.is(tag, state.primaryTag)),
          apply: () => [],
          emits: ({ state }) => [Transition.emit('Notified', { title: state.title })],
        }),
      },
    })
    const Parent = Machine.compose({
      state: Box,
      transitions: {},
      children: { '': Machine.each(Path.from(Box).items, each => each.id, ChildMachine) },
    })

    // H3: inputSchema includes `id` and refuses wrong key types at runtime.
    const schema = Option.getOrThrow(Parent.transitions.Notify.inputSchema)
    expect(Schema.is(schema)({ id: '1' })).toBe(true)
    expect(Schema.is(schema)({ id: 123 })).toBe(false)

    // C1 + H4: nested Rows guard evaluates against the matched element AND emit reads element.title.
    const res = Machine.dispatch(
      Parent,
      { items: [{ id: '1', title: 'Buy milk', primaryTag: 'urgent', tags: ['urgent', 'home'] }] },
      { _tag: 'Notify', input: { id: '1' } },
    )
    expect(Result.isSuccess(res)).toBe(true)
    if (Result.isSuccess(res)) {
      expect(res.success.emitted).toEqual([{ _tag: 'Notified', title: 'Buy milk' }])
    }
  })
})
