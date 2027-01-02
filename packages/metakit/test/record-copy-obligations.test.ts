import { Rec, Transition, Verdict } from '@doeixd/metakit'
import { Abstract, covers } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { heldRead } from '../src/abstract/readers.js'
import { shapeOf } from '../src/prove/shape.js'
import { copyFits } from '../src/prove/transition.js'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

const slot = Symbol('slot')
const nonnegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const fields = (member: typeof Schema.Int) =>
  Schema.Struct({
    symbol: Schema.Struct({ id: Schema.Int, [slot]: member }),
    rest: Schema.StructWithRest(Schema.Struct({ id: Schema.Int }), [
      Schema.Record(Schema.String, member),
    ]),
    plain: Schema.Struct({ id: Schema.Int }),
  })
const Checked = fields(nonnegative)
const State = Schema.Struct({ src: fields(Schema.Int), dst: Checked, checked: fields(nonnegative) })
const Input = Schema.Struct({})
const row = (id: number, value: number) => ({
  symbol: { id, [slot]: value },
  rest: { id, extra: value },
  plain: { id: value },
})

it.each(['symbol', 'rest', 'nested', 'plain', 'equivalent', 'constructed'] as const)(
  'checks the whole destination when named fields fit (%s)',
  async kind => {
    const copy = Transition.make({
      state: State,
      input: Input,
      apply: ({ state: { src, dst, checked } }) => {
        switch (kind) {
          case 'symbol':
            return [Transition.set(dst.symbol, src.symbol)]
          case 'rest':
            return [Transition.set(dst.rest, src.rest)]
          case 'nested':
            return [Transition.set(dst, src)]
          case 'plain':
            return [Transition.set(dst.plain, src.plain)]
          case 'equivalent':
            return [Transition.set(dst, checked)]
          case 'constructed':
            return [Transition.set(dst.rest, Rec.make(Checked.fields.plain, { id: src.plain.id }))]
        }
      },
    })
    const safe = kind === 'plain' || kind === 'equivalent'
    for (const value of [-5, 3]) {
      const initial = { src: row(2, value), dst: row(1, 0), checked: row(3, 4) }
      expect(covers(State)(initial)).toBe(true)
      const result = Transition.step(copy, initial, {})
      if (!safe && value < 0) expect(refusedInvalid(result)).toBe(true)
      else {
        const { dst } = Result.getOrThrow(result).state
        if (kind === 'equivalent') expect(dst).toEqual(initial.checked)
        else if (kind === 'constructed') expect(dst.rest).toEqual({ id: value })
        else if (kind === 'nested') expect(dst).toEqual(initial.src)
        else expect(dst[kind]).toEqual(initial.src[kind])
      }
    }
    const proof = await Effect.runPromise(Prove.transition(State, copy))
    for (const verdict of [Abstract.checkTransition(State, copy), proof]) {
      expect(Verdict.isTrue(verdict)).toBe(safe)
      if (!Verdict.isFalse(verdict)) continue
      const witness = Option.getOrThrow(verdict.witness)
      const state = under(witness, 'state')
      const input = under(witness, 'input')
      if (!covers(State)(state) || !covers(Input)(input)) throw Error('uncovered witness')
      expect(refusedInvalid(Transition.step(copy, state, input))).toBe(true)
    }
  },
)

// A gap in the abstract checker stops Prove.transition before it builds the solver goals.
it.each(['symbol', 'rest', 'nested'] as const)(
  'keeps %s copy obligations in solver goals',
  kind => {
    const part = (schema: typeof Checked) => (kind === 'nested' ? schema : schema.fields[kind])
    const target = part(Checked)
    const goals = (source: Schema.Top) => {
      const shape = shapeOf([
        [['src'], source],
        [['dst'], target],
      ])
      return copyFits(
        shape,
        shape.paths.get('dst')!,
        heldRead(['src'], Option.some(source.ast)),
        shape,
      )
    }
    expect(() => goals(part(State.fields.src))).toThrow(/a struct copied from/)
    expect(goals(part(State.fields.checked))).toEqual([])
  },
)
