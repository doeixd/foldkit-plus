const tests = ['packages/metakit/test/solve-interrupt.test.ts']
const solve = '../src/prove/solve.ts'
const mutation = (
  name: string,
  find: string,
  replace: string,
  file = '../src/prove/z3Instance.ts',
) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'an interrupt that found no check running is left for the next solver',
    'if (retry !== undefined) await settle(loaded)',
    '',
  ),
  mutation(
    'one wrong answer to the known problem ends a Z3',
    ' || (await answersKnown(loaded.z3))',
    '',
  ),
  mutation(
    'a Z3 that goes on answering the known problem wrong is kept',
    "loaded.discard('z3 answered wrong after it was interrupted')",
    'return',
  ),
  mutation(
    'a Z3 that throws at the known problem is kept',
    "loaded.discard('z3 threw after it was interrupted')",
    'return',
  ),
  mutation(
    'a Z3 that does not answer the known problem is waited for',
    "() => loaded.discard('z3 did not answer after it was interrupted')",
    '() => {}',
  ),
  mutation(
    'a throw out of an interrupt is not caught',
    `        } catch {
          loaded.discard('z3 threw when it was interrupted')
        }`,
    `        } finally {
        }`,
  ),
  mutation(
    'a Z3 whose interrupt threw goes on answering',
    "loaded.discard('z3 threw when it was interrupted')",
    'clearInterval(retry)',
  ),
  mutation(
    'a check that never returns keeps its Z3',
    "loaded.discard('z3 did not stop when it was interrupted')",
    'clearInterval(retry)',
  ),
  mutation(
    'a check that does not stop is ended at once',
    'const STOP_WITHIN_MS = 5_000',
    'const STOP_WITHIN_MS = 50',
  ),
  mutation(
    'a discarded Z3 is asked again',
    `      loadedZ3 = { ...loadedZ3, current: Option.none() }
      reject(new Error(why))`,
    '      reject(new Error(why))',
  ),
  mutation(
    'what waits on a check of a discarded Z3 goes on waiting',
    'Promise.race([solver.check(), loaded.discarded])',
    'solver.check()',
  ),
  mutation(
    'the workers of a discarded Z3 are left running',
    'else killThreads(em).catch(() => undefined)',
    '',
  ),
  mutation(
    'a fresh Z3 that does not load is the peer missing',
    '!hasLoaded() && !(cause instanceof RangeError)',
    '!(cause instanceof RangeError)',
    solve,
  ),
  mutation(
    'a first Z3 there is no memory for is the peer missing',
    ' && !(cause instanceof RangeError)',
    '',
    solve,
  ),
  mutation(
    'an ended Z3 is still held',
    `      loadedZ3 = { ...loadedZ3, current: Option.none() }
      reject(new Error(why))`,
    `      loadedZ3 = { ...loadedZ3, current: Option.none(), ...{ em } }
      reject(new Error(why))`,
  ),
  mutation(
    'a third Z3 is loaded in one process',
    'const LOADS_AT_MOST = 2',
    'const LOADS_AT_MOST = 3',
  ),
  mutation(
    'every stopped proof ends its Z3',
    `          loaded.z3.interrupt()
        } catch {`,
    `          loaded.discard('stopped')
        } catch {`,
  ),
  mutation(
    'a proof whose turn never came says its claim had no answer',
    '(asked ? timedOut : neverAsked)(problem.timeoutMs)',
    'timedOut(problem.timeoutMs)',
    solve,
  ),
]
