import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import * as Relation from '@doeixd/metakit/relation'
import { relatedSegment } from '../src/node.js'
import { holding, resume } from '../src/graph/resume.js'
import { project } from '../src/graph/slice.js'
import { evalNode } from '../src/ops/eval.js'
import { observedPlanOf } from '../src/transitionObserve.js'
import { prepareObserved } from '../src/transitionObservePrepare.js'
import { decodeWire, isPlainRecord } from '../src/transitionObserveSchema.js'
import { counted } from './support/countedReads.js'
import { holdsText } from './support/text.js'
import { unchecked } from './support/unchecked.js'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.String, qty: Schema.Number }), row => row.id)
const sentinel = 'NEVER_COPY_6ac4'
const State = Schema.Struct({
  lines: Lines,
  limit: Schema.Number,
  price: Schema.Number,
  audit: Schema.Struct({
    stamp: Schema.String,
    secret: Schema.String.annotate({ examples: [sentinel] }),
  }),
  '*': Schema.Number,
})
const start: typeof State.Type = {
  lines: Keyed.make(Lines, [
    { id: 'b', qty: 1 },
    { id: 'a', qty: 3 },
  ]),
  limit: 8,
  price: 3,
  audit: { stamp: 'v1', secret: sentinel },
  '*': 24,
}
const machine = Machine.make({
  state: State,
  transitions: {
    Change: Transition.make({
      state: State,
      input: Schema.Struct({ id: Schema.String, qty: Schema.Number }),
      when: ({ state, input }) => Ord.lte(input.qty, state.limit),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
      ],
      emits: ({ state, input }) => [
        Transition.emit(
          'Changed',
          { stamp: state.audit.stamp, qty: input.qty },
          { when: Ord.gt(input.qty, 0) },
        ),
      ],
    }),
    Reprice: Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.price, Num.add(state.price, 1))],
    }),
    Private: Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.audit.secret, 'open'),
      apply: () => [],
    }),
    Copy: Transition.opaque({
      name: 'copy',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.limit],
      writes: ({ state }) => [state.price],
      run: state => ({ ...state, price: state.limit }),
    }),
    Unknown: Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: () => Expr.opaque({}, () => true),
      apply: () => [],
    }),
  },
})
const { Change, Reprice, Private, Copy, Unknown } = machine.transitions
const policy = Policy.make({
  row: State,
  principal: Schema.Struct({ staff: Schema.Boolean }),
  rules: ({ principal }) => ({
    public: Expr.lit(true),
    staff: Eq.is(principal.staff, true),
  }),
})
const fields = Path.from(State)
const total = Num.mul(
  Arr.sum(fields.lines, line => line.qty),
  fields.price,
)
const grants = [
  ...[fields.lines, fields.limit, fields.price, fields.audit.stamp].map(path => ({
    path,
    rule: policy.rules.public,
  })),
  { path: fields.audit.secret, rule: policy.rules.staff },
]
const page = {
  grants,
  principal: { staff: false },
  policy,
  replies: [{ emit: Change.emits[0]!, answers: [] }],
  bindings: { total, internal: fields.audit.secret },
  messages: [Change],
}

it('closes over mutable operands of affected bindings and reports only the code of that arm', () => {
  const plan = Result.getOrThrow(resume(machine, start, { ...page, messages: [Change, Reprice] }))
  expect(plan.state).toEqual({ lines: start.lines, limit: 8, price: 3, audit: { stamp: 'v1' } })
  const [change, price] = plan.arms
  expect(change!.paths).toContainEqual(['price'])
  expect(change!.affected).toEqual(['total'])
  expect(change!.operators).toEqual(expect.arrayContaining(['ord.lte', 'ord.gt', 'num.mul']))
  expect(change!.operators).not.toContain('num.add')
  expect(change!.folds).toEqual(expect.arrayContaining(['patch', 'sum']))
  expect(price!.operators).toContain('num.add')
  expect(price!.paths).toEqual([['price'], ['lines']])
  expect(evalNode(Path.nodeOf(plan.bindings.total!.expr), { lines: start.lines, price: 5 })).toBe(
    20,
  )
})

it('finds text in Set and Map members, which JSON does not show', () => {
  for (const held of [new Set([sentinel]), new Map([['k', sentinel]]), new Map([[sentinel, 1]])]) {
    expect(JSON.stringify({ held })).not.toContain(sentinel)
    expect(holdsText({ held }, sentinel)).toBe(true)
  }
})

it('specializes only public, stable inputs and leaks no sentinel in the slice, residual or receipt', () => {
  expect(holdsText(Path.nodeOf(total), sentinel)).toBe(true)
  const plan = Result.getOrThrow(resume(machine, start, page))
  expect(Object.keys(plan.bindings)).toEqual(['total'])
  expect(plan.state).toEqual({ lines: start.lines, limit: 8, audit: { stamp: 'v1' } })
  const residual = plan.bindings.total!
  const residualNode = Path.nodeOf(residual.expr)
  expect(evalNode(residualNode, plan.state)).toBe(12)
  expect(residual.receipt.leftAlone.length).toBeGreaterThan(0)
  for (const part of [plan, plan.state, residualNode, residual.receipt])
    expect(holdsText(part, sentinel)).toBe(false)
})

it('refuses a binding specialized under a private value, even inside another term', () => {
  const caption = Expr.when(Ord.gt(fields.price, 0), { then: fields.audit.secret, else: '' })
  const server = Expr.specialize(caption, { audit: { secret: sentinel } })
  expect(holdsText(Path.nodeOf(server.expr), sentinel)).toBe(true)
  const residual = Expr.residualize(caption, { audit: { secret: sentinel } })
  const wrapped = Expr.when(Ord.gt(fields.limit, 0), { then: server.expr, else: '' })
  expect([caption, server.expr, residual, wrapped].map(Expr.isSpecialized)).toEqual([
    false,
    true,
    true,
    true,
  ])
  // A residual that is a part of its input holds no value of the environment, and marks none.
  const pick = Expr.when(Ord.gt(fields.price, 0), { then: fields.limit, else: 0 })
  const branch = Expr.specialize(pick, { price: 3 }).expr
  expect(Path.nodeOf(branch)).toBe(Path.nodeOf(fields.limit))
  expect([pick, branch].map(Expr.isSpecialized)).toEqual([false, false])
  for (const term of [server.expr, residual, wrapped]) {
    // Reprice writes the price, so the term is affected and would ship.
    const planned = () =>
      resume(machine, start, { ...page, messages: [Reprice], bindings: { caption: term } })
    expect(planned).toThrow(/binding "caption" holds a specialized term/)
    expect(() => planned()).not.toThrow(sentinel)
  }
  // The original definition is planned, and refused on its private operand.
  const original = resume(machine, start, {
    ...page,
    messages: [Reprice],
    bindings: { caption },
  })
  expect(Result.isFailure(original) && original.failure.path).toEqual(['audit', 'secret'])
})

it('keeps a relation slot open without embedding the parent Schema in its receipt', () => {
  const items = Relation.make('items', Schema.Struct({ x: Schema.Number }))
  const path = Path.compose(fields, Path.make<typeof start, unknown>([relatedSegment(items.name)]))
  const cost = Num.mul(fields.price, Relation.count(fields, items))
  const plan = Result.getOrThrow(
    resume(machine, start, {
      ...page,
      messages: [Reprice],
      bindings: { cost },
      grants: [...grants, { path, rule: policy.rules.public }],
    }),
  )
  expect(plan.paths).toContainEqual(Path.segmentsOf(path))
  expect(evalNode(Path.nodeOf(plan.bindings.cost!.expr), plan.state)).toEqual(
    evalNode(Path.nodeOf(cost), start),
  )
  expect(holdsText(plan.bindings.cost!, sentinel)).toBe(false)
})

it('refuses a private guard by arm and path, and grants it only for this principal', () => {
  const request = { ...page, messages: [Private] }
  const denied = resume(machine, start, request)
  expect(Result.isFailure(denied) && denied.failure).toMatchObject({
    _tag: 'PrivateOperand',
    arm: 'Private',
    path: ['audit', 'secret'],
  })
  expect(holdsText(denied, sentinel)).toBe(false)
  const literal = resume(machine, start, {
    ...request,
    grants: [{ path: fields['*'], rule: policy.rules.public }],
  })
  expect(Result.isFailure(literal) && literal.failure.path).toEqual(['audit', 'secret'])
  const staff = Result.getOrThrow(
    resume(machine, start, { ...request, principal: { staff: true } }),
  )
  expect(staff.state).toEqual({ audit: { secret: sentinel } })
  expect(() =>
    resume(machine, start, {
      ...request,
      grants: [...grants, { path: fields.audit, rule: policy.rules.public }],
    }),
  ).toThrow(/disjoint/)
})

it('rejects a grant for the root of a narrower Schema', () => {
  const priceOnly = Path.from(Schema.Struct({ price: Schema.Number }))
  expect(() =>
    resume(machine, start, {
      ...page,
      messages: [Private],
      grants: [{ path: priceOnly, rule: policy.rules.public }],
    }),
  ).toThrow(/Schema/)
})

it('checks authorization before a binding can turn a private operand into a literal', () => {
  const caption = Expr.when(Ord.gt(total, 0), { then: fields.audit.secret, else: '' })
  const unsafe = Expr.specialize(caption, { audit: { secret: sentinel } })
  expect(evalNode(Path.nodeOf(unsafe.expr), { lines: start.lines, price: 3 })).toBe(sentinel)
  expect(Expr.reads(unsafe.expr)).not.toEqual(Expr.reads(caption))
  const denied = resume(machine, start, {
    ...page,
    bindings: { caption },
  })
  expect(Result.isFailure(denied) && denied.failure.path).toEqual(['audit', 'secret'])
})

it('uses declared opaque reads and requires whole-state permission for unknown reads', () => {
  const options = { ...page, bindings: {}, messages: [Copy] }
  const copy = Result.getOrThrow(resume(machine, start, options))
  expect(copy.state).toEqual({ limit: 8, price: 3 })
  expect(copy.arms[0]!.opaque).toEqual(['copy:price'])
  const denied = resume(machine, start, { ...page, messages: [Unknown] })
  expect(Result.isFailure(denied) && denied.failure.path).toEqual([])
  const full = Result.getOrThrow(
    resume(machine, start, {
      ...page,
      messages: [Unknown],
      grants: [{ path: fields, rule: policy.rules.public }],
    }),
  )
  expect(full.state).toStrictEqual(start)
})

const step = (arm: unknown, state: unknown, input: unknown) => {
  if (!Transition.isTransition(arm)) throw new Error('expected a transition')
  return Machine.stepObserved(arm, state, input)
}

it('covers every keyed walk and resumes every suffix with the same outcomes and writes', () => {
  // Excess is counted by full path at every cut and summed, so one more unit at any cut shows.
  let excess = 0
  let cuts = 0
  let accepted = 0
  let changed = 0
  let refused = 0
  let emitted = 0
  const inputs = [
    { id: 'a', qty: 3 },
    { id: 'b', qty: 0 },
    { id: 'missing', qty: 4 },
    { id: 'a', qty: 9 },
    { id: 'b', qty: 5 },
    { id: 'a', qty: NaN },
    { id: 'a\u0000', qty: 1 },
    { id: 'a', qty: Number.MIN_SAFE_INTEGER },
  ]
  for (const first of inputs)
    for (const second of inputs) {
      const walk = [first, second]
      let state = start
      for (let cut = 0; cut <= walk.length; cut++) {
        const plan = Result.getOrThrow(resume(machine, state, page))
        const wire = JSON.parse(JSON.stringify(prepareObserved(plan.state, 'carried')))
        let local = Machine.applyObserved(decodeWire(wire), [], { plan: observedPlanOf(State) })
        expect(isPlainRecord(local) && Keyed.isKeyed(local.lines)).toBe(true)
        let full = state
        const reads = new Set<string>()
        for (const input of walk.slice(cut)) {
          // Probe a separate step so copying or inspecting its result can't inflate the read set.
          // Its fields sit behind counting proxies (a getter is refused unread), on a step with no
          // whole check (W12 item 66), so only evaluation's reads are counted.
          Machine.stepObserved(
            unchecked(Change),
            counted(
              {
                ...full,
                audit: counted({ ...full.audit }, { stamp: 'audit.stamp' }, reads),
              },
              { lines: 'lines', limit: 'limit' },
              reads,
            ),
            input,
          )
          const expected = Machine.stepObserved(Change, full, input)
          // The page holds a projection, which is no value of State: it steps bound to the
          // projection's own Schema, which the Written stage checks.
          const actual = step(holding(Change, plan), local, input)
          if (Result.isFailure(expected)) {
            refused++
            expect(Result.isFailure(actual) && actual.failure.why).toEqual(expected.failure.why)
            continue
          }
          accepted++
          expect(plan.arms.map(arm => arm.name)).toContain(Change.name)
          const result = Result.getOrThrow(actual)
          changed += result.writes.length
          emitted += result.emitted.length
          expect(result.writes).toEqual(expected.success.writes)
          expect(result.emitted).toEqual(expected.success.emitted)
          full = expected.success.state
          local = result.state
          expect(local).toEqual(project(full, plan.paths))
          expect(evalNode(Path.nodeOf(plan.bindings.total!.expr), local)).toEqual(
            evalNode(Path.nodeOf(total), full),
          )
        }
        const unread = plan.paths.map(path => path.join('.')).filter(path => !reads.has(path))
        // A refused Change reads limit and stops, leaving the held list and the emit's stamp
        // unread. With no steps left, limit is unread too.
        const allowed = ['lines', 'audit.stamp', ...(cut === walk.length ? ['limit'] : [])]
        expect(allowed).toEqual(expect.arrayContaining(unread))
        excess += unread.length
        cuts++
        if (cut < walk.length) {
          const next = Machine.stepObserved(Change, state, walk[cut]!)
          if (Result.isSuccess(next)) state = next.success.state
        }
      }
    }
  expect(Math.min(accepted, changed, refused, emitted)).toBeGreaterThan(0)
  // A ceiling on the sum over every cut, so one more unit at any cut shows: the units the
  // comment above allows, 260 unread over the 192 cuts as measured.
  expect(cuts).toBe(192)
  expect(excess).toBeLessThanOrEqual(260)
})
