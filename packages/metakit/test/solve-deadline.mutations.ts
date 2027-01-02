const tests = ['packages/metakit/test/solve-deadline.test.ts']
const file = '../src/prove/solve.ts'
const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'no wall-clock bound',
    'duration: Math.max(0, problem.timeoutMs - spentMs),',
    'duration: Infinity,',
  ),
  mutation(
    'Z3 is given the whole budget after the gate',
    'const startedAt = capped ? now() : session.startedAt',
    'const startedAt = now()',
  ),
  mutation(
    "Z3's own timeout ends at the bound",
    'leftMs - Math.min(Z3_MARGIN_MS, leftMs / 5)',
    'leftMs',
  ),
  mutation(
    'the gate comes back before the native call returns',
    'await running?.catch(() => undefined)',
    'void running?.catch(() => undefined)',
  ),
  mutation(
    'the gate never comes back after a native call',
    'await running?.catch(() => undefined)',
    'await new Promise(() => {})',
  ),
  mutation(
    'the late call is not interrupted',
    'Effect.ensuring(Effect.forkDetach(Fiber.interrupt(owned)))',
    'Effect.ensuring(Effect.void)',
  ),
  mutation(
    'the late answer is delivered',
    'Effect.succeed(\n            Option.getOrElse(found, () => (asked ? timedOut : neverAsked)(problem.timeoutMs)),\n          ),',
    'Fiber.join(owned),',
  ),
  mutation(
    'the counterexample read before the last ask is lost',
    'session.found(any)',
    'undefined',
  ),
]
