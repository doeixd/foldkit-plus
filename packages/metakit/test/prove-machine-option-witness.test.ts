import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Opt from '../src/ops/opt.js'
import * as Prove from '../src/prove.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'
import { refusedInvalid } from './support/refusedInvalid.js'
import { shapes } from './support/shapes.js'
import { under } from './support/witness.js'

const Input = Schema.Struct({ by: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 })) })

it.each(shapes.optionField.schemas)(
  'Prove.machine replays both guards with the Option its state holds (shape %#)',
  async o => {
    const State = Schema.Struct({ o, n: Schema.Int.check(Schema.isLessThan(10)) })
    const increment = (present: boolean) =>
      Transition.make({
        state: State,
        input: Input,
        when: ({ state }) => (present ? Opt.isSome(state.o) : Opt.isNone(state.o)),
        apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
      })
    const transitions = { Present: increment(true), Absent: increment(false) }
    const machine = Machine.make({ state: State, transitions })
    const report = await Effect.runPromise(Prove.machine(machine, { timeoutMs: 20_000 }))
    expect(report.entries.map(entry => entry.tag).sort()).toEqual(Object.keys(transitions).sort())
    for (const { tag, verdict, witness, status } of report.entries) {
      expect(status).toBe('refuted')
      if (!Verdict.isFalse(verdict)) throw new Error(report.format())
      const flat = Option.getOrThrow(verdict.witness)
      const before = under(flat, 'state')
      const input = under(flat, 'input')
      if (!Schema.is(State)(before) || !Schema.is(Input)(input)) throw new Error(report.format())
      expect(before.o).toSatisfy(tag === 'Present' ? Option.isSome : Option.isNone)
      const replay = Option.getOrThrow(witness)
      expect(replay.before).toEqual(before)
      expect(replay.input).toEqual(input)
      expect(replay.after).toEqual({ o: before.o, n: before.n + input.by })
      expect(Schema.is(State)(replay.after)).toBe(false)
      expect(refusedInvalid(Machine.dispatch(machine, before, { _tag: tag, input }))).toBe(true)
    }
  },
  30_000,
)
