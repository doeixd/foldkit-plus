import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Rec, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'

const AccountRow = Schema.Struct({
  id: Text.wellFormed,
  balance: Schema.Int,
})
const Accounts = Arr.keyed(AccountRow, each => each.id)
const LedgerState = Schema.Struct({ accounts: Accounts })
const OpenInput = Schema.Struct({ id: Text.wellFormed, amount: Schema.Int })

const makeOpenAccount = () =>
  Transition.make({
    state: LedgerState,
    input: OpenInput,
    apply: ({ state, input }) => [
      Transition.insert(
        state.accounts,
        Rec.make(AccountRow, { id: input.id, balance: input.amount }),
      ),
    ],
  })

const unwrapStep = <S, E>(result: Result.Result<{ readonly state: S }, E>): S => {
  if (Result.isFailure(result)) {
    throw new Error(`expected step success, got ${JSON.stringify(result.failure)}`)
  }
  return result.success.state
}

const unwrapCompiled = <S>(outcome: Compile.Outcome<S, unknown>): S => {
  if (!outcome.ok) {
    throw new Error(`expected compiled step success, got ${JSON.stringify(outcome)}`)
  }
  return outcome.state
}

describe('Transition.insert with Rec.make', () => {
  it('steps cleanly and keeps the list unchanged on duplicate key', () => {
    const OpenAccount = makeOpenAccount()
    const initial = { accounts: Keyed.make(Accounts, []) }

    const first = unwrapStep(Transition.step(OpenAccount, initial, { id: 'a1', amount: 100 }))
    expect(Keyed.toArray(first.accounts)).toEqual([{ id: 'a1', balance: 100 }])

    // Duplicate key: Transition.insert leaves the list unchanged (preserving identity).
    const duplicate = unwrapStep(Transition.step(OpenAccount, first, { id: 'a1', amount: 999 }))
    expect(duplicate.accounts).toBe(first.accounts)
    expect(Keyed.toArray(duplicate.accounts)).toEqual([{ id: 'a1', balance: 100 }])

    const second = unwrapStep(Transition.step(OpenAccount, first, { id: 'a2', amount: 250 }))
    expect(Keyed.toArray(second.accounts)).toEqual([
      { id: 'a1', balance: 100 },
      { id: 'a2', balance: 250 },
    ])
  })

  it('agrees with Compile.transition on fresh insert and duplicate key', () => {
    const compiled = Compile.transition(makeOpenAccount())
    const initial = { accounts: Keyed.make(Accounts, []) }

    const first = unwrapCompiled(compiled(initial, { id: 'a1', amount: 100 }))
    expect(Array.from(first.accounts)).toEqual([{ id: 'a1', balance: 100 }])

    const duplicate = unwrapCompiled(compiled(first, { id: 'a1', amount: 999 }))
    expect(Array.from(duplicate.accounts)).toEqual([{ id: 'a1', balance: 100 }])

    const second = unwrapCompiled(compiled(first, { id: 'a2', amount: 50 }))
    expect(Array.from(second.accounts)).toEqual([
      { id: 'a1', balance: 100 },
      { id: 'a2', balance: 50 },
    ])
  })

  it('works with Graph.footprints, Abstract.checkTransition, and Prove.transition', async () => {
    const OpenAccount = makeOpenAccount()
    const LedgerMachine = Machine.make({
      state: LedgerState,
      transitions: { OpenAccount },
    })
    const footprints = Graph.footprints(LedgerMachine)
    const openFp = footprints.OpenAccount
    expect(Graph.writePaths(Graph.ofState(openFp).writes)).toContainEqual(['accounts'])
    expect(openFp.reads.must).toContainEqual(['input', 'id'])

    const abstractVerdict = Abstract.checkTransition(LedgerState, OpenAccount)
    expect(abstractVerdict._tag).not.toBe('False')

    const proveVerdict = await Effect.runPromise(
      Prove.transition(LedgerState, OpenAccount, { timeoutMs: 20_000 }),
    )
    expect(proveVerdict._tag).not.toBe('False')
  }, 30_000)

  it('supports composite-key (Key.by) lists with Rec.make in step and Compile', () => {
    const LineRow = Schema.Struct({
      tenant: Text.wellFormed,
      product: Schema.Int,
      qty: Schema.Int,
    })
    const Lines = Arr.keyed(
      LineRow,
      Key.by(each => [each.tenant, each.product]),
    )
    const LineState = Schema.Struct({ lines: Lines })
    const AddLine = Transition.make({
      state: LineState,
      input: LineRow,
      apply: ({ state, input }) => [
        Transition.insert(
          state.lines,
          Rec.make(LineRow, { tenant: input.tenant, product: input.product, qty: input.qty }),
        ),
      ],
    })

    const compiled = Compile.transition(AddLine)
    const empty = { lines: Keyed.make(Lines, []) }

    const s1 = unwrapStep(Transition.step(AddLine, empty, { tenant: 't1', product: 1, qty: 3 }))
    const c1 = unwrapCompiled(compiled(empty, { tenant: 't1', product: 1, qty: 3 }))
    expect(Keyed.toArray(s1.lines)).toEqual([{ tenant: 't1', product: 1, qty: 3 }])
    expect(Keyed.toArray(c1.lines)).toEqual(Keyed.toArray(s1.lines))

    // Same composite key: no-op.
    const dupS = unwrapStep(Transition.step(AddLine, s1, { tenant: 't1', product: 1, qty: 99 }))
    const dupC = unwrapCompiled(compiled(c1, { tenant: 't1', product: 1, qty: 99 }))
    expect(dupS.lines).toBe(s1.lines)
    expect(Keyed.toArray(dupC.lines)).toEqual([{ tenant: 't1', product: 1, qty: 3 }])

    // Same tenant, different product: inserts cleanly.
    const s2 = unwrapStep(Transition.step(AddLine, s1, { tenant: 't1', product: 2, qty: 5 }))
    const c2 = unwrapCompiled(compiled(c1, { tenant: 't1', product: 2, qty: 5 }))
    expect(Keyed.toArray(s2.lines)).toEqual([
      { tenant: 't1', product: 1, qty: 3 },
      { tenant: 't1', product: 2, qty: 5 },
    ])
    expect(Keyed.toArray(c2.lines)).toEqual(Keyed.toArray(s2.lines))
  })

  it('refuses a non-record expression at definition time', () => {
    const opaqueRow = Expr.opaque({ name: 'makeAccount' }, () => ({ id: 'x', balance: 0 }))
    expect(() =>
      Transition.make({
        state: LedgerState,
        input: OpenInput,
        apply: ({ state }) => [Transition.insert(state.accounts, opaqueRow)],
      }),
    ).toThrow(/Transition\.insert: the key of an element is read from a record or a path/)
  })

  it('refuses a Rec.make missing the key field at definition time', () => {
    const RowWithOptionalKey = Schema.Struct({
      id: Schema.optional(Schema.String),
      balance: Schema.Int,
    })
    const ListState = Schema.Struct({ rows: Schema.Array(RowWithOptionalKey) })
    expect(() =>
      Transition.make({
        state: ListState,
        input: OpenInput,
        apply: ({ state, input }) => [
          Transition.insert(state.rows, Rec.make(RowWithOptionalKey, { balance: input.amount }), {
            key: each => each.id,
          }),
        ],
      }),
    ).toThrow(/Transition\.insert: the element has no key field "id"/)
  })
})
