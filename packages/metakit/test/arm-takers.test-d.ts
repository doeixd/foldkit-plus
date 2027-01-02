/**
 * An arm is `machine.transitions.X`, which carries its name. The transition a machine was made
 * from is not one: each function that takes an arm refuses it at run time, so each refuses it here
 * on its line. The takers are the callers of `memberName` over a machine's transitions, and those
 * that look the arm up themselves (`History.author`, `History.witness`, `Temporal.explore`).
 */
import { Schema } from 'effect'
import { Num, Transition } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Prove from '@doeixd/metakit/prove'
import * as Temporal from '@doeixd/metakit/temporal'
import { reachable } from '../src/graph/reachable.js'

const Counter = Schema.Struct({ count: Schema.Int })
const By = Schema.Struct({ by: Schema.Int })
const Given = Transition.make({
  state: Counter,
  input: By,
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})
const M = Machine.make({ state: Counter, transitions: { Add: Given } })
const { Add } = M.transitions
const start = { count: 0 }

Machine.intent(Add)
// @ts-expect-error the transition given
Machine.intent(Given)

History.author(M, start).send(Add, { by: 1 }, History.Expect.admitted())
// @ts-expect-error the transition given
History.author(M, start).send(Given, { by: 1 }, History.Expect.admitted())
History.author(M, start, { mode: 'client' }).send(Add, { by: 1 }, History.Expect.admitted())
// @ts-expect-error the transition given
History.author(M, start, { mode: 'client' }).send(Given, { by: 1 }, History.Expect.admitted())

declare const input: Parameters<typeof History.witness<typeof M>>[2]
declare const claim: Parameters<typeof History.witness<typeof M>>[3]
History.witness(M, Add, input, claim)
// @ts-expect-error the transition given
History.witness(M, Given, input, claim)

Temporal.explore(M, { arms: [Add] })
// @ts-expect-error the transition given
Temporal.explore(M, { arms: [Given] })
Temporal.reach(M, ({ count }) => Num.gt(count, 1), { arms: [Add] })
// @ts-expect-error the transition given
Temporal.reach(M, ({ count }) => Num.gt(count, 1), { arms: [Given] })
Temporal.generate(M, { arms: [Add] })
// @ts-expect-error the transition given
Temporal.generate(M, { arms: [Given] })

Temporal.explore(M, { assumptions: { arms: [Temporal.narrow(Add, { input: By })] } })
// @ts-expect-error the transition given
Temporal.narrow(Given, { input: By })
const Other = Machine.make({ state: Counter, transitions: { Move: Given } })
const moved = Temporal.narrow(Other.transitions.Move, { input: By })
// @ts-expect-error a narrowing of another machine's arm
Temporal.explore(M, { assumptions: { arms: [moved] } })

Prove.machine(M, { pin: [Add], allowUnknown: [[Add, 'why']] })
// @ts-expect-error the transition given
Prove.machine(M, { pin: [Given] })
// @ts-expect-error the transition given
Prove.machine(M, { allowUnknown: [[Given, 'why']] })

Pairs.walkPair(M, [Add, Add])
// @ts-expect-error the transition given
Pairs.walkPair(M, [Add, Given])

Conformance.mutantsOfMachine(M, { arms: [Add] })
// @ts-expect-error the transition given
Conformance.mutantsOfMachine(M, { arms: [Given] })
Conformance.checkMachineMutants(M, {
  arms: [Add],
  histories: [],
  budget: { steps: 1, evaluations: 1 },
})
Conformance.checkMachineMutants(M, {
  // @ts-expect-error the transition given
  arms: [Given],
  histories: [],
  budget: { steps: 1, evaluations: 1 },
})

Migration.keep(Add, Other.transitions.Move)
// @ts-expect-error the transition given
Migration.keep(Given, Add)
// @ts-expect-error the transition given
Migration.keep(Add, Given)
Migration.upcast(Add, Other.transitions.Move, { input: ({ input }) => input })
// @ts-expect-error the transition given
Migration.upcast(Given, Add, { input: () => ({ by: 1 }) })
// @ts-expect-error the transition given
Migration.upcast(Add, Given, { input: () => ({ by: 1 }) })
Migration.retire(Add, 'gone')
// @ts-expect-error the transition given
Migration.retire(Given, 'gone')

reachable(M, start, { messages: [Add] })
// @ts-expect-error the transition given
reachable(M, start, { messages: [Given] })
const emit = Transition.emit('Asked', {})
reachable(M, start, { replies: [{ emit, answers: [Add] }] })
// @ts-expect-error the transition given
reachable(M, start, { replies: [{ emit, answers: [Given] }] })
