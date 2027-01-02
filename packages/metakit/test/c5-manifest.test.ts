/**
 * W4 step C5: the manifest of a set of named definitions, and `semanticDiff`
 * of two manifests (`docs/semantics.md`, "The manifest").
 */
import { createHash } from 'node:crypto'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Opt, Num, Ord } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
import * as Kit from '../src/kit.js'
import * as Machine from '../src/machine.js'
import * as Operation from '../src/operation.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const { Definition } = Tooling
const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const sha = (text: string) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`

const Counter = Schema.Struct({ n: Schema.Int })
const NoInput = Schema.Struct({})
const Row = { p: Schema.Int }

const taxOf = (options: { readonly rate?: number; readonly id?: string } = {}) => {
  const definition = Fn.params({ x: Schema.Int })
    .returns(Schema.Int)
    .body(({ x }) => Num.mul(x, options.rate ?? 2))
  return Operation.derived({
    id: options.id ?? 'test.tax',
    version: 1,
    definition,
    args: p => [p.x],
  })
}
type Tax = ReturnType<typeof taxOf>

const totalOf = (tax: Tax) =>
  Operation.derived({
    id: 'test.total',
    version: 1,
    definition: Fn.make({ y: Schema.Int }, ({ y }) => Num.add(y, Opt.getOrElse(tax(y), 0))).returns(
      Schema.Int,
    ),
    args: p => [p.y],
  })

const bumpOf = (tax: Tax, ensures: boolean = false) =>
  ensures
    ? Transition.make({
        state: Counter,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.n, Opt.getOrElse(tax(state.n), 0))],
        ensures: ({ next }) => Ord.gte(next.n, 0),
      })
    : Transition.make({
        state: Counter,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.n, Opt.getOrElse(tax(state.n), 0))],
      })

const Reset = Transition.make({
  state: Counter,
  input: NoInput,
  apply: ({ state }) => [Transition.set(state.n, 0)],
})

const ref = <T>(owner: string, name: string, def: T) => Kit.refs(owner, { [name]: def })[name]!

/** A set of definitions over `tax`: each refers to it directly, through `test.total`, or through a transition. */
const refsOf = (tax: Tax, options: { readonly ensures?: boolean } = {}) => {
  const total = totalOf(tax)
  const bump = bumpOf(tax, options.ensures)
  return Kit.refs('App', {
    Tax: tax,
    Total: total,
    RuleDirect: Expr.in(Row, ({ p }) => tax(p)),
    RuleThroughTotal: Expr.in(Row, ({ p }) => total(p)),
    FnTwice: Fn.make({ z: Schema.Int }, ({ z }) => total(z)),
    CounterBump: bump,
    Counter: Machine.make({ state: Counter, transitions: { Bump: bump, Reset } }),
    RuleAlone: Expr.in(Row, ({ p }) => Ord.gt(p, 0)),
  })
}

const entriesOf = (tax: Tax, options: { readonly ensures?: boolean } = {}) => {
  const R = refsOf(tax, options)
  return [
    Definition.operation(R.Tax),
    Definition.operation(R.Total),
    Definition.expr(R.RuleDirect),
    Definition.expr(R.RuleThroughTotal),
    Definition.fn(R.FnTwice),
    Definition.transition(R.CounterBump),
    Definition.machine(R.Counter),
    Definition.expr(R.RuleAlone),
  ]
}

const diffOf = async (
  before: ReadonlyArray<Tooling.DefinitionEntry>,
  after: ReadonlyArray<Tooling.DefinitionEntry>,
) => Tooling.semanticDiff(await run(Tooling.manifest(before)), await run(Tooling.manifest(after)))

const nothing = {
  renamed: [],
  changed: [],
  affected: [],
  added: [],
  removed: [],
  unchanged: [],
  unhashable: [],
}

describe('the manifest', () => {
  it('gives each name a contract hash, and lists what the named definitions refer to', async () => {
    const R = refsOf(taxOf())
    const m = await run(Tooling.manifest(entriesOf(taxOf())))
    expect(m.format).toBe('metakit/manifest@2')
    const resetName = `${R.Counter.address}.Reset`
    expect(m.names.map(([name]) => name)).toEqual(
      [
        R.Counter.address,
        resetName,
        R.CounterBump.address,
        R.FnTwice.address,
        R.RuleAlone.address,
        R.RuleDirect.address,
        R.RuleThroughTotal.address,
        R.Tax.address,
        R.Total.address,
      ].sort(),
    )
    const byName = new Map(m.names)
    const byContract = new Map(m.definitions.map(d => [d.contract, d]))
    const refs = (name: string) => byContract.get(byName.get(name)!)!.references
    expect(refs(R.RuleDirect.address)).toEqual([byName.get(R.Tax.address)])
    expect(refs(R.Total.address)).toEqual([byName.get(R.Tax.address)])
    expect(refs(R.FnTwice.address)).toEqual([byName.get(R.Total.address)])
    expect(refs(R.Counter.address)).toEqual(
      [byName.get(R.CounterBump.address)!, byName.get(resetName)!].sort(),
    )
    expect(refs(R.RuleAlone.address)).toEqual([])
  })

  it('names a referred definition no entry names by id@version, or <machine>.<tag>', async () => {
    const tax = taxOf()
    const R = Kit.refs('App', {
      Rule: Expr.in(Row, ({ p }) => tax(p)),
      M: Machine.make({ state: Counter, transitions: { Reset } }),
    })
    const m = await run(Tooling.manifest([Definition.expr(R.Rule), Definition.machine(R.M)]))
    expect(m.names.map(([name]) => name)).toEqual(
      [R.M.address, `${R.M.address}.Reset`, R.Rule.address, 'test.tax@1'].sort(),
    )
  })

  it('holds each hash with the text it is the SHA-256 of', async () => {
    const m = await run(Tooling.manifest(entriesOf(taxOf(), { ensures: true })))
    for (const d of m.definitions) {
      expect(sha(d.canonical.executable)).toBe(d.hash)
      expect(sha(d.canonical.contract)).toBe(d.contract)
    }
    expect(m.definitions.map(d => d.kind).sort()).toEqual([
      'expr',
      'expr',
      'expr',
      'fn',
      'machine',
      'operation',
      'operation',
      'transition',
      'transition',
    ])
  })

  it('is the same value, in the same order, whatever order the entries come in', async () => {
    const entries = entriesOf(taxOf())
    const forward = await run(Tooling.manifest(entries))
    const backward = await run(Tooling.manifest([...entries].reverse()))
    expect(JSON.stringify(backward)).toBe(JSON.stringify(forward))
    const contracts = forward.definitions.map(d => d.contract)
    expect(contracts).toEqual([...contracts].sort())
  })

  it('lists a definition with no hash apart, with its reason', async () => {
    const hostRef = ref(
      'App',
      'Host',
      Expr.opaque({ name: 'host' }, () => 1),
    )
    const m = await run(Tooling.manifest([Definition.expr(hostRef)]))
    expect(m.names).toEqual([])
    expect(m.unhashable).toEqual([
      { name: hostRef.address, reason: 'opaque', detail: expect.stringContaining('host') },
    ])
  })

  it('refuses distinct contracts under the same referred operation name', async () => {
    const rules = Kit.refs('App', {
      First: Expr.in(Row, ({ p }) => taxOf({ rate: 2 })(p)),
      Second: Expr.in(Row, ({ p }) => taxOf({ rate: 3 })(p)),
    })
    const entries = [Definition.expr(rules.First), Definition.expr(rules.Second)]
    const error = await run(Effect.flip(Tooling.manifest(entries)))
    expect(error).toMatchObject({ _tag: 'DuplicateDeclarationError', id: 'test.tax@1' })
  })

  it('refuses two entries under one name', async () => {
    const rule = Expr.in(Row, ({ p }) => Ord.gt(p, 0))
    const r1 = ref('App', 'A', rule)
    const r2 = ref('App', 'A', rule)
    const error = await run(
      Effect.flip(Tooling.manifest([Definition.expr(r1), Definition.expr(r2)])),
    )
    expect(error).toMatchObject({ _tag: 'DuplicateDeclarationError', id: r1.address })
  })
})

describe('SemanticIndex over every kind', () => {
  it('indexes a function, an operation and a machine under their executable hashes', async () => {
    const tax = taxOf()
    const R = refsOf(tax)
    const entries = [
      Definition.operation(R.Tax),
      Definition.operation(R.Total),
      Definition.expr(R.RuleDirect),
      Definition.expr(R.RuleThroughTotal),
      Definition.fn(R.FnTwice),
      Definition.transition(R.CounterBump),
      Definition.machine(R.Counter),
      Definition.expr(R.RuleAlone),
    ]
    const index = await run(Tooling.makeIndex(entries))
    const counter = await run(index.definition(R.Counter))
    const fnTwice = await run(index.definition(R.FnTwice))
    const taxInfo = await run(index.definition(R.Tax))
    expect([fnTwice.kind, taxInfo.kind, counter.kind]).toEqual(['fn', 'operation', 'machine'])
    expect(taxInfo.fingerprint).toEqual(Option.some(await run(Artifact.operationFingerprint(tax))))
    expect((await run(Artifact.fnHashes(R.FnTwice.def))).executable).toBe(
      Option.getOrThrow(fnTwice.fingerprint),
    )
    expect(counter.writes).toEqual(['state.n'])
    expect(counter.reads).toEqual(['state.n'])
    expect(fnTwice.reads).toEqual(['z'])
  })
})

describe('semanticDiff', () => {
  it('shows a renamed definition as a rename, and nothing else', async () => {
    const rule = Expr.in(Row, ({ p }) => Ord.gt(p, 0))
    const oldRef = ref('Rule', 'old', rule)
    const newRef = ref('Rule', 'new', rule)
    expect(await diffOf([Definition.expr(oldRef)], [Definition.expr(newRef)])).toEqual({
      ...nothing,
      renamed: [{ from: oldRef.address, to: newRef.address }],
    })
  })

  it('shows a body change as changed, and every definition that reaches it, directly or through others, as affected', async () => {
    const R = refsOf(taxOf())
    expect(await diffOf(entriesOf(taxOf()), entriesOf(taxOf({ rate: 3 })))).toEqual({
      ...nothing,
      changed: [R.Tax.address],
      affected: [
        R.Counter.address,
        R.CounterBump.address,
        R.FnTwice.address,
        R.RuleDirect.address,
        R.RuleThroughTotal.address,
        R.Total.address,
      ].sort(),
      unchanged: [`${R.Counter.address}.Reset`, R.RuleAlone.address].sort(),
    })
  })

  it('shows a definition that changed itself as changed, though what it refers to changed too', async () => {
    const R = refsOf(taxOf())
    const before = entriesOf(taxOf())
    const tax = taxOf({ rate: 3 })
    const after = entriesOf(tax).map(entry =>
      entry.id === R.RuleDirect.address
        ? Definition.expr(
            ref(
              'App',
              'RuleDirect',
              Expr.in(Row, ({ p }) => Num.add(Opt.getOrElse(tax(p), 0), 1)),
            ),
          )
        : entry,
    )
    const diff = await diffOf(before, after)
    expect(diff.changed).toEqual([R.RuleDirect.address, R.Tax.address].sort())
    expect(diff.affected).not.toContain(R.RuleDirect.address)
  })

  it('shows a change of ensures alone as changed, and the machine holding it as affected', async () => {
    const tax = taxOf()
    const R = refsOf(tax)
    const diff = await diffOf(entriesOf(tax), entriesOf(tax, { ensures: true }))
    expect(diff.changed).toEqual([R.CounterBump.address])
    expect(diff.affected).toEqual([R.Counter.address])
  })

  it('shows a renamed operation as renamed and its callers as changed, since a call writes its name', async () => {
    const before = taxOf()
    const after = taxOf({ id: 'test.levy' })
    const ruleRef = (tax: Tax) =>
      ref(
        'App',
        'Rule',
        Expr.in(Row, ({ p }) => tax(p)),
      )
    const rBefore = ruleRef(before)
    const rAfter = ruleRef(after)
    expect(await diffOf([Definition.expr(rBefore)], [Definition.expr(rAfter)])).toEqual({
      ...nothing,
      renamed: [{ from: 'test.tax@1', to: 'test.levy@1' }],
      changed: [rBefore.address],
    })
  })

  it('shows names on one side only as added or removed, and keeps a copy under a new name apart from a rename', async () => {
    const one = Expr.in(Row, ({ p }) => Ord.gt(p, 1))
    const two = Expr.in(Row, ({ p }) => Ord.gt(p, 2))
    const three = Expr.in(Row, ({ p }) => Ord.gt(p, 3))
    const B = Kit.refs('App', { Kept: one, Gone: three })
    const A = Kit.refs('App', { Kept: two, Copy: one, New: two })
    // `Copy` holds what `Kept` held, but `Kept` is still there: a copy, not a rename.
    expect(
      await diffOf(
        [Definition.expr(B.Kept), Definition.expr(B.Gone)],
        [Definition.expr(A.Kept), Definition.expr(A.Copy), Definition.expr(A.New)],
      ),
    ).toEqual({
      ...nothing,
      changed: [B.Kept.address],
      added: [A.Copy.address, A.New.address].sort(),
      removed: [B.Gone.address],
    })
  })

  it('reports a name with no hash as unhashable, never as unchanged', async () => {
    const host = Expr.opaque({ name: 'host' }, () => 1)
    const hostRef = ref('App', 'Host', host)
    expect(await diffOf([Definition.expr(hostRef)], [Definition.expr(hostRef)])).toEqual({
      ...nothing,
      unhashable: [hostRef.address],
    })
  })
})
