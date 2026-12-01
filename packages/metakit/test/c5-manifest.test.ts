/**
 * W4 step C5: the manifest of a set of named definitions, and `semanticDiff`
 * of two manifests (`docs/semantics.md`, "The manifest").
 */
import { createHash } from 'node:crypto'
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Null, Num, Ord } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import * as Fn from '../src/fn.js'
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
    definition: Fn.make({ y: Schema.Int }, ({ y }) => Num.add(y, Null.coalesce(tax(y), 0))).returns(
      Schema.Int,
    ),
    args: p => [p.y],
  })

const bumpOf = (tax: Tax, ensures: boolean = false) =>
  ensures
    ? Transition.make({
        state: Counter,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.n, Null.coalesce(tax(state.n), 0))],
        ensures: ({ next }) => Ord.gte(next.n, 0),
      })
    : Transition.make({
        state: Counter,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.n, Null.coalesce(tax(state.n), 0))],
      })

const Reset = Transition.make({
  state: Counter,
  input: NoInput,
  apply: ({ state }) => [Transition.set(state.n, 0)],
})

/** A set of definitions over `tax`: each refers to it directly, through `test.total`, or through a transition. */
const entriesOf = (tax: Tax, options: { readonly ensures?: boolean } = {}) => {
  const total = totalOf(tax)
  const bump = bumpOf(tax, options.ensures)
  return [
    Definition.operation('Tax', tax),
    Definition.operation('Total', total),
    Definition.expr(
      'Rule.direct',
      Expr.in(Row, ({ p }) => tax(p)),
    ),
    Definition.expr(
      'Rule.throughTotal',
      Expr.in(Row, ({ p }) => total(p)),
    ),
    Definition.fn(
      'Fn.twice',
      Fn.make({ z: Schema.Int }, ({ z }) => total(z)),
    ),
    Definition.transition('Counter.bump', bump),
    Definition.machine(
      'Counter',
      Machine.make({ state: Counter, transitions: { Bump: bump, Reset } }),
    ),
    Definition.expr(
      'Rule.alone',
      Expr.in(Row, ({ p }) => Ord.gt(p, 0)),
    ),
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
    const m = await run(Tooling.manifest(entriesOf(taxOf())))
    expect(m.format).toBe('metakit/manifest@1')
    expect(m.names.map(([name]) => name)).toEqual([
      'Counter',
      'Counter.Reset',
      'Counter.bump',
      'Fn.twice',
      'Rule.alone',
      'Rule.direct',
      'Rule.throughTotal',
      'Tax',
      'Total',
    ])
    const byName = new Map(m.names)
    const byContract = new Map(m.definitions.map(d => [d.contract, d]))
    const refs = (name: string) => byContract.get(byName.get(name)!)!.references
    expect(refs('Rule.direct')).toEqual([byName.get('Tax')])
    expect(refs('Total')).toEqual([byName.get('Tax')])
    expect(refs('Fn.twice')).toEqual([byName.get('Total')])
    expect(refs('Counter')).toEqual(
      [byName.get('Counter.bump')!, byName.get('Counter.Reset')!].sort(),
    )
    expect(refs('Rule.alone')).toEqual([])
  })

  it('names a referred definition no entry names by id@version, or <machine>.<tag>', async () => {
    const tax = taxOf()
    const m = await run(
      Tooling.manifest([
        Definition.expr(
          'Rule',
          Expr.in(Row, ({ p }) => tax(p)),
        ),
        Definition.machine('M', Machine.make({ state: Counter, transitions: { Reset } })),
      ]),
    )
    expect(m.names.map(([name]) => name)).toEqual(['M', 'M.Reset', 'Rule', 'test.tax@1'])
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
    const m = await run(
      Tooling.manifest([
        Definition.expr(
          'Host',
          Expr.opaque({ name: 'host' }, () => 1),
        ),
      ]),
    )
    expect(m.names).toEqual([])
    expect(m.unhashable).toEqual([
      { name: 'Host', reason: 'opaque', detail: expect.stringContaining('host') },
    ])
  })

  it('refuses two entries under one name', async () => {
    const rule = Expr.in(Row, ({ p }) => Ord.gt(p, 0))
    const error = await run(
      Effect.flip(Tooling.manifest([Definition.expr('A', rule), Definition.expr('A', rule)])),
    )
    expect(error).toMatchObject({ _tag: 'DuplicateDeclarationError', id: 'A' })
  })

  it('refuses a referred definition whose name another definition holds', async () => {
    const tax = taxOf()
    const error = await run(
      Effect.flip(
        Tooling.manifest([
          Definition.expr(
            'test.tax@1',
            Expr.in(Row, ({ p }) => Ord.gt(p, 0)),
          ),
          Definition.expr(
            'Rule',
            Expr.in(Row, ({ p }) => tax(p)),
          ),
        ]),
      ),
    )
    expect(error).toMatchObject({ _tag: 'DuplicateDeclarationError', id: 'test.tax@1' })
  })
})

describe('SemanticIndex over every kind', () => {
  it('indexes a function, an operation and a machine under their executable hashes', async () => {
    const tax = taxOf()
    const entries = entriesOf(tax)
    const index = await run(Tooling.makeIndex(entries))
    const info = (id: string) => run(index.definition(id))
    const twice = entries.find(entry => entry.id === 'Fn.twice')!
    const counter = await info('Counter')
    expect([(await info('Fn.twice')).kind, (await info('Tax')).kind, counter.kind]).toEqual([
      'fn',
      'operation',
      'machine',
    ])
    expect((await info('Tax')).fingerprint).toEqual(
      Option.some(await run(Artifact.operationFingerprint(tax))),
    )
    expect(twice._tag === 'Fn' && (await run(Artifact.fnHashes(twice.fn))).executable).toBe(
      Option.getOrThrow((await info('Fn.twice')).fingerprint),
    )
    expect(counter.writes).toEqual(['state.n'])
    expect(counter.reads).toEqual(['state.n'])
    expect((await info('Fn.twice')).reads).toEqual(['z'])
  })
})

describe('semanticDiff', () => {
  it('shows a renamed definition as a rename, and nothing else', async () => {
    const rule = Expr.in(Row, ({ p }) => Ord.gt(p, 0))
    expect(
      await diffOf([Definition.expr('Rule.old', rule)], [Definition.expr('Rule.new', rule)]),
    ).toEqual({ ...nothing, renamed: [{ from: 'Rule.old', to: 'Rule.new' }] })
  })

  it('shows a body change as changed, and every definition that reaches it, directly or through others, as affected', async () => {
    expect(await diffOf(entriesOf(taxOf()), entriesOf(taxOf({ rate: 3 })))).toEqual({
      ...nothing,
      changed: ['Tax'],
      affected: [
        'Counter',
        'Counter.bump',
        'Fn.twice',
        'Rule.direct',
        'Rule.throughTotal',
        'Total',
      ],
      unchanged: ['Counter.Reset', 'Rule.alone'],
    })
  })

  it('shows a definition that changed itself as changed, though what it refers to changed too', async () => {
    const before = entriesOf(taxOf())
    const tax = taxOf({ rate: 3 })
    const after = entriesOf(tax).map(entry =>
      entry.id === 'Rule.direct'
        ? Definition.expr(
            'Rule.direct',
            Expr.in(Row, ({ p }) => Num.add(Null.coalesce(tax(p), 0), 1)),
          )
        : entry,
    )
    const diff = await diffOf(before, after)
    expect(diff.changed).toEqual(['Rule.direct', 'Tax'])
    expect(diff.affected).not.toContain('Rule.direct')
  })

  it('shows a change of ensures alone as changed, and the machine holding it as affected', async () => {
    const tax = taxOf()
    const diff = await diffOf(entriesOf(tax), entriesOf(tax, { ensures: true }))
    expect(diff.changed).toEqual(['Counter.bump'])
    expect(diff.affected).toEqual(['Counter'])
  })

  it('shows a renamed operation as renamed and its callers as changed, since a call writes its name', async () => {
    const before = taxOf()
    const after = taxOf({ id: 'test.levy' })
    const ruleOf = (tax: Tax) =>
      Definition.expr(
        'Rule',
        Expr.in(Row, ({ p }) => tax(p)),
      )
    expect(await diffOf([ruleOf(before)], [ruleOf(after)])).toEqual({
      ...nothing,
      renamed: [{ from: 'test.tax@1', to: 'test.levy@1' }],
      changed: ['Rule'],
    })
  })

  it('shows names on one side only as added or removed, and keeps a copy under a new name apart from a rename', async () => {
    const one = Expr.in(Row, ({ p }) => Ord.gt(p, 1))
    const two = Expr.in(Row, ({ p }) => Ord.gt(p, 2))
    const three = Expr.in(Row, ({ p }) => Ord.gt(p, 3))
    // `Copy` holds what `Kept` held, but `Kept` is still there: a copy, not a rename.
    expect(
      await diffOf(
        [Definition.expr('Kept', one), Definition.expr('Gone', three)],
        [Definition.expr('Kept', two), Definition.expr('Copy', one), Definition.expr('New', two)],
      ),
    ).toEqual({
      ...nothing,
      changed: ['Kept'],
      added: ['Copy', 'New'],
      removed: ['Gone'],
    })
  })

  it('reports a name with no hash as unhashable, never as unchanged', async () => {
    const host = Expr.opaque({ name: 'host' }, () => 1)
    expect(await diffOf([Definition.expr('Host', host)], [Definition.expr('Host', host)])).toEqual({
      ...nothing,
      unhashable: ['Host'],
    })
  })
})
