/**
 * The life of the Z3 this package loads: how many a process loads, how a check of one is
 * stopped, whether it answers right after that, and how it is ended. `solve.ts` asks it
 * problems and knows an instance only through what is exported here.
 */
import { Option } from 'effect'
import type { Solver as Z3Solver } from 'z3-solver'
import type { Z3 } from './lower.js'

/** A loaded Z3 with the one context every solve shares, how a check of it is stopped, and how it is ended. */
interface LoadedZ3 {
  readonly z3: Z3
  /** Ends the instance and its workers. The next proof loads another. */
  readonly discard: (why: string) => void
  /** Rejects when the instance is discarded, so what waits on a check of it stops waiting. */
  readonly discarded: Promise<never>
  readonly isDiscarded: () => boolean
}

let loadedZ3: { readonly loads: number; readonly current: Option.Option<Promise<LoadedZ3>> } = {
  loads: 0,
  current: Option.none(),
} // state: the memo of the instance in use and how many loaded; nothing a caller writes or names, so nothing collides; another copy of the package loads an instance of its own

// An instance reserves 2 GB when it loads, and none of it comes back when the instance is ended:
// Emscripten leaves a wait on the main thread that keeps the whole module alive. So one that is
// ended is replaced once, and a process holds 4 GB at most.
const LOADS_AT_MOST = 2

/** What a browser build of `z3-solver` gives: `killThreads` is in the Node one alone. */
type Z3Package = Pick<typeof import('z3-solver'), 'init'> &
  Partial<Pick<typeof import('z3-solver'), 'killThreads'>>

/** Loads an instance, which is alive for as long as `isCurrent`: `loadedZ3` alone says so. */
const freshZ3 = async (isCurrent: () => boolean): Promise<LoadedZ3> => {
  const { init, killThreads }: Z3Package = await import('z3-solver')
  const { Context, em } = await init()
  const z3 = new Context('metakit')
  let reject!: (cause: Error) => void
  const discarded = new Promise<never>((_, no) => {
    reject = no
  })
  // No check may be waiting when it ends.
  discarded.catch(() => undefined)
  return {
    z3,
    discard: why => {
      if (!isCurrent()) return
      loadedZ3 = { ...loadedZ3, current: Option.none() }
      reject(new Error(why))
      // Nothing waits for the workers to end: this instance is asked nothing more.
      if (killThreads === undefined) em.PThread.terminateAllThreads()
      else killThreads(em).catch(() => undefined)
    },
    discarded,
    isDiscarded: () => !isCurrent(),
  }
}

/**
 * Load the backend once, with the one context every solve shares. z3-solver cannot free a context
 * on demand (only a garbage collection that does not come in time does), and about 200 of them
 * exhausted Z3's memory, so a solve takes a fresh Solver and releases it. The gate in
 * `solve.ts` runs one solve at a time, so an instance is discarded only by the solve that holds it.
 */
export const loadZ3 = (): Promise<LoadedZ3> => {
  if (Option.isSome(loadedZ3.current)) return loadedZ3.current.value
  const loading: Promise<LoadedZ3> = freshZ3(
    () => Option.isSome(loadedZ3.current) && loadedZ3.current.value === loading,
  )
  loadedZ3 = { ...loadedZ3, current: Option.some(loading) }
  loading.then(
    () => {
      loadedZ3 = { ...loadedZ3, loads: loadedZ3.loads + 1 }
    },
    () => {
      loadedZ3 = { ...loadedZ3, current: Option.none() }
    },
  )
  return loading
}

/** Whether a Z3 loaded in this process, so that the package is there. */
export const hasLoaded = (): boolean => loadedZ3.loads > 0

/** Why no Z3 is loaded again, where the last one a process may load was ended. */
export const loadsUsedUp = (): Option.Option<string> =>
  Option.isNone(loadedZ3.current) && loadedZ3.loads >= LOADS_AT_MOST
    ? Option.some(
        `z3 had to be ended ${LOADS_AT_MOST} times in this process and is not loaded again, as each load takes 2 GB that is not given back; a new process can load it`,
      )
    : Option.none()

// How often a check that has not stopped is interrupted again. Interrupts sent as fast as
// possible have made Z3's worker corrupt its memory and crash by itself, which nothing here
// can catch; at this rate that was not seen.
const INTERRUPT_EVERY_MS = 25
// How long after its first interrupt a check may go on before its Z3 is taken to hang. In every
// probe a check stopped within a quarter of a second; the rest is for a cold or busy machine,
// where the one fresh Z3 a process may load would be spent for nothing.
const STOP_WITHIN_MS = 5_000

/** Whether `z3` answers a problem with a known answer right, in the shape a leftover interrupt spoils. */
const answersKnown = async (z3: Z3): Promise<boolean> => {
  const solver = new z3.Solver()
  const four = z3.Int.const('four')
  solver.add(four.gt(3), four.lt(5))
  const first = await solver.check()
  solver.add(four.neq(4))
  const second = await solver.check()
  solver.release()
  return first === 'sat' && second === 'unsat'
}

/**
 * Opens an interrupted Z3 to the next proof once it answers a known problem right. An interrupt
 * sent as a check ends stays in the context, and the next solver's second check answers `sat`
 * whatever it is asked; however many were left, one solver takes them all, so the second try is
 * right. A Z3 that is not, or that throws or does not answer in time, is discarded.
 */
const settle = async (loaded: LoadedZ3): Promise<void> => {
  const late = setTimeout(
    () => loaded.discard('z3 did not answer after it was interrupted'),
    STOP_WITHIN_MS,
  )
  const settled = async () => (await answersKnown(loaded.z3)) || (await answersKnown(loaded.z3))
  try {
    if (!(await Promise.race([settled(), loaded.discarded])))
      loaded.discard('z3 answered wrong after it was interrupted')
  } catch {
    loaded.discard('z3 threw after it was interrupted')
  } finally {
    clearTimeout(late)
  }
}

/**
 * A check of `solver`, stopped when `signal` aborts. An interrupt sent before the worker enters
 * the check is lost, so it is sent again until the check returns, and then `settle` takes what
 * is left of it. Not the solver's own interrupt (`Z3.solver_interrupt`), which leaves nothing
 * behind: it hung 5 of 40 checks on a cold worker, and this one none. A throw out of an
 * interrupt is Z3's lock failing while the check runs, after which its memory was seen
 * corrupted; that instance, like one that does not stop, is discarded and answers no other
 * proof. A check that stops as it should keeps its instance, however many proofs are cancelled.
 */
export const checkOf =
  (loaded: LoadedZ3, solver: Z3Solver<'metakit'>, signal: AbortSignal, now: () => number) =>
  async () => {
    signal.throwIfAborted()
    let retry: ReturnType<typeof setInterval> | undefined
    const stop = () => {
      const since = now()
      const interrupt = () => {
        if (now() - since >= STOP_WITHIN_MS) {
          loaded.discard('z3 did not stop when it was interrupted')
          return
        }
        // Called from an event and a timer, where nothing else could catch it.
        try {
          loaded.z3.interrupt()
        } catch {
          loaded.discard('z3 threw when it was interrupted')
        }
      }
      retry = setInterval(interrupt, INTERRUPT_EVERY_MS)
      interrupt()
    }
    signal.addEventListener('abort', stop, { once: true })
    const status = await Promise.race([solver.check(), loaded.discarded]).finally(() => {
      signal.removeEventListener('abort', stop)
      clearInterval(retry)
    })
    // No interrupt comes after this line: the call is synchronous, and nothing is left to make it.
    if (retry !== undefined) await settle(loaded)
    signal.throwIfAborted()
    return status
  }
