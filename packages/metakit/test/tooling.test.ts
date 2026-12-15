import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Fn from '../src/fn.js'
import { Bool, Expr, Num, Ord } from '../src/index.js'
import * as Kit from '../src/kit.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const Account = Schema.Struct({
  balance: Schema.Int,
  reserved: Schema.Int,
  frozen: Schema.Boolean,
})

const Amount = Schema.Struct({ amount: Schema.Int })

const availFn = Fn.params({ balance: Schema.Int, reserved: Schema.Int })
  .returns(Schema.Int)
  .body(({ balance, reserved }) => Num.sub(balance, reserved))

const availOp = Operation.derived({
  id: 'acct.available',
  version: 1,
  definition: availFn,
  args: p => [p.balance, p.reserved],
})

const available = Expr.in({ state: Account }, ({ state }) => availOp(state.balance, state.reserved))
const canWithdrawV1 = Expr.in({ state: Account, input: Amount }, ({ state, input }) =>
  Bool.and(
    Bool.not(state.frozen),
    Bool.and(
      Ord.gt(input.amount, 0),
      Ord.lte(input.amount, availOp(state.balance, state.reserved)),
    ),
  ),
)
const canWithdrawV2 = Expr.in({ state: Account, input: Amount }, ({ state, input }) =>
  Bool.and(
    Bool.not(state.frozen),
    Bool.and(
      Ord.gte(input.amount, 0),
      Ord.lte(input.amount, availOp(state.balance, state.reserved)),
    ),
  ),
)

const withdraw = Transition.make({
  state: Account,
  input: Amount,
  when: ({ state, input }) =>
    Bool.and(
      Bool.not(state.frozen),
      Bool.and(
        Ord.gt(input.amount, 0),
        Ord.lte(input.amount, availOp(state.balance, state.reserved)),
      ),
    ),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.sub(state.balance, input.amount)),
  ],
})

const accountMachine = Machine.make({
  state: Account,
  transitions: { withdraw },
})

const independent = Expr.in({ state: Account }, ({ state }) => Bool.not(state.frozen))

describe('metakit/tooling (#646 P0)', () => {
  it('indexes definitions via Kit.Ref, derives references, dependencies, impact, and Mermaid', async () => {
    const Defs = Kit.refs('Account', {
      availOp,
      available,
      canWithdraw: canWithdrawV1,
      withdraw,
      accountMachine,
      isActive: independent,
    })

    const entries = [
      Tooling.Definition.operation(Defs.availOp),
      Tooling.Definition.expr(Defs.available, {
        origin: { uri: 'src/account.ts', line: 10, column: 1 },
        description: 'Available balance',
      }),
      Tooling.Definition.expr(Defs.canWithdraw, {
        origin: { uri: 'src/account.ts', line: 15, column: 1 },
      }),
      Tooling.Definition.transition(Defs.withdraw, {
        origin: { uri: 'src/account.ts', line: 22, column: 1 },
      }),
      Tooling.Definition.machine(Defs.accountMachine),
      Tooling.Definition.expr(Defs.isActive),
    ]

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const index = yield* Tooling.SemanticIndex
        const def = yield* index.definition(Defs.available)
        const opRefs = yield* index.references(Defs.availOp)
        const availRefs = yield* index.references(Defs.available)
        const deps = yield* index.dependencies(Defs.accountMachine)
        const impact = yield* index.impact([Defs.availOp])
        const explain = yield* index.explain(Defs.isActive, {
          _tag: 'sql',
          dialect: 'postgres',
        })
        const mermaid = yield* index.toMermaid()
        return { def, opRefs, availRefs, deps, impact, explain, mermaid }
      }).pipe(Effect.provide(Tooling.layer(entries))),
    )

    expect(result.def.portable).toBe(true)
    expect(Option.isSome(result.def.fingerprint)).toBe(true)
    expect(result.def.reads).toEqual(['state.balance', 'state.reserved'])

    // Reverse references include derived operation calls and transition writes to read fields
    expect(
      result.opRefs.some(
        r => r.from === Defs.available.address && r.kind === Tooling.EdgeKind.CallsOperation,
      ),
    ).toBe(true)
    expect(
      result.availRefs.some(
        r =>
          r.from === Defs.withdraw.address &&
          r.kind === Tooling.EdgeKind.WritesReadField &&
          Option.contains(r.field, 'state.balance'),
      ),
    ).toBe(true)

    // Transitive dependencies: accountMachine -> withdraw -> availOp
    expect(result.deps.direct).toContain(Defs.withdraw.address)
    expect(result.deps.transitive).toContain(Defs.withdraw.address)
    expect(result.deps.transitive).toContain(Defs.availOp.address)
    expect(result.deps.cycles).toEqual([])

    // Downstream impact leaves Account.isActive unaffected (since availOp has no writes; withdraw writes balance, not frozen)
    expect(result.impact.affected).toContain(Defs.available.address)
    expect(result.impact.affected).toContain(Defs.canWithdraw.address)
    expect(result.impact.affected).toContain(Defs.withdraw.address)
    expect(result.impact.affected).toContain(Defs.accountMachine.address)
    expect(result.impact.unaffected).toEqual([Defs.isActive.address])

    // Explain & Mermaid
    expect(result.explain.supported).toBe(true)
    expect(result.mermaid).toContain('flowchart TD')
    expect(result.mermaid).toContain('-->')
  })

  it('rejects duplicate declaration IDs and diagnoses opaque nodes and unknown lookups', async () => {
    const DupA = Kit.refs('Account', { dup: available })
    const DupB = Kit.refs('Account', { dup: independent })
    const dup = await Effect.runPromise(
      Effect.flip(
        Tooling.makeIndex([Tooling.Definition.expr(DupA.dup), Tooling.Definition.expr(DupB.dup)]),
      ),
    )
    expect(dup._tag).toBe('DuplicateDeclarationError')

    const Defs = Kit.refs('Account', {
      opaqueRule: Expr.opaque({ name: 'clockCheck' }, () => true),
      other: available,
    })
    const Missing = Kit.refs('Does', { notExist: independent })

    const index = await Effect.runPromise(
      Tooling.makeIndex([Tooling.Definition.expr(Defs.opaqueRule)]),
    )
    const diags = await Effect.runPromise(index.diagnostics({ _tag: 'sql', dialect: 'postgres' }))

    const codes = new Set(diags.map(d => d.code))
    expect(codes.has('MK003')).toBe(true) // non-portable opaque
    expect(codes.has('MK004')).toBe(true) // SQL unsupported opaque

    const missing = await Effect.runPromise(Effect.flip(index.definition(Missing.notExist)))
    expect(missing._tag).toBe('UnknownDeclarationError')
  })

  it('semanticDiff of two manifests names changed, added, removed and unchanged definitions', async () => {
    const Before = Kit.refs('Account', {
      available,
      canWithdraw: canWithdrawV1,
      withdraw,
      isActive: independent,
      legacy: available,
    })
    const before = await Effect.runPromise(
      Tooling.manifest([
        Tooling.Definition.expr(Before.available, {
          origin: { uri: 'src/account.ts', line: 10, column: 1 },
        }),
        Tooling.Definition.expr(Before.canWithdraw),
        Tooling.Definition.transition(Before.withdraw),
        Tooling.Definition.expr(Before.isActive),
        Tooling.Definition.expr(Before.legacy),
      ]),
    )
    const After = Kit.refs('Account', {
      available,
      canWithdraw: canWithdrawV2,
      withdraw,
      isActive: independent,
      newRule: canWithdrawV1,
    })
    const after = await Effect.runPromise(
      Tooling.manifest([
        Tooling.Definition.expr(After.available, {
          origin: { uri: 'src/account.ts', line: 42, column: 1 },
        }),
        Tooling.Definition.expr(After.canWithdraw),
        Tooling.Definition.transition(After.withdraw),
        Tooling.Definition.expr(After.isActive),
        Tooling.Definition.expr(After.newRule),
      ]),
    )

    const diff = Tooling.semanticDiff(before, after)
    expect(diff.added).toEqual([After.newRule.address])
    expect(diff.removed).toEqual([Before.legacy.address])
    expect(diff.changed).toEqual([Before.canWithdraw.address])
    expect(diff.unchanged).toContain(Before.available.address)
    expect(diff.unchanged).toContain(Before.isActive.address)
    expect(diff.unchanged).toContain(Before.withdraw.address)
    expect(diff.affected).toEqual([])
  })

  it('detects Transition write-RHS changes and avoids Mermaid ID collisions', async () => {
    const withdrawAdd = Transition.make({
      state: Account,
      input: Amount,
      when: ({ state, input }) =>
        Bool.and(
          Bool.not(state.frozen),
          Bool.and(
            Ord.gt(input.amount, 0),
            Ord.lte(input.amount, availOp(state.balance, state.reserved)),
          ),
        ),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.add(state.balance, input.amount)),
      ],
    })

    const R1 = Kit.refs('Account', { withdraw })
    const R2 = Kit.refs('Account', { withdraw: withdrawAdd })
    const before = await Effect.runPromise(
      Tooling.manifest([Tooling.Definition.transition(R1.withdraw)]),
    )
    const after = await Effect.runPromise(
      Tooling.manifest([Tooling.Definition.transition(R2.withdraw)]),
    )
    const diff = Tooling.semanticDiff(before, after)
    expect(diff.changed).toEqual([R1.withdraw.address])
    expect(diff.unchanged).toEqual(['acct.available@1'])

    const Dots = Kit.refs('a.b', { x: available })
    const Dash = Kit.refs('a-b', { x: independent })
    const Quoted = Kit.refs('quote"name', { x: independent })
    const collisionIndex = await Effect.runPromise(
      Tooling.makeIndex([
        Tooling.Definition.expr(Dots.x),
        Tooling.Definition.expr(Dash.x),
        Tooling.Definition.expr(Quoted.x),
      ]),
    )
    const mermaid = await Effect.runPromise(collisionIndex.toMermaid())
    expect(mermaid).toContain('flowchart TD')
    expect(mermaid).toContain('&quot;')
  })
})
