/**
 * What a caller's own function is handed can never change what the caller or a
 * step holds (`src/handedOver.ts`). A frozen copy holds plain data still, but a
 * `Date`, a `Set`, a typed array or a class instance changes through its own
 * methods whatever holds it. Every kind of such a value is handed, by every
 * way MetaKit runs a function a caller wrote, to a function that changes it:
 * the value held must read as it did, and so must the state the step gives.
 */
import { Arr, Eq, Expr, Node, Path, Sets, Transition } from '@doeixd/metakit'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { readdirSync, readFileSync } from 'node:fs'
import { Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const None = Schema.Struct({})
const Int = Schema.Int

/** A value a function can change in place: how to make one, change it, and read what it holds. */
interface Kind {
  readonly schema: Schema.Codec<unknown, unknown, unknown, unknown>
  readonly make: () => unknown
  readonly change: (held: unknown) => void
  readonly read: (held: unknown) => unknown
}

const call = (method: Function, held: unknown, ...args: ReadonlyArray<unknown>): unknown =>
  Reflect.apply(method, held, args)
const at = (held: unknown, key: PropertyKey): unknown => Reflect.get(Object(held), key)

const aDate = {
  make: () => new Date(1000),
  change: (held: unknown) => void call(Date.prototype.setTime, held, 5),
  read: (held: unknown) => call(Date.prototype.getTime, held),
}

class Counter extends Schema.Class<Counter>('CounterHandedOver')({ x: Int }) {
  #used = 0
  use(): void {
    this.#used++
  }
  used(): number {
    return this.#used
  }
}
class Meeting extends Schema.Class<Meeting>('MeetingHandedOver')({ at: Schema.Date }) {}

const Row = Schema.Struct({ id: Schema.String, at: Schema.Date })
const Rows = Arr.keyed(Row, row => row.id)

/** A kind whose value is held inside another: `of` finds it. */
const inside = (
  schema: Kind['schema'],
  make: () => unknown,
  of: (held: unknown) => unknown,
): Kind => ({
  schema,
  make,
  change: held => aDate.change(of(held)),
  read: held => aDate.read(of(held)),
})

const kinds: Readonly<Record<string, Kind>> = {
  'a Date': { schema: Schema.Date, ...aDate },
  'a Set': {
    schema: Sets.of(Int),
    make: () => new Set([1]),
    change: held => void call(Set.prototype.add, held, 2),
    read: held => [...(call(Set.prototype.values, held) as Iterable<unknown>)],
  },
  'a Map': {
    schema: Schema.ReadonlyMap(Schema.String, Int),
    make: () => new Map([['a', 1]]),
    change: held => void call(Map.prototype.set, held, 'a', 2),
    read: held => [...(call(Map.prototype.entries, held) as Iterable<unknown>)],
  },
  'a RegExp': {
    schema: Schema.RegExp,
    make: () => /a/g,
    change: held => void call(RegExp.prototype.exec, held, 'a'),
    read: held => at(held, 'lastIndex'),
  },
  'a typed array': {
    schema: Schema.Uint8Array,
    make: () => new Uint8Array([1, 2]),
    change: held => void Reflect.set(Object(held), 0, 9),
    read: held => at(held, 0),
  },
  'a URL': {
    schema: Schema.URL,
    make: () => new URL('https://a.example/'),
    change: held => void Reflect.set(Object(held), 'href', 'https://b.example/'),
    read: held => at(held, 'href'),
  },
  'search parameters': {
    schema: Schema.URLSearchParams,
    make: () => new URLSearchParams('q=1'),
    change: held => void call(URLSearchParams.prototype.delete, held, 'q'),
    read: held => call(URLSearchParams.prototype.toString, held),
  },
  'a Date in a record': inside(
    Schema.Struct({ at: Schema.Date }),
    () => ({ at: new Date(1000) }),
    held => at(held, 'at'),
  ),
  'a Date in a list': inside(
    Schema.Array(Schema.Date),
    () => [new Date(1000)],
    held => at(held, 0),
  ),
  'a Date in an Option': inside(
    Schema.Option(Schema.Date),
    () => Option.some(new Date(1000)),
    held => at(held, 'value'),
  ),
  'a Date a Map holds': inside(
    Schema.ReadonlyMap(Schema.String, Schema.Date),
    () => new Map([['a', new Date(1000)]]),
    held => call(Map.prototype.get, held, 'a'),
  ),
  'a Date in a row of a keyed list': inside(
    Rows,
    () => Keyed.make(Rows, [{ id: 'a', at: new Date(1000) }]),
    held => (Keyed.isKeyed(held) ? at(held.toArray()[0], 'at') : undefined),
  ),
  'a Date a Redacted hides': inside(
    Schema.Redacted(Schema.Struct({ at: Schema.Date })),
    () => Redacted.make({ at: new Date(1000) }),
    held => (Redacted.isRedacted(held) ? at(Redacted.value(held), 'at') : undefined),
  ),
  'a Date in a class instance': inside(
    Meeting,
    () => new Meeting({ at: new Date(1000) }),
    held => at(held, 'at'),
  ),
  'the private state of a class instance': {
    schema: Counter,
    make: () => new Counter({ x: 1 }),
    change: held => void call(Counter.prototype.use, held),
    read: held => call(Counter.prototype.used, held),
  },
}

interface Held {
  readonly v: unknown
  readonly n: number
}
type Env = { readonly state: Held }

/** What a way of running a function is given: the state's Schema, the state held, and the function, which changes `v`. */
interface Given {
  readonly schema: Kind['schema']
  readonly State: Schema.Codec<Held, unknown, unknown, unknown>
  readonly state: Held
  readonly touch: (held: unknown) => void
}

/** The state a way gives, where it gives one. */
type Way = (given: Given) => Option.Option<unknown>

const stateOf = <S>(stepped: Result.Result<{ readonly state: S }, unknown>) =>
  Option.map(Result.getSuccess(stepped), each => each.state)

const answering =
  (run: (given: Given) => unknown): Way =>
  given => {
    run(given)
    return Option.none()
  }

const touching = <A>({ State, touch }: Given, answer: A): Expr.Expr<Env, A> =>
  Expr.opaque<Env, A>(
    { name: 'touch', reads: [Path.from(Schema.Struct({ state: State })).state.v] },
    ({ state }) => {
      touch(state.v)
      return answer
    },
  )

/** A step whose guard, written value and emitted record each run the function. */
const guarded = (given: Given) =>
  Transition.make({
    state: given.State,
    input: None,
    when: () => touching(given, true),
    apply: ({ state }) => [Transition.set(state.n, 1)],
  })

const Outer = (State: Given['State']) => Schema.Struct({ inner: State })

/** An operation over the value, whose implementation runs the function. */
const operation = (given: Given) => {
  const touch = Operation.define({
    id: 'test.handed.touch',
    version: 1,
    args: [given.schema],
    returns: Schema.Boolean,
    nulls: 'strict',
  })
  const foreign = Operation.implementations(
    'handed',
    Operation.implement(touch, held => {
      given.touch(held)
      return true
    }),
  )
  const term = Expr.in({ state: given.State }, ({ state }) => touch(state.v))
  return { foreign, term }
}

const ways: Readonly<Record<string, Way>> = {
  'Expr.evaluate': answering(given => Expr.evaluate(touching(given, true), given)),
  'Expr.evalResult': answering(given => Expr.evalResult(touching(given, true), given)),
  'Expr.judge': answering(given => Expr.judge(touching(given, true), given)),
  'Expr.residualize': answering(given => Expr.residualize(touching(given, true), given)),
  'Interpreter.prepare': answering(given =>
    Effect.runSync(Interpreter.prepare(touching(given, true))).evaluateSync(given),
  ),
  'a node built by hand, its terms run by the evaluator it is handed': answering(given =>
    Expr.evaluate(
      Expr.fromNode<Env, boolean>(
        Node.Opaque({
          name: 'outer',
          gives: 'term',
          reads: Option.none(),
          run: (env, _, evaluate) => evaluate(touching(given, true).node, env),
        }),
      ),
      given,
    ),
  ),
  'a guard': given => stateOf(Transition.step(guarded(given), given.state, {})),
  'a written value': given =>
    stateOf(
      Transition.step(
        Transition.make({
          state: given.State,
          input: None,
          apply: ({ state }) => [Transition.set(state.n, touching(given, 1))],
        }),
        given.state,
        {},
      ),
    ),
  'an emitted record': given =>
    stateOf(
      Transition.step(
        Transition.make({
          state: given.State,
          input: None,
          apply: ({ state }) => [Transition.set(state.n, 1)],
          emits: () => [Transition.emit('Told', { n: touching(given, 1) })],
        }),
        given.state,
        {},
      ),
    ),
  'Transition.can': answering(given =>
    Transition.can(guarded(given), { state: given.state, input: {} }),
  ),
  'Transition.refusal': answering(given =>
    Transition.refusal(guarded(given), { state: given.state, input: {} }),
  ),
  'Machine.dispatch': given =>
    stateOf(
      Machine.dispatch(
        Machine.make({ state: given.State, transitions: { Go: guarded(given) } }),
        given.state,
        { _tag: 'Go', input: {} },
      ),
    ),
  'Machine.affordances': answering(given =>
    Machine.affordances(
      Machine.make({ state: given.State, transitions: { Go: guarded(given) } }),
      given.state,
    ),
  ),
  'a lifted step': given =>
    Option.map(
      stateOf(
        Transition.step(
          Transition.lift(Path.from(Outer(given.State)).inner, guarded(given)),
          { inner: given.state },
          {},
        ),
      ),
      outer => outer.inner,
    ),
  // A change the body leaves in the state it gives, at a path it did not declare, is refused by name.
  'the body of Transition.opaque': given =>
    stateOf(
      Transition.step(
        Transition.opaque({
          name: 'Body',
          state: given.State,
          input: None,
          reads: ({ state }) => [state.v],
          writes: ({ state }) => [state.n],
          run: state => {
            given.touch(state.v)
            return { ...state, n: 1 }
          },
        }),
        given.state,
        {},
      ),
    ),
  'an implementation, evaluated': answering(given => {
    const { foreign, term } = operation(given)
    Expr.evalResult(term, given, { foreign })
  }),
  'an implementation, in a step': given => {
    const { foreign, term } = operation(given)
    return stateOf(
      Transition.step(
        Transition.make({
          state: given.State,
          input: None,
          when: () => Eq.is(term, true),
          apply: ({ state }) => [Transition.set(state.n, 1)],
        }),
        given.state,
        {},
        undefined,
        { foreign },
      ),
    )
  },
}

/** Where the state a way is run over came from. */
const origins: Readonly<Record<string, (kind: Kind, State: Given['State']) => Held>> = {
  'the caller built': kind => ({ v: kind.make(), n: 0 }),
  'a step gave': (kind, State) => {
    const Touch = Transition.make({
      state: State,
      input: None,
      apply: ({ state }) => [Transition.set(state.n, 7)],
    })
    return Result.getOrThrow(Transition.step(Touch, { v: kind.make(), n: 0 }, {})).state
  },
}

/** Why a function may be stopped, by name, instead: a change the body of a step left where it declared none, and private state of an instance no Schema's class built. */
const declined = [
  'which its writes do not name',
  'a class instance whose own code cannot read it through a view of its fields',
]

/** What each way changed of what was held, over every origin; and how often the function ran. */
const changed = (kind: Kind) => {
  const State = Schema.Struct({ v: kind.schema, n: Int })
  const was = kind.read(kind.make())
  const found: Array<string> = []
  const ran = new Set<string>()
  for (const [way, run] of Object.entries(ways)) {
    for (const [origin, from] of Object.entries(origins)) {
      const state = from(kind, State)
      const touch = (held: unknown) => {
        kind.change(held)
        // The function's own copy changed: one that cannot be changed would prove nothing.
        if (JSON.stringify(kind.read(held)) !== JSON.stringify(was)) ran.add(way)
      }
      const given = { schema: kind.schema, State, state, touch }
      let after: Option.Option<unknown> = Option.none()
      try {
        after = run(given)
      } catch (error) {
        if (!declined.some(why => String(error).includes(why)))
          found.push(`${way}, of a state ${origin}: threw ${String(error).slice(0, 160)}`)
      }
      const same = (held: unknown) => JSON.stringify(kind.read(held)) === JSON.stringify(was)
      if (!same(state.v)) found.push(`${way}, of a state ${origin}: the state held changed`)
      if (Option.isSome(after) && !same(at(after.value, 'v')))
        found.push(`${way}, of a state ${origin}: the state it gives changed`)
    }
  }
  return { found, idle: Object.keys(ways).filter(way => !ran.has(way)) }
}

/** The ways a deciding reader runs a function: none where what it reads holds a record, which may be a part of one. */
const deciding = [
  'Expr.judge',
  'Expr.residualize',
  'Transition.can',
  'Transition.refusal',
  'Machine.affordances',
]
const holdsRecord = [
  'a Date in a record',
  'a Date in a row of a keyed list',
  'a Date a Redacted hides',
]

/** An operation's argument is read into the logical domain, a `Set` as its list and an `Option` as its value, which these Schemas refuse before the implementation runs. */
const implementations = ['an implementation, evaluated', 'an implementation, in a step']
const refusedArguments = ['a Set', 'a Date in an Option']

/** What is handed as it is held: an instance no step built, which nothing here says how to build again. */
const asHeld = ['an implementation, evaluated, of a state the caller built: the state held changed']
const instances = ['a Date in a class instance', 'the private state of a class instance']

const source = new URL('../src/', import.meta.url)

/** Each line of `src` outside a comment that `pattern` matches, as `file text`. */
const lines = (pattern: RegExp): ReadonlyArray<string> =>
  readdirSync(source, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts'))
    .sort()
    .flatMap(file =>
      readFileSync(new URL(file, source), 'utf8')
        .split('\n')
        .filter(line => pattern.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line))
        .map(line => `${file} ${line.trim()}`),
    )

describe('every place that runs a function a caller wrote is one the ways above cover', () => {
  const filesOf = (found: ReadonlyArray<string>) => [
    ...new Set(found.map(line => line.split(' ')[0])),
  ]

  it('a node is built by the constructor that hands copies, but where one is taken apart and put together', () => {
    const kernel = lines(/^import .*\bOpaque\b.*nodeTree|\bOpaque\(\{/)
    expect(filesOf(kernel.filter(line => !line.includes('Node.Opaque(')))).toEqual([
      'node.ts',
      // Moves the paths of a node it is given, whose function is wrapped already.
      'nodePaths.ts',
    ])
  })

  it('a function handed its environment as held is one of these calls, each over a function of MetaKit itself', () => {
    // By call and not by file, so a second one beside a listed one is read too.
    expect(lines(/\bhandedAsHeld\b/).filter(line => !/ import /.test(line))).toEqual([
      'handedOver.ts export const handedAsHeld = (run: Run): Run => {',
      // These run a child's terms, each an Opaque of its own.
      'machineEach.ts run: handedAsHeld((env, _foreign, evaluate) => {',
      // Takes a key off the input.
      'machineEachInput.ts run: handedAsHeld(env => stripKey((env as { readonly input: unknown }).input, key)),',
      'machineEachRewrite.ts run: handedAsHeld((env, foreign, evaluate) => {',
      'policyMake.ts run: handedAsHeld((env, foreign, evaluate) => {',
      'relationScope.ts run: handedAsHeld((env, foreign, evaluate) =>',
      'transitionLift.ts run: handedAsHeld((env, foreign, evaluate) => {',
      // Runs its body through handOver itself, once for all the places it writes.
      'transitionOpaque.ts run: handedAsHeld(step =>',
    ])
  })

  it('an implementation is run by one place, and made by one that hands it copies', () => {
    expect(lines(/\bapply\(resolved\.run\b/)).toEqual([
      'ops/foreignCall.ts let result: unknown = apply(resolved.run, resolved.identity, [values, implementations])',
    ])
    expect(lines(/\bhandArguments\(/)).toEqual([
      'operationImplementations.ts handArguments(values, handed => run(...(handed as RunArgs<ArgsOf<O>, NullsOf<O>>))),',
    ])
  })
})

describe('what a function answers of what it was handed', () => {
  const State = Schema.Struct({
    row: Schema.Struct({ at: Schema.Date, n: Int }),
    n: Int,
  })
  const held = () => {
    const Touch = Transition.make({
      state: State,
      input: None,
      apply: ({ state }) => [Transition.set(state.n, 7)],
    })
    return Result.getOrThrow(
      Transition.step(Touch, { row: { at: new Date(1000), n: 0 }, n: 0 }, {}),
    ).state
  }
  const body = (run: (state: typeof State.Type) => typeof State.Type) =>
    Transition.opaque({
      name: 'Body',
      state: State,
      input: None,
      reads: ({ state }) => [state.row],
      writes: ({ state }) => [state.row],
      run,
    })

  it('is the part held where it is left as it was, so a step that changes nothing gives its state back', () => {
    const state = held()
    for (const run of [
      (given: typeof State.Type) => given,
      (given: typeof State.Type) => ({ ...given }),
      // Changed, and put back.
      (given: typeof State.Type) => {
        const time = given.row.at.getTime()
        given.row.at.setTime(5)
        given.row.at.setTime(time)
        return given
      },
    ])
      expect(Result.getOrThrow(Transition.step(body(run), state, {})).state).toBe(state)
  })

  it('is the change itself where the body declares it, and the state before keeps its own', () => {
    const state = held()
    const next = Result.getOrThrow(
      Transition.step(
        body(given => {
          given.row.at.setTime(5)
          return given
        }),
        state,
        {},
      ),
    ).state
    expect([next.row.at.getTime(), state.row.at.getTime()]).toEqual([5, 1000])
  })

  it('keeps each part it built a new record around', () => {
    const state = held()
    const seen: Array<unknown> = []
    const next = Result.getOrThrow(
      Transition.step(
        body(given => ({ ...given, row: { ...given.row, n: 1 } })),
        state,
        {},
      ),
    ).state
    seen.push(next.row.at === state.row.at, next.row.n)
    expect(seen).toEqual([true, 1])
  })

  it('is the part held at each place one record the body built stands', () => {
    const Two = Schema.Struct({ rows: Schema.Array(Schema.Struct({ at: Schema.Date, n: Int })) })
    const Set7 = Transition.opaque({
      name: 'Twice',
      state: Two,
      input: None,
      reads: ({ state }) => [state.rows],
      writes: ({ state }) => [state.rows],
      run: ({ rows }) => {
        const row = { at: rows[0]!.at, n: 7 }
        return { rows: [row, row] }
      },
    })
    const start = { rows: [{ at: new Date(1000), n: 0 }] }
    const first = Result.getOrThrow(Transition.step(Set7, start, {})).state
    const next = Result.getOrThrow(Transition.step(Set7, first, {})).state
    expect(next.rows.map(row => row.at === first.rows[0]!.at)).toEqual([true, true])
  })

  it('no term of an expression sees what the one before it changed', () => {
    const at = Path.from(Schema.Struct({ state: State })).state.row
    const time = (change: number) =>
      Expr.opaque<{ readonly state: typeof State.Type }, number>(
        { name: 'time', reads: [at] },
        ({ state }) => {
          const was = state.row.at.getTime()
          state.row.at.setTime(change)
          return was
        },
      )
    const both = Eq.is(time(5), time(6))
    for (const state of [held(), { row: { at: new Date(1000), n: 0 }, n: 0 }])
      expect(Expr.evaluate(both, { state })).toBe(true)
  })

  it('a state of plain data is handed as it is held', () => {
    const Plain = Schema.Struct({ rows: Schema.Array(Schema.Struct({ n: Int })), n: Int })
    let given: unknown
    const Step = Transition.make({
      state: Plain,
      input: None,
      when: () =>
        Expr.opaque<{ readonly state: typeof Plain.Type }, boolean>({ name: 'see' }, env => {
          given = env.state
          return true
        }),
      apply: ({ state }) => [Transition.set(state.n, 0)],
    })
    const first = Result.getOrThrow(Transition.step(Step, { rows: [{ n: 1 }], n: 1 }, {})).state
    Transition.step(Step, first, {})
    expect(given).toBe(first)
  })
})

describe('a function changes nothing that is held', () => {
  it.each(Object.entries(kinds))('%s', (name, kind) => {
    const { found, idle } = changed(kind)
    expect(found).toEqual(instances.includes(name) ? asHeld : [])
    expect(idle).toEqual([
      ...(holdsRecord.includes(name) ? deciding : []),
      ...(refusedArguments.includes(name) ? implementations : []),
    ])
  })
})
