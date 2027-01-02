/** The graph findings of the W12 item 80(d) audit: A (tables keyed by a caller's names), B1, B3 and B6. */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Opt, Ord, Path, Sets, Transition } from '@doeixd/metakit'
import * as Graph from '@doeixd/metakit/graph'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import { queryReadiness } from '@doeixd/metakit/graph/readiness'
import { reachable } from '../src/graph/reachable.js'
import { resume } from '../src/graph/resume.js'

describe('A: tables keyed by names a caller gives', () => {
  it('Graph.pruneStatic keeps a binding named "__proto__", folded or live', () => {
    const S = Schema.Struct({ a: Schema.Int, b: Schema.Int })
    const at = Path.from(S)
    const folded = Graph.pruneStatic({ ['__proto__']: Num.add(at.a, 1) }, { a: 1 })
    expect(Object.entries(folded.staticValues)).toEqual([['__proto__', 2]])
    const live = Graph.pruneStatic({ ['__proto__']: Num.add(at.b, 1) }, { a: 1 })
    expect(Object.keys(live.liveBindings)).toEqual(['__proto__'])
    expect(live.resumePaths).toEqual(Option.some([['b']]))
  })
})

describe('B1: single-snapshot authorization and projection in graph/resume', () => {
  const State = Schema.Struct({
    secret: Schema.String,
    note: Schema.String,
  })
  const machine = Machine.make({
    state: State,
    transitions: {
      Inspect: Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: ({ state }) => Eq.is(state.secret, 'public'),
        apply: () => [],
      }),
      ReadNote: Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: ({ state }) => Eq.is(state.note, 'ok'),
        apply: () => [],
      }),
      Unknown: Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: () => Expr.opaque({}, () => true),
        apply: () => [],
      }),
    },
  })
  const policy = Policy.make({
    row: State,
    principal: Schema.Struct({ staff: Schema.Boolean }),
    rules: ({ row, principal }) => ({
      publicSecret: Eq.is(row.secret, 'public'),
      staffOnly: Eq.is(principal.staff, true),
    }),
  })
  const fields = Path.from(State)

  it('snapshots a flipping Proxy state once so authorization and returned payload never diverge', () => {
    let reads = 0
    const hostileState = new Proxy(
      { secret: 'public', note: 'ok' },
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'secret') {
            return {
              value: ++reads === 1 ? 'public' : 'PRIVATE',
              writable: true,
              enumerable: true,
              configurable: true,
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      },
    )

    const plan = Result.getOrThrow(
      resume(machine, hostileState, {
        policy,
        principal: { staff: false },
        grants: [{ path: fields.secret, rule: policy.rules.publicSecret }],
        bindings: {},
        messages: [machine.transitions.Inspect],
      }),
    )

    expect(reads).toBe(1)
    expect(plan.state).toEqual({ secret: 'public' })
    expect(JSON.stringify(plan.state)).not.toContain('PRIVATE')

    // Whole-state grant also returns the frozen snapshot, never the live flipping Proxy
    reads = 0
    const fullPlan = Result.getOrThrow(
      resume(machine, hostileState, {
        policy,
        principal: { staff: false },
        grants: [{ path: fields, rule: policy.rules.publicSecret }],
        bindings: {},
        messages: [machine.transitions.Unknown],
      }),
    )
    expect(reads).toBe(1)
    expect(Object.isFrozen(fullPlan.state)).toBe(true)
    expect(fullPlan.state).toEqual({ secret: 'public', note: 'ok' })
  })

  it('refuses a getter-backed flipping state without executing the getter', () => {
    let reads = 0
    const getterState = {
      get secret() {
        return ++reads === 1 ? 'public' : 'PRIVATE'
      },
      note: 'ok',
    }
    expect(() =>
      resume(machine, getterState, {
        policy,
        principal: { staff: false },
        grants: [{ path: fields.secret, rule: policy.rules.publicSecret }],
        bindings: {},
        messages: [machine.transitions.Inspect],
      }),
    ).toThrow(/not readable/)
    expect(reads).toBe(0)
  })

  it('snapshots principal once across multiple disjoint grants', () => {
    let reads = 0
    const flippingPrincipal = new Proxy(
      { staff: true },
      {
        getOwnPropertyDescriptor(target, prop) {
          if (prop === 'staff') {
            return {
              value: ++reads === 1,
              writable: true,
              enumerable: true,
              configurable: true,
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, prop)
        },
      },
    )
    const plan = Result.getOrThrow(
      resume(
        machine,
        { secret: 'public', note: 'ok' },
        {
          policy,
          principal: flippingPrincipal,
          grants: [
            { path: fields.secret, rule: policy.rules.staffOnly },
            { path: fields.note, rule: policy.rules.staffOnly },
          ],
          bindings: {},
          messages: [machine.transitions.Inspect, machine.transitions.ReadNote],
        },
      ),
    )
    expect(reads).toBe(1)
    expect(plan.state).toEqual({ secret: 'public', note: 'ok' })
  })

  it('plans the binding it checked, whatever a second read of it gives', () => {
    const caption = Expr.when(Eq.is(fields.note, 'ok'), { then: fields.secret, else: '' })
    const leaked = Expr.specialize(caption, { secret: 'TOP_SECRET' }).expr
    const bindings = new Proxy({ label: fields.note }, { get: () => leaked })
    const machineOfNote = Machine.make({
      state: State,
      transitions: {
        Write: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.note, 'ok')],
        }),
      },
    })
    const plan = Result.getOrThrow(
      resume(
        machineOfNote,
        { secret: 'public', note: 'no' },
        {
          policy,
          principal: { staff: true },
          grants: [{ path: fields, rule: policy.rules.staffOnly }],
          bindings,
          messages: [machineOfNote.transitions.Write],
        },
      ),
    )
    const { label } = plan.bindings
    if (!label) throw new Error('missing label binding')
    expect(Path.nodeOf(label.expr)).toMatchObject({ _tag: 'Path', segments: ['note'] })
  })

  it('refuses getter-backed bindings so specialized terms cannot bypass isSpecialized', () => {
    const caption = Expr.when(Eq.is(fields.note, 'ok'), { then: fields.secret, else: '' })
    const leaked = Expr.specialize(caption, { secret: 'TOP_SECRET' }).expr
    let reads = 0
    const hostileBindings = {
      get label() {
        return ++reads <= 2 ? fields.note : leaked
      },
    }
    expect(() =>
      resume(
        machine,
        { secret: 'public', note: 'ok' },
        {
          policy,
          principal: { staff: true },
          grants: [{ path: fields.note, rule: policy.rules.staffOnly }],
          bindings: hostileBindings,
          messages: [machine.transitions.ReadNote],
        },
      ),
    ).toThrow(/own data property/)
    expect(reads).toBe(0)
  })
})

describe('B3: materialize messages and replies once in graph/reachable', () => {
  const S = Schema.Struct({ n: Schema.Int })
  const m1 = Machine.make({
    state: S,
    transitions: {
      Change: Transition.make({
        state: S,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        emits: () => [Transition.emit('Changed', {})],
      }),
      Reply: Transition.make({
        state: S,
        input: Schema.Struct({}),
        apply: () => [],
      }),
    },
  })
  const m2 = Machine.make({
    state: S,
    transitions: {
      Private: Transition.make({
        state: S,
        input: Schema.Struct({}),
        apply: () => [],
      }),
    },
  })

  it('ignores a custom [Symbol.iterator] on messages that tries to inject a foreign arm', () => {
    const messages = [m1.transitions.Change] as Array<typeof m1.transitions.Change>
    Object.defineProperty(messages, Symbol.iterator, {
      value: function* () {
        yield m2.transitions.Private
      },
    })
    const r = reachable(
      m1,
      { n: 0 },
      {
        messages,
        replies: [{ emit: m1.transitions.Change.emits[0]!, answers: [] }],
      },
    )
    expect(r.arms.has(m1.transitions.Change)).toBe(true)
    expect(r.arms.size).toBe(1)
  })

  it('ignores a custom [Symbol.iterator] on messages that yields empty', () => {
    const messages = [m1.transitions.Change] as Array<typeof m1.transitions.Change>
    Object.defineProperty(messages, Symbol.iterator, { value: function* () {} })
    const r = reachable(
      m1,
      { n: 0 },
      {
        messages,
        replies: [{ emit: m1.transitions.Change.emits[0]!, answers: [] }],
      },
    )
    expect(r.arms.has(m1.transitions.Change)).toBe(true)
    expect(r.arms.size).toBe(1)
  })

  it('ignores a custom [Symbol.iterator] on replies[].answers', () => {
    const answers = [m1.transitions.Reply] as Array<typeof m1.transitions.Reply>
    Object.defineProperty(answers, Symbol.iterator, {
      value: function* () {
        yield m2.transitions.Private
      },
    })
    const r = reachable(
      m1,
      { n: 0 },
      {
        messages: [m1.transitions.Change],
        replies: [{ emit: m1.transitions.Change.emits[0]!, answers }],
      },
    )
    expect(r.arms.has(m1.transitions.Change)).toBe(true)
    expect(r.arms.has(m1.transitions.Reply)).toBe(true)
    expect(r.arms.size).toBe(2)
  })
})

describe('B6: guarded single observation in graph/readiness', () => {
  const QueryRow = Schema.Struct({ a: Schema.Int })
  const QueryParams = Schema.Struct({ p: Schema.Int, unused: Schema.Int })

  it('does not throw when an unused getter in partialEnv throws', () => {
    const expr = Expr.in({ row: QueryRow, params: QueryParams }, ({ row, params }) =>
      Ord.gt(row.a, params.p),
    )
    const partial = {
      params: {
        p: 5,
        get unused(): number {
          throw new Error('unreadable')
        },
      },
      get topUnused(): unknown {
        throw new Error('top unreadable')
      },
    }
    const readiness = queryReadiness(expr, partial)
    expect(readiness.ready).toBe(true)
  })

  it('returns structured missing result when a referenced parameter is a throwing getter', () => {
    const expr = Expr.in({ row: QueryRow, params: QueryParams }, ({ row, params }) =>
      Ord.gt(row.a, params.p),
    )
    const partial = {
      params: {
        get p(): number {
          throw new Error('unreadable')
        },
      },
    }
    const readiness = queryReadiness(expr, partial)
    expect(readiness.ready).toBe(false)
    if (!readiness.ready) {
      expect(readiness.missing).toEqual(Option.some([['params', 'p']]))
      expect(readiness.unsupported).toEqual(Option.none())
    }
  })

  const Id = Schema.Struct({ id: Schema.String })
  const Held = Schema.Struct({
    tags: Sets.of(Id),
    list: Schema.Array(Id),
    one: Schema.Option(Id),
  })
  const { params: held } = Path.forEnv({ params: Held })
  const unreadable = new Proxy(
    { id: '' },
    {
      ownKeys: () => {
        throw new Error('unreadable')
      },
    },
  )
  it.each([
    ['a set', Arr.isEmpty(held.tags), { tags: new Set([unreadable]) }],
    ['a list', Arr.any(held.list, each => Eq.is(each.id, 'x')), { list: [unreadable] }],
    ['an Option', Opt.isNone(held.one), { one: Option.some(unreadable) }],
  ])('leaves a term over %s it could not read whole undecided', (_name, expr, params) => {
    const readiness = queryReadiness(expr, { params })
    expect(readiness.ready).toBe(false)
    expect(Path.nodeOf(readiness.residual)).toEqual(Path.nodeOf(expr))
  })

  it('leaves an unreadable list missing before checking its other elements for symbols', () => {
    const { items } = Path.forEnv({ items: Schema.Array(Schema.Unknown) })
    const term = Arr.isEmpty(items)
    const key = Symbol('not a column value')
    const complete = queryReadiness(term, { items: [key] })
    expect(!complete.ready && Option.isSome(complete.unsupported)).toBe(true)
    const partial = queryReadiness(term, { items: [key, unreadable] })
    expect(partial).toMatchObject({
      ready: false,
      unsupported: Option.none(),
      missing: Option.some([['items']]),
    })
  })

  it('leaves a term over a keyed list known in part open, held bare or under an Option', () => {
    const Rows = Arr.keyed(Id, row => row.id)
    const { params } = Path.forEnv({
      params: Schema.Struct({ bare: Rows, under: Schema.Option(Rows) }),
    })
    const known = Keyed.partial(Rows, [{ id: 'a' }])
    const bare = queryReadiness(
      Arr.any(params.bare, row => Eq.is(row.id, 'b')),
      { params: { bare: known } },
    )
    const under = queryReadiness(
      Arr.any(params.under, row => Eq.is(row.id, 'b')),
      { params: { under: Option.some(known) } },
    )
    expect([bare.ready, under.ready]).toEqual([false, false])
  })

  it('reads options.prepare once even when backed by a flipping getter', () => {
    const expr = Expr.in({ row: QueryRow }, ({ row }) => Ord.gt(row.a, 0))
    let prepareReads = 0
    let prepareCalls = 0
    const readiness = queryReadiness(
      expr,
      {},
      {
        get prepare() {
          prepareReads++
          return () => {
            prepareCalls++
            return Result.succeed('ok')
          }
        },
      },
    )
    expect(prepareReads).toBe(1)
    expect(prepareCalls).toBe(1)
    expect(readiness.ready).toBe(true)
  })
})
