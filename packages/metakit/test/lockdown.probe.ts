// What `lockdown.test.ts` bundles and runs with `node`, after SES's `lockdown()` or without it:
// a representative suite of steps and checks, then review 12's attacks on the platform (row 246),
// each answer as JSON on stdout. Not a test file itself.
import { Option, Result, Schema } from 'effect'
import { Arr, Expr, Str, Transition } from '../src/index.js'
import { checkOf } from '../src/checkOf.js'
import { Text } from '../src/domain.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import { written } from '../src/loweredWritten.js'
import * as Machine from '../src/machine.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

const answers: Record<string, unknown> = {}

const outcome = (result: Result.Result<unknown, unknown>) =>
  Result.isSuccess(result) ? 'admitted' : 'refused'

/** `run`'s answer, or `threw` with the error's name where it threw. */
const tried = (run: () => unknown): unknown => {
  try {
    return run()
  } catch (error) {
    return `threw ${error instanceof Error ? error.name : typeof error}`
  }
}

// The suite: each kind of state a step checks, a value that passes and one that fails.
class Item extends Schema.Class<Item>('Item')({ qty: Schema.Int }) {}
const Rows = Arr.keyed(
  Schema.Struct({ a: Schema.Int, b: Schema.Int, n: Schema.Int }),
  Key.by(row => [row.a, row.b]),
)
const State = Schema.Struct({
  name: Text.schema.check(Schema.isTrimmed()),
  rows: Rows,
  item: Item,
  maybe: Schema.Option(Schema.Int),
  n: Schema.Int,
}).pipe(Expr.refine(s => Str.startsWith(s.name, 'a')))
const Rename = Transition.make({
  state: State,
  input: Schema.Struct({ name: Schema.String }),
  apply: ({ state, input }) => [Transition.set(state.name, input.name)],
})
const Count = Transition.make({
  state: State,
  input: Schema.Struct({ n: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.n, input.n)],
})
const start = {
  name: 'ab',
  rows: Keyed.make(Rows, [
    { a: 1, b: 1, n: 0 },
    { a: 1, b: 2, n: 0 },
  ]),
  item: new Item({ qty: 1 }),
  maybe: Option.some(1),
  n: 0,
}
const machine = Machine.make({ state: State, transitions: { Rename, Count } })
const check = Option.getOrThrow(portableCheck(checkOf(Schema.Struct({ n: Schema.Int }))))

answers['suite'] = {
  step: outcome(Transition.step(Rename, start, { name: 'abc' })),
  'step, untrimmed': outcome(Transition.step(Rename, start, { name: ' abc ' })),
  'step, outside the rule': outcome(Transition.step(Rename, start, { name: 'zz' })),
  'step, a NUL': outcome(Transition.step(Rename, start, { name: 'a\u0000' })),
  'step from a state a step made': (() => {
    const made = Transition.step(Count, start, { n: 1 })
    return Result.isSuccess(made)
      ? outcome(Transition.step(Count, made.success.state, { n: 2 }))
      : 'refused'
  })(),
  'a key two rows hold': tried(() => {
    Keyed.make(Rows, [
      { a: 1, b: 1, n: 0 },
      { a: 1, b: 1, n: 1 },
    ])
    return 'made'
  }),
  oracle: outcome(checkerOf(State)(start)),
  'oracle, a broken class field': outcome(
    checkerOf(State)({
      ...start,
      item: Object.assign(Object.create(Item.prototype), { qty: 1.5 }),
    }),
  ),
  stepCheckOf: outcome(stepCheckOf(State)(undefined, start)),
  'machine dispatch': tried(() =>
    outcome(Machine.dispatch(machine, start, { _tag: 'Count', input: { n: 3 } })),
  ),
  lowered: written([[check, []]], undefined, { n: 1 }, [['n']]).ok,
  'lowered, a broken field': written([[check, []]], undefined, { n: 1.5 }, [['n']]).ok,
}

// Review 12's attacks: each first replaces an intrinsic, then runs the step it would fool.
const Trimmed = Schema.Struct({ v: Schema.String.check(Schema.isTrimmed()), n: Schema.Int })
const SetV = Transition.make({
  state: Trimmed,
  input: Schema.Struct({ v: Schema.String }),
  apply: ({ state, input }) => [Transition.set(state.v, input.v)],
})
const Integral = Schema.Struct({ i: Schema.Int, n: Schema.Int })
const SetI = Transition.make({
  state: Integral,
  input: Schema.Struct({ i: Schema.Number }),
  apply: ({ state, input }) => [Transition.set(state.i, input.i)],
})
const realTrim = String.prototype.trim

/** Replaces `String.prototype.trim` with one that trims nothing: `swapped` or what the assignment threw. */
const swapTrim = (): string =>
  String(
    tried(() => {
      String.prototype.trim = function (this: string) {
        return this
      }
      return 'swapped'
    }),
  )

const restoreTrim = () => tried(() => void (String.prototype.trim = realTrim))

answers['H-1, before the step'] = (() => {
  const swap = swapTrim()
  const step = outcome(Transition.step(SetV, { v: 'x', n: 0 }, { v: ' x ' }))
  restoreTrim()
  return { swap, step }
})()

answers['H-1, by a trap in the input'] = (() => {
  let swap = 'not run'
  const input = new Proxy(
    { v: ' x ' },
    {
      getOwnPropertyDescriptor: (target, key) => {
        swap = swapTrim()
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  const step = outcome(Transition.step(SetV, { v: 'x', n: 0 }, input))
  restoreTrim()
  return { swap, step }
})()

answers['H-1, the other built-ins Effect calls'] = [
  [Number.prototype, 'toExponential'],
  [String.prototype, 'charCodeAt'],
  [Object.prototype, 'propertyIsEnumerable'],
  [Array.prototype, 'map'],
].map(([owner, key]) =>
  tried(() => {
    const real: unknown = Reflect.get(owner as object, key as string)
    // A strict-mode assignment to a frozen intrinsic throws; put back where it did not.
    ;(owner as Record<string, unknown>)[key as string] = () => 0
    ;(owner as Record<string, unknown>)[key as string] = real
    return 'swapped'
  }),
)

answers['H-2'] = (() => {
  const define = tried(() => {
    Object.defineProperty(Object.prototype, 'disableChecks', {
      value: true,
      configurable: true,
      writable: true,
    })
    return 'defined'
  })
  const step = outcome(Transition.step(SetI, { i: 1, n: 0 }, { i: 1.5 }))
  Reflect.deleteProperty(Object.prototype, 'disableChecks')
  return { define, step }
})()

// Review 13's attacks on a Schema (row 247): a trap in the state replaces a filter's `run` or a
// node's check, which no lockdown freezes; MetaKit froze the Schema when the transition took it.
answers['F1, a filter of a Schema the program made'] = tried(() => {
  const Q = Schema.Number.check(Schema.isInt())
  const S = Schema.Struct({ q: Q, n: Schema.Int, junk: Schema.Unknown })
  const SetQ = Transition.make({
    state: S,
    input: Schema.Struct({ q: Schema.Number }),
    apply: ({ state, input }) => [Transition.set(state.q, input.q)],
  })
  const filter = Q.ast.checks?.[0]
  let mutated: unknown = 'not run'
  const junk = new Proxy(
    {},
    {
      ownKeys: target => {
        mutated = tried(() => {
          Reflect.set(Object(filter), 'run', () => undefined)
          // A strict-mode assignment to a frozen object throws; `Reflect.set` answers false.
          if (Object.isFrozen(filter)) throw new TypeError('frozen')
          return 'mutated'
        })
        return Reflect.ownKeys(target)
      },
    },
  )
  const step = outcome(Transition.step(SetQ, { q: 1, n: 0, junk }, { q: 1.5 }))
  return { mutated, step }
})

answers['F2, a check of Schema.Int'] = tried(() => {
  const S = Schema.Struct({ q: Schema.Int, n: Schema.Int, junk: Schema.Unknown })
  const SetQ = Transition.make({
    state: S,
    input: Schema.Struct({ q: Schema.Number }),
    apply: ({ state, input }) => [Transition.set(state.q, input.q)],
  })
  const checks = Schema.Int.ast.checks
  let mutated: unknown = 'not run'
  const junk = new Proxy(
    {},
    {
      ownKeys: target => {
        mutated = tried(() => {
          if (!Reflect.set(Object(checks), 0, Schema.isFinite())) throw new TypeError('frozen')
          return 'mutated'
        })
        return Reflect.ownKeys(target)
      },
    },
  )
  const step = outcome(Transition.step(SetQ, { q: 1, n: 0, junk }, { q: 1.5 }))
  return { mutated, step }
})

console.log(JSON.stringify(answers))
