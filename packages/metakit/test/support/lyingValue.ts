/**
 * A caller's value that answers otherwise when it is asked again: a proxy
 * over plain data whose every read is counted. Import it before MetaKit, whose
 * built-ins are captured at load: a presence test (`hasOwn`, `Object.keys`)
 * reads a descriptor and nothing in it, so what it asks is not counted.
 */
import { Effect, Exit, Result } from 'effect'
import { inspect } from 'node:util'

let asking = 0
const quiet = <F extends (...args: Array<any>) => unknown>(ask: F): F =>
  // cast: the same function, run with `asking` raised
  function (this: unknown, ...args: Array<unknown>) {
    asking++
    try {
      return Reflect.apply(ask, this, args)
    } finally {
      asking--
    }
  } as F
for (const [owner, name] of [
  [Object, 'hasOwn'],
  [Object, 'keys'],
  [Object.prototype, 'hasOwnProperty'],
  [Object.prototype, 'propertyIsEnumerable'],
] as const) {
  const found = Object.getOwnPropertyDescriptor(owner, name)!
  Object.defineProperty(owner, name, { ...found, value: quiet(found.value) })
}

/**
 * How a value answers. `honest`: the same each time. `later`: a place read
 * again answers otherwise. `split`: a descriptor says otherwise than a get.
 */
export type Way = 'honest' | 'later' | 'split'

const otherwise = (value: unknown): unknown =>
  typeof value === 'number'
    ? value + 5
    : typeof value === 'string'
      ? `${value}z`
      : typeof value === 'boolean'
        ? !value
        : value === null || value === undefined
          ? 7
          : value

const isPlain = (value: unknown): value is object =>
  value !== null &&
  typeof value === 'object' &&
  [Object.prototype, Array.prototype].includes(Object.getPrototypeOf(value))

/** `value`, answering in `way`, with the times each place was read. A value of a class is given as it is. */
const lying = <T>(
  value: T,
  way: Way,
  both: ReadonlySet<string>,
): { readonly value: T; readonly reads: Map<string, number> } => {
  const reads = new Map<string, number>()
  const met = new WeakMap<object, object>()
  const over = <V>(target: V, at: string): V => {
    if (!isPlain(target)) return target
    const known = met.get(target)
    // cast: the proxy made over this target
    if (known !== undefined) return known as V
    const answer = (key: PropertyKey, held: unknown, own: boolean): unknown => {
      const place = `${at}.${String(key)}`
      if (asking > 0 || typeof key === 'symbol') return over(held, place)
      const counted = own ? `${place} (descriptor)` : place
      const times = (reads.get(counted) ?? 0) + 1
      reads.set(counted, times)
      const lies = (way === 'later' && times > 1) || (way === 'split' && own && both.has(place))
      return over(lies && key !== 'length' ? otherwise(held) : held, place)
    }
    const proxy = new Proxy(target, {
      get: (held, key) =>
        Object.hasOwn(held, key) && !(Array.isArray(held) && key === 'length')
          ? answer(key, Reflect.get(held, key), false)
          : Reflect.get(held, key),
      getOwnPropertyDescriptor: (held, key) => {
        const found = Reflect.getOwnPropertyDescriptor(held, key)
        return found?.configurable === true && 'value' in found
          ? { ...found, value: answer(key, found.value, true) }
          : found
      },
    })
    met.set(target, proxy)
    return proxy
  }
  return { value: over(value, ''), reads }
}

/** A call given a value that may lie: every use of `lie` in one call but the one tried is honest. */
export type Call = (lie: <T>(value: T) => T) => unknown

/** What a call says, and whether it is an answer rather than a refusal. */
const said = async (
  run: () => unknown,
): Promise<{ readonly text: string; readonly answered: boolean }> => {
  const show = (value: unknown): string => inspect(value, { depth: 9 }).slice(0, 6_000)
  try {
    const given = await run()
    // cast: an Effect that asks for a service dies here, which is no answer
    const value = Effect.isEffect(given)
      ? await Effect.runPromiseExit(given as Effect.Effect<unknown>)
      : given
    const failed =
      (Exit.isExit(value) && Exit.isFailure(value)) ||
      (Result.isResult(value) && Result.isFailure(value))
    return { text: show(value), answered: !failed }
  } catch (error) {
    return {
      text: `threw ${error instanceof Error ? error.message : show(error)}`,
      answered: false,
    }
  }
}

/** What a call did with the values it was given. */
export interface Tried {
  /** It read one and gave an answer. */
  readonly read: boolean
  /** It gave an answer and read none. */
  readonly unread: boolean
  /** A place whose second reading changed what the call says, with both. */
  readonly twice: string | undefined
}

export const tried = async (call: Call): Promise<Tried> => {
  let read = false
  let unread = false
  let twice: string | undefined
  let count = 1
  for (let liar = 0; liar < count; liar++) {
    const under = async (way: Way, both: ReadonlySet<string> = new Set()) => {
      let given = 0
      let reads = new Map<string, number>()
      const heard = await said(() =>
        call(value => {
          const own = lying(value, given === liar ? way : 'honest', both)
          if (given++ === liar) reads = own.reads
          return own.value
        }),
      )
      count = Math.max(count, given)
      return { ...heard, reads }
    }
    const honest = await under('honest')
    if (honest.answered) {
      if (honest.reads.size > 0) read = true
      else unread = true
    }
    const again = [...honest.reads].filter(([, times]) => times > 1)
    // A place a get and a descriptor were both asked for: a spread asks both, and uses the get alone.
    const both = new Set(
      [...honest.reads.keys()].filter(place => honest.reads.has(`${place} (descriptor)`)),
    )
    const [later, split] = [await under('later'), await under('split', both)]
    const changed =
      later.text !== honest.text ? later : split.text !== honest.text ? split : undefined
    if (changed !== undefined)
      twice ??= `${again.map(([place, times]) => `${place} x${times}`).join(', ')}: ${honest.text} / ${changed.text}`
  }
  return { read, unread, twice }
}
