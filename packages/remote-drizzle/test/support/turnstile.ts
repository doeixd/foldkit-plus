/**
 * Two requests at one D1, their round trips interleaved as a seed says: the
 * way to a race that comes back when it is run again.
 */
/** A value of whatever a D1 binding gives. */
type Any = ReturnType<typeof Reflect.get>

/** Lets one statement through at a time, whose being drawn. */
export const turnstile = (next: () => number) => {
  const waiting: Array<{ readonly lane: number; readonly go: () => Promise<void> }> = []
  const order: Array<number> = []
  const through =
    (lane: number) =>
    <A>(run: () => Promise<A>): Promise<A> =>
      new Promise((resolve, reject) => {
        waiting.push({ lane, go: () => run().then(resolve, reject) })
      })
  /** Runs both, a statement of one or the other each turn once both have one waiting or are done. */
  const both = async <A>(lanes: ReadonlyArray<() => Promise<A>>): Promise<ReadonlyArray<A>> => {
    const running = new Set(lanes.keys())
    const answers = lanes.map((start, lane) => start().finally(() => running.delete(lane)))
    while (running.size > 0) {
      if ([...running].some(lane => !waiting.some(each => each.lane === lane))) {
        await new Promise(resolve => setImmediate(resolve))
        continue
      }
      const [turn] = waiting.splice(Math.floor(next() * waiting.length), 1)
      order.push(turn!.lane)
      await turn!.go()
    }
    return Promise.all(answers)
  }
  return { through, both, order }
}

/** `db`, each round trip of which goes through `gate`. */
export const gated = (db: Any, gate: <A>(run: () => Promise<A>) => Promise<A>): Any => {
  const inner = new WeakMap<object, Any>()
  const statement = (of: Any): Any => {
    const wrapped = {
      bind: (...values: ReadonlyArray<unknown>) => statement(of.bind(...values)),
      ...Object.fromEntries(
        ['all', 'run', 'raw', 'first'].map(name => [
          name,
          (...args: ReadonlyArray<unknown>) => gate(() => of[name](...args)),
        ]),
      ),
    }
    inner.set(wrapped, of)
    return wrapped
  }
  return {
    prepare: (text: string) => statement(db.prepare(text)),
    batch: (each: ReadonlyArray<object>) => gate(() => db.batch(each.map(one => inner.get(one)))),
  }
}
