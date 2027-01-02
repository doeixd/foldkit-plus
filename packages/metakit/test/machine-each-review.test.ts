/**
 * Reader-review regression tests and widened seeded property comparison for
 * `Machine.each` (`docs/design/metakit/probes/review-machine-each-2026-12-06.md`).
 *
 * Every test holds placed transitions to the rule: stepping a transition placed
 * by `Machine.each` gives the exact state (including `Keyed`, `Set`, `Option`,
 * own-property presence and `Schema.is(Outer)`), refusal (`why._tag`, answer,
 * target/place, reason/detail), emitted records and observed writes that
 * stepping the child directly on its row and writing it back gives.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Ord, Path, Rec, Sets, Transition } from '../src/index.js'
import * as Key from '../src/key.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import type { Refused } from '../src/transitionStep.js'

const opaqueTerms = (transition: {
  readonly when: Expr.Expr<never, unknown>
  readonly writes: ReadonlyArray<{ readonly value: Expr.Expr<never, unknown> }>
  readonly emits: ReadonlyArray<{
    readonly fields: ReadonlyArray<readonly [string, Node.Node]>
    readonly when: Option.Option<Node.Node>
  }>
}): ReadonlyArray<string> => {
  const found: Array<string> = []
  const visit = (node: Node.Node): void =>
    Node.$match(node, {
      Lit: () => undefined,
      Path: () => undefined,
      Call: ({ args }) => args.forEach(visit),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        cases.forEach(([, arm]) => visit(arm))
        Option.map(otherwise, visit)
      },
      Rows: rows => Node.rowsBody(rows).forEach(visit),
      Opaque: ({ name }) => {
        found.push(name)
      },
    })
  visit(Path.nodeOf(transition.when))
  transition.writes.forEach(write => visit(Path.nodeOf(write.value)))
  for (const entry of transition.emits) {
    entry.fields.forEach(([, node]) => visit(node))
    Option.map(entry.when, visit)
  }
  return found
}

const MAX = Number.MAX_SAFE_INTEGER

/** Strict equality distinguishing `Keyed`, `Set`, `Option`, plain `Array`, own properties and `-0`. */
const strictDiff = (expected: unknown, actual: unknown, at = '$'): ReadonlyArray<string> => {
  if (Object.is(expected, actual)) return []
  if (
    typeof expected !== typeof actual ||
    expected === null ||
    actual === null ||
    typeof expected !== 'object'
  ) {
    return [`${at}: expected ${String(expected)}, got ${String(actual)}`]
  }
  const eKeyed = Keyed.isKeyed(expected)
  const aKeyed = Keyed.isKeyed(actual)
  if (eKeyed !== aKeyed) {
    return [`${at}: Keyed mismatch (expected ${eKeyed}, got ${aKeyed})`]
  }
  if (eKeyed && aKeyed) {
    if (expected.keyField !== actual.keyField) {
      return [`${at}: Keyed.keyField expected ${expected.keyField}, got ${actual.keyField}`]
    }
    return strictDiff(Keyed.toArray(expected), Keyed.toArray(actual), `${at}.toArray()`)
  }
  const eSet = expected instanceof Set
  const aSet = actual instanceof Set
  if (eSet !== aSet) {
    return [`${at}: Set mismatch (expected ${eSet}, got ${aSet})`]
  }
  if (eSet && aSet) {
    if (expected.size !== actual.size) {
      return [`${at}: Set size expected ${expected.size}, got ${actual.size}`]
    }
    for (const item of expected) {
      if (!actual.has(item)) return [`${at}: Set missing ${String(item)}`]
    }
    return []
  }
  const eOpt = Option.isOption(expected)
  const aOpt = Option.isOption(actual)
  if (eOpt !== aOpt) {
    return [`${at}: Option mismatch (expected ${eOpt}, got ${aOpt})`]
  }
  if (eOpt && aOpt) {
    if (Option.isNone(expected) && Option.isNone(actual)) return []
    if (Option.isSome(expected) && Option.isSome(actual)) {
      return strictDiff(expected.value, actual.value, `${at}.value`)
    }
    return [`${at}: Option expected ${String(expected)}, got ${String(actual)}`]
  }
  const eArr = Array.isArray(expected)
  const aArr = Array.isArray(actual)
  if (eArr !== aArr) return [`${at}: Array mismatch`]
  if (eArr && aArr) {
    if (expected.length !== actual.length) {
      return [`${at}: length expected ${expected.length}, got ${actual.length}`]
    }
    const diffs: Array<string> = []
    for (let i = 0; i < expected.length; i++) {
      diffs.push(...strictDiff(expected[i], actual[i], `${at}[${i}]`))
      if (diffs.length >= 4) break
    }
    return diffs
  }
  const eRec = expected as Readonly<Record<string, unknown>>
  const aRec = actual as Readonly<Record<string, unknown>>
  const keys = new Set([...Object.keys(eRec), ...Object.keys(aRec)])
  const diffs: Array<string> = []
  for (const k of keys) {
    const hasE = Object.hasOwn(eRec, k)
    const hasA = Object.hasOwn(aRec, k)
    if (hasE !== hasA) {
      diffs.push(`${at}.${k}: own-property expected ${hasE}, got ${hasA}`)
    } else {
      diffs.push(...strictDiff(eRec[k], aRec[k], `${at}.${k}`))
    }
    if (diffs.length >= 4) break
  }
  return diffs
}

/** Exact refusal parity between child and placed steps. */
const refusalDiffs = (child: Refused, placed: Refused): ReadonlyArray<string> => {
  if (child.why._tag !== placed.why._tag) {
    return [`refusal tag: child=${child.why._tag}, placed=${placed.why._tag}`]
  }
  const cw = child.why
  const pw = placed.why
  if (cw._tag === 'Guard' && pw._tag === 'Guard') {
    return cw.answer === pw.answer ? [] : [`Guard.answer: child=${cw.answer}, placed=${pw.answer}`]
  }
  if (cw._tag === 'GuardRefused' && pw._tag === 'GuardRefused') {
    const diffs: Array<string> = []
    if (cw.refusal.reason !== pw.refusal.reason) {
      diffs.push(`GuardRefused.reason: child=${cw.refusal.reason}, placed=${pw.refusal.reason}`)
    }
    if (cw.refusal.at !== pw.refusal.at) {
      diffs.push(`GuardRefused.at: child=${cw.refusal.at}, placed=${pw.refusal.at}`)
    }
    return diffs
  }
  if (cw._tag === 'Evaluation' && pw._tag === 'Evaluation') {
    const diffs: Array<string> = []
    if (cw.refusal.reason !== pw.refusal.reason) {
      diffs.push(`Evaluation.reason: child=${cw.refusal.reason}, placed=${pw.refusal.reason}`)
    }
    if (cw.refusal.at !== pw.refusal.at) {
      diffs.push(`Evaluation.at: child=${cw.refusal.at}, placed=${pw.refusal.at}`)
    }
    return diffs
  }
  if (cw._tag === 'Unwritable' && pw._tag === 'Unwritable') {
    const diffs: Array<string> = []
    if (cw.target.join('.') !== pw.target.join('.')) {
      diffs.push(`Unwritable.target: child=${cw.target.join('.')}, placed=${pw.target.join('.')}`)
    }
    if (cw.detail !== pw.detail) {
      diffs.push(`Unwritable.detail: child=${cw.detail}, placed=${pw.detail}`)
    }
    return diffs
  }
  return []
}

/** Assert that stepping `placed` matches stepping `child` on its row and writing it back. */
const assertAgrees = <Outer, Row, KeyField extends string, ChildInput, PlacedInput, Emit>(opts: {
  readonly label: string
  readonly child: Transition.Transition<Row, ChildInput, Emit, Transition.NoSupplied>
  readonly placed: Transition.Transition<Outer, PlacedInput, Emit, Transition.NoSupplied>
  readonly outerState: Outer
  readonly getList: (s: Outer) => Keyed.Keyed<Row, KeyField>
  readonly rowKey: Row[KeyField & keyof Row]
  readonly childInput: ChildInput
  readonly placedInput: PlacedInput
  readonly outerAdmits?: (s: unknown) => boolean
  readonly checkIdentity?: boolean
}): void => {
  const {
    label,
    child,
    placed,
    outerState,
    getList,
    rowKey,
    childInput,
    placedInput,
    outerAdmits,
    checkIdentity = true,
  } = opts
  const list = getList(outerState)
  const found = Keyed.get(list, rowKey)
  expect(Option.isSome(found), `${label}: row ${String(rowKey)} present`).toBe(true)
  const row = Option.getOrThrow(found)
  const own = Transition.step(child, row, childInput)
  const lifted = Transition.step(placed, outerState, placedInput)

  if (Result.isFailure(own)) {
    expect(Result.isFailure(lifted), `${label}: placed should refuse like child`).toBe(true)
    if (Result.isFailure(lifted)) {
      expect(refusalDiffs(own.failure, lifted.failure), label).toEqual([])
    }
    return
  }

  expect(Result.isSuccess(lifted), `${label}: placed should succeed like child`).toBe(true)
  if (Result.isFailure(lifted)) return

  const afterList = getList(lifted.success.state)
  expect(Keyed.isKeyed(afterList), `${label}: list remains Keyed`).toBe(true)
  const rowIndex = Option.getOrThrow(Keyed.indexOf(list, rowKey))
  const expectedList = list.setAt(rowIndex, own.success.state)
  expect(Node.isRefusal(expectedList), `${label}: setAt succeeds`).toBe(false)
  if (!Node.isRefusal(expectedList)) {
    expect(strictDiff(expectedList, afterList, `${label}.list`), label).toEqual([])
  }
  expect(
    strictDiff(own.success.emitted, lifted.success.emitted, `${label}.emitted`),
    label,
  ).toEqual([])
  if (checkIdentity) {
    const childNoop = Object.is(own.success.state, row)
    const placedNoop = Object.is(lifted.success.state, outerState)
    expect(placedNoop, `${label}: no-op identity`).toBe(childNoop)
  }
  if (outerAdmits !== undefined) {
    expect(outerAdmits(lifted.success.state), `${label}: Schema.is(Outer)`).toBe(true)
  }
  const obs = Machine.stepObserved(placed, outerState, placedInput)
  expect(Result.isSuccess(obs), `${label}: stepObserved succeeds`).toBe(true)
  if (Result.isSuccess(obs)) {
    if (checkIdentity && Object.is(own.success.state, row)) {
      expect(obs.success.writes, `${label}: 0 observed writes on no-op`).toEqual([])
    }
    const replayed = Machine.applyObserved(outerState, obs.success.writes)
    expect(strictDiff(lifted.success.state, replayed, `${label}.replay`), label).toEqual([])
  }
}

describe('H1: whole-state child writes (target: [])', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    n: Schema.Number,
    label: Schema.String,
    opt: Schema.optionalKey(Schema.Int),
  })
  const Rows = Arr.keyed(Row, each => each.id)
  const Outer = Schema.Struct({ rows: Rows })
  const admits = Schema.is(Outer)

  it('2a: applies whole-row Rec.make write with no opaque term, emits, and updates state', () => {
    const ReplaceWhole = Transition.make({
      state: Row,
      input: Schema.Struct({ n: Schema.Int, label: Schema.String }),
      apply: ({ state, input }) => [
        Transition.set(state, Rec.make(Row, { id: state.id, n: input.n, label: input.label })),
      ],
      emits: ({ state, input }) => [Transition.emit('Replaced', { oldN: state.n, newN: input.n })],
    })
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({ state: Row, transitions: { ReplaceWhole } }),
    ).transitions.ReplaceWhole
    expect(opaqueTerms(placed)).toEqual([])
    assertAgrees({
      label: '2a-replace',
      child: ReplaceWhole,
      placed,
      outerState: { rows: Keyed.make(Rows, [{ id: 'a', n: 1, label: 'old', opt: 5 }]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { n: 99, label: 'new' },
      placedInput: { id: 'a', n: 99, label: 'new' },
      outerAdmits: admits,
    })
  })

  it('2b: applies opaque whole-row write (writes: state => [state])', () => {
    const OpaqueWhole = Transition.opaque({
      name: 'OpaqueWhole',
      state: Row,
      input: Schema.Struct({ n: Schema.Int }),
      reads: ({ state }) => [state.id, state.label],
      writes: ({ state }) => [state],
      run: (s, i) => ({ id: s.id, n: i.n, label: s.label }),
    })
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({ state: Row, transitions: { OpaqueWhole } }),
    ).transitions.OpaqueWhole
    assertAgrees({
      label: '2b-opaque-whole',
      child: OpaqueWhole,
      placed,
      outerState: { rows: Keyed.make(Rows, [{ id: 'a', n: 1, label: 'keep', opt: 3 }]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { n: 42 },
      placedInput: { id: 'a', n: 42 },
      outerAdmits: admits,
    })
  })

  it.each(['a whole row', 'a place below the top'] as const)(
    'steps a row by a fold whose source no reader sees into, writing %s',
    where => {
      const Box = Schema.Struct({ n: Schema.Int, note: Schema.optionalKey(Schema.String) })
      const Boxed = Schema.Struct({
        id: Schema.String,
        n: Schema.Int,
        box: Box,
      })
      const Boxes = Arr.keyed(Boxed, each => each.id)
      const BoxState = Schema.Struct({ rows: Boxes })
      const Fill = Transition.make({
        state: Boxed,
        input: Schema.Struct({}),
        apply: ({ state }) => {
          const seen = Expr.opaque({ name: 'seen', reads: [state.id, state.n, state.box] }, env => [
            { ...env.state, n: 7, box: { n: 7 } },
          ])
          return where === 'a whole row'
            ? [
                Transition.set(
                  state,
                  Opt.getOrElse(
                    Arr.find(seen, each => Ord.gt(each.n, 0)),
                    state,
                  ),
                ),
              ]
            : [
                Transition.set(
                  state.box.n,
                  Arr.sum(seen, each => each.n),
                ),
              ]
        },
      })
      assertAgrees({
        label: `opaque-source-${where}`,
        child: Fill,
        placed: Machine.each(
          Path.from(BoxState).rows,
          Machine.make({ state: Boxed, transitions: { Fill } }),
        ).transitions.Fill,
        outerState: { rows: Keyed.make(Boxes, [{ id: 'a', n: 1, box: { n: 1, note: 'keep' } }]) },
        getList: s => s.rows,
        rowKey: 'a',
        childInput: {},
        placedInput: { id: 'a' },
        outerAdmits: Schema.is(BoxState),
      })
    },
  )

  it('3f: propagates Evaluation refusal from whole-row write RHS instead of succeeding', () => {
    const ReplaceOverflow = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state,
          Rec.make(Row, { id: state.id, n: Num.add(state.n, 1), label: state.label }),
        ),
      ],
    })
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({ state: Row, transitions: { ReplaceOverflow } }),
    ).transitions.ReplaceOverflow
    assertAgrees({
      label: '3f-overflow',
      child: ReplaceOverflow,
      placed,
      outerState: { rows: Keyed.make(Rows, [{ id: 'a', n: MAX, label: 'x' }]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
      outerAdmits: admits,
    })
  })

  it('applies non-Rec.make whole-row write from input on struct without optionalKey, and refuses it when row has optionalKey', () => {
    const PlainRow = Schema.Struct({ id: Schema.String, n: Schema.Int })
    const PlainRows = Arr.keyed(PlainRow, each => each.id)
    const PlainOuter = Schema.Struct({ rows: PlainRows })
    const SetFromInput = Transition.make({
      state: PlainRow,
      input: Schema.Struct({ next: PlainRow }),
      apply: ({ state, input }) => [Transition.set(state, input.next)],
    })
    const placed = Machine.each(
      Path.from(PlainOuter).rows,
      Machine.make({ state: PlainRow, transitions: { SetFromInput } }),
    ).transitions.SetFromInput
    expect(opaqueTerms(placed)).toEqual([])
    assertAgrees({
      label: 'whole-from-input',
      child: SetFromInput,
      placed,
      outerState: { rows: Keyed.make(PlainRows, [{ id: 'a', n: 1 }]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { next: { id: 'a', n: 7 } },
      placedInput: { id: 'a', next: { id: 'a', n: 7 } },
      outerAdmits: Schema.is(PlainOuter),
    })

    const SetOptFromInput = Transition.make({
      state: Row,
      input: Schema.Struct({ next: Row }),
      apply: ({ state, input }) => [Transition.set(state, input.next)],
    })
    expect(() =>
      Machine.each(
        Path.from(Outer).rows,
        Machine.make({ state: Row, transitions: { SetOptFromInput } }),
      ),
    ).toThrow(/SetOptFromInput.*optional key/)
  })
})

describe('H2: unwritable child writes below top and refusal precedence', () => {
  const Step = Schema.Union([
    Schema.TaggedStruct('A', { a: Schema.Int }),
    Schema.TaggedStruct('B', { b: Schema.Int }),
  ])
  const Row = Schema.Struct({
    id: Schema.String,
    n: Schema.Number,
    meta: Schema.NullOr(Schema.Struct({ note: Schema.String, count: Schema.Int })),
    step: Step,
  })
  type Row = typeof Row.Type
  const Rows = Arr.keyed(Row, each => each.id)
  const Outer = Schema.Struct({ rows: Rows })
  const admits = Schema.is(Outer)
  const mkRow = (over: Partial<Row> & { readonly id: string }): Row => ({
    n: 1,
    meta: { note: 'hi', count: 0 },
    step: { _tag: 'A', a: 1 },
    ...over,
  })

  it('1a & 1h: write under null meta answers Unwritable for both non-opaque and opaque writes', () => {
    const WriteMeta = Transition.make({
      state: Row,
      input: Schema.Struct({ note: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.meta.note, input.note)],
    })
    const WriteMetaOpaque = Transition.make({
      state: Row,
      input: Schema.Struct({ note: Schema.String }),
      apply: ({ state, input }) => [
        Transition.set(
          state.meta.note,
          Expr.opaque({ name: 'echo', reads: [input.note] }, env => env.input.note),
        ),
      ],
    })
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({ state: Row, transitions: { WriteMeta, WriteMetaOpaque } }),
    ).transitions
    expect(opaqueTerms(placed.WriteMeta)).toEqual([])
    for (const [label, child, tr] of [
      ['1a-non-opaque', WriteMeta, placed.WriteMeta],
      ['1h-opaque', WriteMetaOpaque, placed.WriteMetaOpaque],
    ] as const) {
      assertAgrees({
        label,
        child,
        placed: tr,
        outerState: { rows: Keyed.make(Rows, [mkRow({ id: 'a', meta: null })]) },
        getList: s => s.rows,
        rowKey: 'a',
        childInput: { note: 'x' },
        placedInput: { id: 'a', note: 'x' },
        outerAdmits: admits,
      })
    }
  })

  it('1b, 1c, 1d: wrong-variant field write and tag write match child Unwritable exact target/detail', () => {
    const WriteA = Transition.make({
      state: Row,
      input: Schema.Struct({ a: Schema.Int }),
      apply: ({ input }) => [
        Transition.set(
          // @ts-expect-error deliberate untyped variant path to test write-time Unwritable parity
          Path.make<Transition.TransitionEnv<Row, { readonly a: number }>, number>([
            'state',
            'step',
            'a',
          ]),
          input.a,
        ),
      ],
    })
    const WriteTag = Transition.make({
      state: Row,
      input: Schema.Struct({ tag: Schema.String }),
      apply: ({ input }) => [
        Transition.set(
          // @ts-expect-error deliberate untyped tag path to test write-time Unwritable parity
          Path.make<Transition.TransitionEnv<Row, { readonly tag: string }>, string>([
            'state',
            'step',
            '_tag',
          ]),
          input.tag,
        ),
      ],
    })
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({ state: Row, transitions: { WriteA, WriteTag } }),
    ).transitions
    expect(opaqueTerms(placed.WriteA)).toEqual([])
    expect(opaqueTerms(placed.WriteTag)).toEqual([])

    const stateB = { rows: Keyed.make(Rows, [mkRow({ id: 'a', step: { _tag: 'B', b: 2 } })]) }
    assertAgrees({
      label: '1b-wrong-variant',
      child: WriteA,
      placed: placed.WriteA,
      outerState: stateB,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { a: 9 },
      placedInput: { id: 'a', a: 9 },
    })
    assertAgrees({
      label: '1c-tag-change',
      child: WriteTag,
      placed: placed.WriteTag,
      outerState: stateB,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { tag: 'A' },
      placedInput: { id: 'a', tag: 'A' },
    })
    assertAgrees({
      label: '1d-tag-same',
      child: WriteTag,
      placed: placed.WriteTag,
      outerState: stateB,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { tag: 'B' },
      placedInput: { id: 'a', tag: 'B' },
      checkIdentity: false, // M1: rec.make allocates a fresh record on no-op below top
    })
  })

  it('1e, 1f, 1g & variant-overflow: refusal precedence (Guard before Evaluation before Unwritable)', () => {
    const WriteTagRefusingRhs = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      when: ({ state }) => Ord.gt(state.n, 10),
      apply: ({ state }) => [
        Transition.set(
          // @ts-expect-error deliberate untyped tag path to test refusal precedence
          Path.make<Transition.TransitionEnv<Row, {}>, string>(['state', 'step', '_tag']),
          Expr.when(Ord.gt(Num.add(state.n, MAX), 0), { then: 'A', else: 'B' }),
        ),
      ],
    })
    const WriteMetaOverflow = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.meta.count, Num.add(state.n, 1))],
    })
    const WriteVariantOverflow = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          // @ts-expect-error deliberate untyped variant path to test Evaluation-before-Unwritable
          Path.make<Transition.TransitionEnv<Row, {}>, number>(['state', 'step', 'a']),
          Num.add(state.n, 1),
        ),
      ],
    })
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({
        state: Row,
        transitions: { WriteTagRefusingRhs, WriteMetaOverflow, WriteVariantOverflow },
      }),
    ).transitions

    // 1e: guard false -> Guard(false), never evaluates tag-write RHS
    assertAgrees({
      label: '1e-guard-false',
      child: WriteTagRefusingRhs,
      placed: placed.WriteTagRefusingRhs,
      outerState: { rows: Keyed.make(Rows, [mkRow({ id: 'a', n: 1 })]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
    })
    // 1f: guard true -> Evaluation(unsafe-integer), NOT GuardRefused
    assertAgrees({
      label: '1f-guard-true-overflow',
      child: WriteTagRefusingRhs,
      placed: placed.WriteTagRefusingRhs,
      outerState: { rows: Keyed.make(Rows, [mkRow({ id: 'a', n: 20 })]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
    })
    // 1g: guard true, meta null, RHS overflows -> Evaluation beats Unwritable
    assertAgrees({
      label: '1g-null-meta-overflow',
      child: WriteMetaOverflow,
      placed: placed.WriteMetaOverflow,
      outerState: { rows: Keyed.make(Rows, [mkRow({ id: 'a', n: MAX, meta: null })]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
    })
    // Wrong variant + RHS overflows -> Evaluation beats Unwritable
    assertAgrees({
      label: 'wrong-variant-overflow',
      child: WriteVariantOverflow,
      placed: placed.WriteVariantOverflow,
      outerState: {
        rows: Keyed.make(Rows, [mkRow({ id: 'a', n: MAX, step: { _tag: 'B', b: 2 } })]),
      },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
    })
  })

  it('2f-4: write under null meta inside Machine.states parent returns Unwritable', () => {
    const Item = Schema.Struct({
      id: Schema.String,
      meta: Schema.NullOr(Schema.Struct({ note: Schema.String })),
    })
    const Items = Arr.keyed(Item, each => each.id)
    const Note = Transition.make({
      state: Item,
      input: Schema.Struct({ note: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.meta.note, input.note)],
    })
    const ItemMachine = Machine.make({ state: Item, transitions: { Note } })
    const Parent = Machine.make({
      states: Machine.states({
        Open: { items: Machine.each(Items, ItemMachine) },
        Closed: {},
      }),
      start: ({ state }) => state.Open(),
    })
    const openState = Parent.states.Open({
      items: Keyed.make(Items, [{ id: 'i2', meta: null }]),
    })
    const childRes = Transition.step(Note, { id: 'i2', meta: null }, { note: 'x' })
    const placedRes = Machine.dispatch(Parent, openState, {
      _tag: 'Note',
      input: { id: 'i2', note: 'x' },
    })
    expect(Result.isFailure(childRes) && Result.isFailure(placedRes)).toBe(true)
    if (Result.isFailure(childRes) && Result.isFailure(placedRes)) {
      expect(refusalDiffs(childRes.failure, placedRes.failure)).toEqual([])
    }
  })
})

describe('H3: declared sets (Sets.of) in child transitions', () => {
  const TagSet = Sets.of(Schema.String)
  const Meta = Schema.Struct({ note: Schema.String, tags: TagSet })
  const Row = Schema.Struct({
    id: Schema.String,
    tags: TagSet,
    optTags: Schema.Option(TagSet),
    meta: Meta,
    n: Schema.Int,
  })
  const Rows = Arr.keyed(Row, each => each.id)
  const Outer = Schema.Struct({ rows: Rows })
  const admits = Schema.is(Outer)

  const AddTag = Transition.make({
    state: Row,
    input: Schema.Struct({ tag: Schema.String }),
    apply: ({ state, input }) => [Transition.include(state.tags, input.tag)],
  })
  const SetTags = Transition.make({
    state: Row,
    input: Schema.Struct({ tags: Schema.Array(Schema.String) }),
    apply: ({ state, input }) => [Transition.set(state.tags, input.tags)],
  })
  const SetOptTags = Transition.make({
    state: Row,
    input: Schema.Struct({ tags: Schema.NullOr(Schema.Array(Schema.String)) }),
    apply: ({ state, input }) => [Transition.set(state.optTags, input.tags)],
  })
  const WriteNote = Transition.make({
    state: Row,
    input: Schema.Struct({ note: Schema.String }),
    apply: ({ state, input }) => [Transition.set(state.meta.note, input.note)],
  })
  const AddMetaTag = Transition.make({
    state: Row,
    input: Schema.Struct({ tag: Schema.String }),
    apply: ({ state, input }) => [Transition.include(state.meta.tags, input.tag)],
  })
  const placed = Machine.each(
    Path.from(Outer).rows,
    Machine.make({
      state: Row,
      transitions: { AddTag, SetTags, SetOptTags, WriteNote, AddMetaTag },
    }),
  ).transitions

  const baseState = () => ({
    rows: Keyed.make(Rows, [
      {
        id: 'a',
        tags: new Set(['x']),
        optTags: Option.some(new Set(['o1'])),
        meta: { note: 'old', tags: new Set(['t1']) },
        n: 1,
      },
    ]),
  })

  it('3a-1, 3a-2, 3a-3: top-level Sets.of include, no-op identity, and deduplicating set', () => {
    expect(opaqueTerms(placed.AddTag)).toEqual([])
    assertAgrees({
      label: '3a-1-include-new',
      child: AddTag,
      placed: placed.AddTag,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { tag: 'y' },
      placedInput: { id: 'a', tag: 'y' },
      outerAdmits: admits,
    })
    assertAgrees({
      label: '3a-2-include-noop',
      child: AddTag,
      placed: placed.AddTag,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { tag: 'x' },
      placedInput: { id: 'a', tag: 'x' },
      outerAdmits: admits,
    })
    assertAgrees({
      label: '3a-3-set-dedup',
      child: SetTags,
      placed: placed.SetTags,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { tags: ['b', 'a', 'b'] },
      placedInput: { id: 'a', tags: ['b', 'a', 'b'] },
      outerAdmits: admits,
    })
    assertAgrees({
      label: 'opt-set-noop',
      child: SetOptTags,
      placed: placed.SetOptTags,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { tags: ['o1'] },
      placedInput: { id: 'a', tags: ['o1'] },
      outerAdmits: admits,
    })
    assertAgrees({
      label: 'opt-set-change',
      child: SetOptTags,
      placed: placed.SetOptTags,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { tags: ['o2', 'o2'] },
      placedInput: { id: 'a', tags: ['o2', 'o2'] },
      outerAdmits: admits,
    })
  })

  it('3b-1, 3b-2: Sets.of inside nested struct stays a Set on sibling write and Transition.include', () => {
    assertAgrees({
      label: '3b-1-sibling',
      child: WriteNote,
      placed: placed.WriteNote,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { note: 'new' },
      placedInput: { id: 'a', note: 'new' },
      outerAdmits: admits,
    })
    assertAgrees({
      label: '3b-2-include-nested',
      child: AddMetaTag,
      placed: placed.AddMetaTag,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { tag: 't2' },
      placedInput: { id: 'a', tag: 't2' },
      outerAdmits: admits,
    })
  })
})

describe('H4 & M3: keyed lists inside rows (NullOr, nested struct, union variant, insert/append)', () => {
  const Part = Schema.Struct({ pid: Schema.String, q: Schema.Int })
  const Parts = Arr.keyed(Part, each => each.pid)
  const Box = Schema.Struct({ note: Schema.String, parts: Parts })
  const Row = Schema.Struct({
    id: Schema.String,
    maybeParts: Schema.NullOr(Parts),
    box: Box,
  })
  const Rows = Arr.keyed(Row, each => each.id)
  const Outer = Schema.Struct({ rows: Rows })
  const admits = Schema.is(Outer)

  const SetMaybeParts = Transition.make({
    state: Row,
    input: Schema.Struct({ parts: Schema.Array(Part) }),
    apply: ({ state, input }) => [Transition.set(state.maybeParts, input.parts)],
  })
  const SetBoxWhole = Transition.make({
    state: Row,
    input: Schema.Struct({ note: Schema.String, parts: Schema.Array(Part) }),
    apply: ({ state, input }) => [
      Transition.set(state.box, Rec.make(Box, { note: input.note, parts: input.parts })),
    ],
  })
  const InsertBoxPart = Transition.make({
    state: Row,
    input: Schema.Struct({ pid: Schema.String, q: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.insert(state.box.parts, { pid: input.pid, q: input.q }),
    ],
  })
  const AppendBoxPart = Transition.make({
    state: Row,
    input: Schema.Struct({ pid: Schema.String, q: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.append(state.box.parts, { pid: input.pid, q: input.q }),
    ],
  })
  const MoveBoxPart = Transition.make({
    state: Row,
    input: Schema.Struct({ pid: Schema.String, to: Schema.Int }),
    apply: ({ state, input }) => [Transition.move(state.box.parts, input.pid, input.to)],
  })
  const SetBoxParts = Transition.make({
    state: Row,
    input: Schema.Struct({ parts: Schema.Array(Part) }),
    apply: ({ state, input }) => [Transition.set(state.box.parts, input.parts)],
  })

  const baseState = () => ({
    rows: Keyed.make(Rows, [
      {
        id: 'a',
        maybeParts: null,
        box: {
          note: 'old',
          parts: Keyed.make(Parts, [
            { pid: 'p1', q: 1 },
            { pid: 'p2', q: 2 },
          ]),
        },
      },
    ]),
  })

  it('3c-1..3c-4: holds Keyed and refuses duplicates on NullOr(Keyed) and Keyed inside written struct', () => {
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({ state: Row, transitions: { SetMaybeParts, SetBoxWhole } }),
    ).transitions
    expect(opaqueTerms(placed.SetMaybeParts)).toEqual([])
    expect(opaqueTerms(placed.SetBoxWhole)).toEqual([])
    assertAgrees({
      label: '3c-1-null-to-keyed',
      child: SetMaybeParts,
      placed: placed.SetMaybeParts,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { parts: [{ pid: 'p1', q: 1 }] },
      placedInput: { id: 'a', parts: [{ pid: 'p1', q: 1 }] },
      outerAdmits: admits,
    })
    assertAgrees({
      label: '3c-2-null-to-keyed-dup',
      child: SetMaybeParts,
      placed: placed.SetMaybeParts,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {
        parts: [
          { pid: 'p1', q: 1 },
          { pid: 'p1', q: 2 },
        ],
      },
      placedInput: {
        id: 'a',
        parts: [
          { pid: 'p1', q: 1 },
          { pid: 'p1', q: 2 },
        ],
      },
      outerAdmits: admits,
    })
    assertAgrees({
      label: '3c-3-struct-keyed',
      child: SetBoxWhole,
      placed: placed.SetBoxWhole,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { note: 'new', parts: [{ pid: 'p9', q: 5 }] },
      placedInput: { id: 'a', note: 'new', parts: [{ pid: 'p9', q: 5 }] },
      outerAdmits: admits,
    })
    assertAgrees({
      label: '3c-4-struct-keyed-dup',
      child: SetBoxWhole,
      placed: placed.SetBoxWhole,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {
        note: 'new',
        parts: [
          { pid: 'p9', q: 5 },
          { pid: 'p9', q: 6 },
        ],
      },
      placedInput: {
        id: 'a',
        note: 'new',
        parts: [
          { pid: 'p9', q: 5 },
          { pid: 'p9', q: 6 },
        ],
      },
      outerAdmits: admits,
    })
  })

  it('3c-8, 3c-9 (M3): insert, append, move and set on keyed list below row top stay Keyed', () => {
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({
        state: Row,
        transitions: { InsertBoxPart, AppendBoxPart, MoveBoxPart, SetBoxParts },
      }),
    ).transitions
    assertAgrees({
      label: '3c-8-insert',
      child: InsertBoxPart,
      placed: placed.InsertBoxPart,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { pid: 'p3', q: 3 },
      placedInput: { id: 'a', pid: 'p3', q: 3 },
      outerAdmits: admits,
    })
    assertAgrees({
      label: '3c-9-append',
      child: AppendBoxPart,
      placed: placed.AppendBoxPart,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { pid: 'p3', q: 3 },
      placedInput: { id: 'a', pid: 'p3', q: 3 },
      outerAdmits: admits,
    })
    assertAgrees({
      label: 'move-below-top',
      child: MoveBoxPart,
      placed: placed.MoveBoxPart,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { pid: 'p2', to: 0 },
      placedInput: { id: 'a', pid: 'p2', to: 0 },
      outerAdmits: admits,
    })
    assertAgrees({
      label: 'set-below-top',
      child: SetBoxParts,
      placed: placed.SetBoxParts,
      outerState: baseState(),
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { parts: [{ pid: 'p7', q: 7 }] },
      placedInput: { id: 'a', parts: [{ pid: 'p7', q: 7 }] },
      outerAdmits: admits,
    })
  })

  it('3i-1: Machine.states child in row.sub entering variant with Keyed holds it as Keyed', () => {
    const SubItem = Schema.Struct({ sid: Schema.String })
    const SubItems = Arr.keyed(SubItem, each => each.sid)
    const SubMachine = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { items: SubItems },
      }),
      transitions: ({ state, on }) => ({
        Activate: on(Schema.Struct({ items: Schema.Array(SubItem) }))
          .from(state.Idle)
          .to(state.Active, ({ input }) => ({ items: input.items })),
      }),
    })
    const SubRow = Schema.Struct({ id: Schema.String, sub: SubMachine.stateSchema })
    const SubRows = Arr.keyed(SubRow, each => each.id)
    const SubOuter = Schema.Struct({ rows: SubRows })
    const SubRowMachine = Machine.make({
      state: SubRow,
      transitions: Machine.lift(Path.from(SubRow).sub, SubMachine).transitions,
    })
    const placedActivate = Machine.each(Path.from(SubOuter).rows, SubRowMachine).transitions
      .Activate
    assertAgrees({
      label: '3i-1-states-sub-keyed',
      child: SubRowMachine.transitions.Activate,
      placed: placedActivate,
      outerState: { rows: Keyed.make(SubRows, [{ id: 'r1', sub: { _tag: 'Idle' } }]) },
      getList: s => s.rows,
      rowKey: 'r1',
      childInput: { items: [{ sid: 's1' }] },
      placedInput: { id: 'r1', items: [{ sid: 's1' }] },
      outerAdmits: Schema.is(SubOuter),
    })
  })
})

describe('H5 & H6: nested same-named keys and child input field sharing the key name', () => {
  it('4b (H5): alternating keys id -> code -> id keep outer and inner id independently addressable', () => {
    const Leaf = Schema.Struct({ id: Schema.String, v: Schema.Int })
    const Leaves = Arr.keyed(Leaf, each => each.id)
    const LeafM = Machine.make({
      state: Leaf,
      transitions: {
        Bump: Transition.make({
          state: Leaf,
          input: Schema.Struct({ by: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.v, Num.add(state.v, input.by))],
        }),
      },
    })
    const Mid = Schema.Struct({ code: Schema.String, leaves: Leaves })
    const Mids = Arr.keyed(Mid, each => each.code)
    const MidM = Machine.make({
      state: Mid,
      transitions: Machine.each(Path.from(Mid).leaves, LeafM).transitions,
    })
    const Top = Schema.Struct({ id: Schema.String, mids: Mids })
    const Tops = Arr.keyed(Top, each => each.id)
    const TopM = Machine.make({
      state: Top,
      transitions: Machine.each(Path.from(Top).mids, MidM).transitions,
    })
    const Root = Schema.Struct({ tops: Tops })
    const placed = Machine.each(Path.from(Root).tops, TopM).transitions.Bump

    const state = {
      tops: Keyed.make(Tops, [
        {
          id: 'outer-1',
          mids: Keyed.make(Mids, [
            {
              code: 'c1',
              leaves: Keyed.make(Leaves, [
                { id: 'inner-2', v: 10 },
                { id: 'outer-1', v: 99 },
              ]),
            },
          ]),
        },
      ]),
    }
    const stepped = Result.getOrThrow(
      Transition.step(placed, state, {
        id: 'outer-1',
        input: { code: 'c1', id: 'inner-2', by: 5 },
      }),
    )
    const leaves = Keyed.toArray(
      Option.getOrThrow(
        Keyed.get(Option.getOrThrow(Keyed.get(stepped.state.tops, 'outer-1')).mids, 'c1'),
      ).leaves,
    )
    expect(leaves).toEqual([
      { id: 'inner-2', v: 15 },
      { id: 'outer-1', v: 99 },
    ])
    const obs = Result.getOrThrow(
      Machine.stepObserved(placed, state, {
        id: 'outer-1',
        input: { code: 'c1', id: 'inner-2', by: 5 },
      }),
    )
    expect(strictDiff(stepped.state, Machine.applyObserved(state, obs.writes))).toEqual([])
  })

  it('4c (H5): each(id) -> lift -> each(id) keeps both ids independently addressable', () => {
    const Leaf = Schema.Struct({ id: Schema.String, v: Schema.Int })
    const Leaves = Arr.keyed(Leaf, each => each.id)
    const LeafM = Machine.make({
      state: Leaf,
      transitions: {
        Bump: Transition.make({
          state: Leaf,
          input: Schema.Struct({ by: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.v, Num.add(state.v, input.by))],
        }),
      },
    })
    const InnerBox = Schema.Struct({ leaves: Leaves })
    const InnerBoxM = Machine.make({
      state: InnerBox,
      transitions: Machine.each(Path.from(InnerBox).leaves, LeafM).transitions,
    })
    const OuterRow = Schema.Struct({ id: Schema.String, box: InnerBox })
    const OuterRows = Arr.keyed(OuterRow, each => each.id)
    const OuterRowM = Machine.make({
      state: OuterRow,
      transitions: Machine.lift(Path.from(OuterRow).box, InnerBoxM).transitions,
    })
    const Root = Schema.Struct({ rows: OuterRows })
    const placed = Machine.each(Path.from(Root).rows, OuterRowM).transitions.Bump

    const state = {
      rows: Keyed.make(OuterRows, [
        {
          id: 'row-1',
          box: {
            leaves: Keyed.make(Leaves, [
              { id: 'leaf-2', v: 10 },
              { id: 'row-1', v: 99 },
            ]),
          },
        },
      ]),
    }
    const stepped = Result.getOrThrow(
      Transition.step(placed, state, { id: 'row-1', input: { id: 'leaf-2', by: 3 } }),
    )
    const leaves = Keyed.toArray(
      Option.getOrThrow(Keyed.get(stepped.state.rows, 'row-1')).box.leaves,
    )
    expect(leaves).toEqual([
      { id: 'leaf-2', v: 13 },
      { id: 'row-1', v: 99 },
    ])
  })

  it('4d-1 & 4d-2 (H6): child input field sharing key name nests under input preserving type and field checks', () => {
    const Row = Schema.Struct({ id: Schema.String, targetNum: Schema.Int, label: Schema.String })
    const Rows = Arr.keyed(Row, each => each.id)
    const Outer = Schema.Struct({ rows: Rows })
    const SetTarget = Transition.make({
      state: Row,
      input: Schema.Struct({ id: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.targetNum, Num.add(input.id, 1))],
    })
    const TouchChecked = Transition.make({
      state: Row,
      input: Schema.Struct({ id: Schema.String.pipe(Schema.check(Schema.isMinLength(3))) }),
      apply: ({ state, input }) => [Transition.set(state.label, input.id)],
    })
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({ state: Row, transitions: { SetTarget, TouchChecked } }),
    ).transitions

    // 4d-1: Row.id is string, child input.id is Int — both addressable!
    assertAgrees({
      label: '4d-1-different-type',
      child: SetTarget,
      placed: placed.SetTarget,
      outerState: { rows: Keyed.make(Rows, [{ id: 'row-a', targetNum: 0, label: '' }]) },
      getList: s => s.rows,
      rowKey: 'row-a',
      childInput: { id: 5 },
      placedInput: { id: 'row-a', input: { id: 5 } },
      outerAdmits: Schema.is(Outer),
    })

    // 4d-2: child input.id has isMinLength(3); short 'a' refused with Input, 'abc' accepted!
    assertAgrees({
      label: '4d-2-check-refused',
      child: TouchChecked,
      placed: placed.TouchChecked,
      outerState: { rows: Keyed.make(Rows, [{ id: 'a', targetNum: 0, label: '' }]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { id: 'a' },
      placedInput: { id: 'a', input: { id: 'a' } },
    })
    assertAgrees({
      label: '4d-2-check-accepted',
      child: TouchChecked,
      placed: placed.TouchChecked,
      outerState: { rows: Keyed.make(Rows, [{ id: 'a', targetNum: 0, label: '' }]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { id: 'abc' },
      placedInput: { id: 'a', input: { id: 'abc' } },
      outerAdmits: Schema.is(Outer),
    })
  })
})

describe('H7: optionalKey written below row top refused at definition', () => {
  it('3d-1: refuses non-opaque write to optionalKey below top', () => {
    const MetaOpt = Schema.Struct({
      note: Schema.String,
      opt: Schema.optionalKey(Schema.Number),
    })
    const Row = Schema.Struct({ id: Schema.String, meta: MetaOpt })
    const Rows = Arr.keyed(Row, each => each.id)
    const Outer = Schema.Struct({ rows: Rows })
    const CopyOpt = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.meta.opt, state.meta.opt)],
    })
    expect(() =>
      Machine.each(Path.from(Outer).rows, Machine.make({ state: Row, transitions: { CopyOpt } })),
    ).toThrow(/CopyOpt.*optional key "meta\.opt"/)
  })

  it('6b-2: refuses non-opaque write to optionalKey(Option(Int)) below top', () => {
    const Meta = Schema.Struct({
      note: Schema.String,
      x: Schema.optionalKey(Schema.Option(Schema.Int)),
    })
    const Row = Schema.Struct({ id: Schema.String, meta: Meta })
    const Rows = Arr.keyed(Row, each => each.id)
    const Outer = Schema.Struct({ rows: Rows })
    const SetX = Transition.make({
      state: Row,
      input: Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
      apply: ({ state, input }) => [Transition.set(state.meta.x, input.v)],
    })
    expect(() =>
      Machine.each(Path.from(Outer).rows, Machine.make({ state: Row, transitions: { SetX } })),
    ).toThrow(/SetX.*optional key "meta\.x"/)
  })
})

describe('H8: duplicate keys on plain arrays refused cleanly', () => {
  const Row = Schema.Struct({ id: Schema.String, n: Schema.Number })
  const Rows = Arr.keyed(Row, each => each.id)
  const Outer = Schema.Struct({ rows: Rows })
  const GuardedBump = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    when: ({ state }) => Ord.gt(Num.add(state.n, 1), 5),
    apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 10))],
    emits: ({ state }) => [Transition.emit('Bumped', { oldN: state.n })],
  })
  const placed = Machine.each(
    Path.from(Outer).rows,
    Machine.make({ state: Row, transitions: { GuardedBump } }),
  ).transitions.GuardedBump

  it.each([
    [
      '5a-1: row 0 guard false, row 1 guard true',
      [
        { id: 'a', n: 0 },
        { id: 'a', n: 10 },
      ],
    ],
    [
      '5a-2: row 0 guard refuses, row 1 guard true',
      [
        { id: 'a', n: MAX },
        { id: 'a', n: 10 },
      ],
    ],
    [
      '5a-3: both rows pass guard',
      [
        { id: 'a', n: 10 },
        { id: 'a', n: 20 },
      ],
    ],
  ] as const)(
    '%s: the step rejects the state and the guard rejects the duplicate key',
    (_label, dupRows) => {
      // @ts-expect-error deliberate runtime plain array with duplicate keys
      const state: typeof Outer.Type = { rows: dupRows }
      const input = { id: 'a' }
      const res = Transition.step(placed, state, input)
      expect(Result.isFailure(res) && res.failure.why._tag).toBe('State')
      // Row 291 stops the step before the guard can inspect either matching row.
      expect(Expr.evalResult(placed.when, { state, input, supplied: {} })).toMatchObject({
        failure: {
          reason: 'duplicate-key',
          at: 'keyed',
          detail: 'two rows would hold the key "a" on field "id"',
        },
      })
    },
  )
})

describe('H9: non-boolean and null child guards', () => {
  const Row = Schema.Struct({
    id: Schema.String,
    n: Schema.Number,
    meta: Schema.NullOr(Schema.Struct({ note: Schema.String, count: Schema.Int })),
  })
  type Row = typeof Row.Type
  const Rows = Arr.keyed(Row, each => each.id)
  const Outer = Schema.Struct({ rows: Rows })
  const admits = Schema.is(Outer)

  const GuardNull = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    when: ({ state }) => Ord.gt(state.meta.count, 0),
    apply: ({ state }) => [Transition.set(state.n, 2)],
  })
  const GuardIfNull = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    when: ({ state }) => Expr.when(Ord.gt(state.meta.count, 0), { then: true, else: false }),
    apply: ({ state }) => [Transition.set(state.n, 2)],
  })
  const GuardNonBool = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    when: () => Path.make<Transition.TransitionEnv<Row, {}>, boolean>(['state', 'n']),
    apply: ({ state }) => [Transition.set(state.n, 2)],
  })
  const GuardNonBoolNested = Transition.make({
    state: Row,
    input: Schema.Struct({ note: Schema.String }),
    when: () =>
      Path.make<Transition.TransitionEnv<Row, { readonly note: string }>, boolean>(['state', 'n']),
    apply: ({ state, input }) => [Transition.set(state.meta.note, input.note)],
  })
  const placed = Machine.each(
    Path.from(Outer).rows,
    Machine.make({
      state: Row,
      transitions: { GuardNull, GuardIfNull, GuardNonBool, GuardNonBoolNested },
    }),
  ).transitions

  it('1i & 1p: null-returning guard answers Guard(answer=null)', () => {
    const state = { rows: Keyed.make(Rows, [{ id: 'a', n: 1, meta: null }]) }
    assertAgrees({
      label: '1i-guard-null',
      child: GuardNull,
      placed: placed.GuardNull,
      outerState: state,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
      outerAdmits: admits,
    })
    assertAgrees({
      label: '1p-guard-if-null',
      child: GuardIfNull,
      placed: placed.GuardIfNull,
      outerState: state,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
      outerAdmits: admits,
    })
  })

  it('1n & 1o: non-boolean guard answers GuardRefused(ill-typed @ transition guard)', () => {
    const state = {
      rows: Keyed.make(Rows, [{ id: 'a', n: 1, meta: { note: 'hi', count: 0 } }]),
    }
    assertAgrees({
      label: '1n-non-bool',
      child: GuardNonBool,
      placed: placed.GuardNonBool,
      outerState: state,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
    })
    assertAgrees({
      label: '1o-non-bool-nested',
      child: GuardNonBoolNested,
      placed: placed.GuardNonBoolNested,
      outerState: state,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { note: 'x' },
      placedInput: { id: 'a', note: 'x' },
    })
  })
})

describe('M2 (single-state), M4 (opaque input), M5 (diverging union sub-structs), L3 (Key.by)', () => {
  it('2c (M2): single-state Machine.states child is accepted by Machine.each', () => {
    const SingleState = Machine.make({
      states: Machine.states({
        Active: { id: Schema.String, qty: Schema.Int },
      }),
      transitions: ({ state, from }) => ({
        Bump: from(state.Active).to(state.Active, ({ state: s }) => ({
          qty: Num.add(s.qty, 1),
        })),
      }),
    })
    const Rows = Arr.keyed(SingleState.stateSchema, each => each.id)
    const Outer = Schema.Struct({ rows: Rows })
    const placed = Machine.each(Path.from(Outer).rows, SingleState).transitions.Bump
    assertAgrees({
      label: '2c-single-state',
      child: SingleState.transitions.Bump,
      placed,
      outerState: { rows: Keyed.make(Rows, [{ _tag: 'Active', id: 'a', qty: 1 }]) },
      getList: s => s.rows,
      rowKey: 'a',
      childInput: {},
      placedInput: { id: 'a' },
      outerAdmits: Schema.is(Outer),
    })
  })

  it('5e-1 & 5e-2 (M4): Transition.opaque child and input-only opaque emit see only child input keys', () => {
    const Row = Schema.Struct({
      id: Schema.String,
      keysSeen: Schema.String,
      meta: Schema.Struct({ m: Schema.Number, opt: Schema.optionalKey(Schema.Number) }),
    })
    const Rows = Arr.keyed(Row, each => each.id)
    const Outer = Schema.Struct({ rows: Rows })
    const InspectInput = Transition.opaque({
      name: 'InspectInput',
      state: Row,
      input: Schema.Struct({ v: Schema.Int }),
      reads: ({ input }) => [input.v],
      writes: ({ state }) => [state.keysSeen],
      run: (s, i) => ({ ...s, keysSeen: Object.keys(i).sort().join(',') }),
      emits: ({ input }) => [
        Transition.emit('Seen', {
          keys: Expr.opaque({ name: 'inputKeys', reads: [input.v] }, env =>
            Object.keys(env.input).sort().join(','),
          ),
        }),
      ],
    })
    const DeleteNestedOpt = Transition.opaque({
      name: 'DeleteNestedOpt',
      state: Row,
      input: Schema.Struct({ v: Schema.Int }),
      reads: ({ input }) => [input.v],
      writes: ({ state }) => [state.meta.opt, state.keysSeen],
      run: (s, i) => {
        const { opt: _drop, ...metaRest } = s.meta
        return {
          ...s,
          keysSeen: Object.keys(i).sort().join(','),
          meta: i.v >= 0 ? { ...metaRest, opt: i.v } : metaRest,
        }
      },
    })
    const placed = Machine.each(
      Path.from(Outer).rows,
      Machine.make({ state: Row, transitions: { InspectInput, DeleteNestedOpt } }),
    ).transitions
    const state = { rows: Keyed.make(Rows, [{ id: 'a', keysSeen: '', meta: { m: 1, opt: 9 } }]) }
    assertAgrees({
      label: '5e-1-opaque-top',
      child: InspectInput,
      placed: placed.InspectInput,
      outerState: state,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { v: 1 },
      placedInput: { id: 'a', v: 1 },
      outerAdmits: Schema.is(Outer),
    })
    assertAgrees({
      label: '5e-2-opaque-nested',
      child: DeleteNestedOpt,
      placed: placed.DeleteNestedOpt,
      outerState: state,
      getList: s => s.rows,
      rowKey: 'a',
      childInput: { v: -1 },
      placedInput: { id: 'a', v: -1 },
      outerAdmits: Schema.is(Outer),
    })
  })

  it('3g (M5): refuses write below union shared field whose variants have differing sub-structs', () => {
    const StepDiff = Schema.Union([
      Schema.TaggedStruct('A', { meta: Schema.Struct({ x: Schema.Int }) }),
      Schema.TaggedStruct('B', { meta: Schema.Struct({ y: Schema.Int }) }),
    ])
    const Row = Schema.Struct({ id: Schema.String, step: StepDiff })
    const Rows = Arr.keyed(Row, each => each.id)
    const Outer = Schema.Struct({ rows: Rows })
    const WriteStepMetaX = Transition.make({
      state: Row,
      input: Schema.Struct({ x: Schema.Int }),
      apply: ({ input }) => [
        Transition.set(
          // @ts-expect-error deliberate untyped path through diverging union sub-structs
          Path.make<Transition.TransitionEnv<typeof Row.Type, { readonly x: number }>, number>([
            'state',
            'step',
            'meta',
            'x',
          ]),
          input.x,
        ),
      ],
    })
    expect(() =>
      Machine.each(
        Path.from(Outer).rows,
        Machine.make({ state: Row, transitions: { WriteStepMetaX } }),
      ),
    ).toThrow(/WriteStepMetaX/)
  })

  it('4h (L3): refuses Key.by structured key with a dedicated message without leaking JSON key ID', () => {
    const CompRow = Schema.Struct({ a: Schema.Int, b: Schema.Int, v: Schema.Int })
    const CompRows = Arr.keyed(
      CompRow,
      Key.by(each => [each.a, each.b]),
    )
    const CompOuter = Schema.Struct({ rows: CompRows })
    const Bump = Transition.make({
      state: CompRow,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.v, Num.add(state.v, 1))],
    })
    const CompMachine = Machine.make({ state: CompRow, transitions: { Bump } })
    // @ts-expect-error structured Key.by list is rejected by Machine.each both statically and at runtime
    expect(() => Machine.each(Path.from(CompOuter).rows, CompMachine)).toThrow(/Key\.by/)
    // @ts-expect-error structured Key.by list is rejected by Machine.each both statically and at runtime
    expect(() => Machine.each(Path.from(CompOuter).rows, CompMachine)).not.toThrow(/\{"tuple"/)
    expect(() => Machine.each(CompRows, CompMachine)).toThrow(/Key\.by/)
  })
})

describe('seeded property comparison: child stepped on its row vs Machine.each', () => {
  const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const pick = <A>(rand: () => number, xs: ReadonlyArray<A>): A =>
    xs[Math.floor(rand() * xs.length)]!

  it('agrees across 1,200 seeded steps over whole-state writes, Sets.of, nested Keyed, nullable/variant writes, and null/non-bool guards', () => {
    const TagSet = Sets.of(Schema.String)
    const Part = Schema.Struct({ pid: Schema.String, q: Schema.Int })
    const Parts = Arr.keyed(Part, each => each.pid)
    const Box = Schema.Struct({ note: Schema.String, parts: Parts })
    const Step = Schema.Union([
      Schema.TaggedStruct('A', { a: Schema.Int }),
      Schema.TaggedStruct('B', { b: Schema.Int }),
    ])
    const InputRecord = Schema.Struct({ note: Schema.String, count: Schema.Int })
    const Row = Schema.Struct({
      id: Schema.String,
      n: Schema.Number,
      tags: TagSet,
      maybeParts: Schema.NullOr(Parts),
      box: Box,
      meta: Schema.NullOr(InputRecord),
      step: Step,
      lastInput: Schema.NullOr(InputRecord),
    })
    type Row = typeof Row.Type
    const Rows = Arr.keyed(Row, each => each.id)
    const Outer = Schema.Struct({ rows: Rows })
    const admits = Schema.is(Outer)

    const Child = Machine.make({
      state: Row,
      transitions: {
        // Whole-state Rec.make write
        ReplaceWhole: Transition.make({
          state: Row,
          input: Schema.Struct({ delta: Schema.Int }),
          when: ({ state }) => Ord.gte(state.n, 0),
          apply: ({ state, input }) => [
            Transition.set(
              state,
              Rec.make(Row, {
                id: state.id,
                n: Num.add(state.n, input.delta),
                tags: state.tags,
                maybeParts: state.maybeParts,
                box: state.box,
                meta: state.meta,
                step: state.step,
                lastInput: state.lastInput,
              }),
            ),
          ],
          emits: ({ state, input }) => [Transition.emit('Whole', { n: state.n, d: input.delta })],
        }),
        // Declared set write
        IncludeTag: Transition.make({
          state: Row,
          input: Schema.Struct({ tag: Schema.String }),
          apply: ({ state, input }) => [Transition.include(state.tags, input.tag)],
        }),
        // NullOr(Keyed) write
        SetMaybeParts: Transition.make({
          state: Row,
          input: Schema.Struct({ parts: Schema.Array(Part) }),
          apply: ({ state, input }) => [Transition.set(state.maybeParts, input.parts)],
        }),
        // Nested Keyed insert below row top
        InsertPart: Transition.make({
          state: Row,
          input: Schema.Struct({ pid: Schema.String, q: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.insert(state.box.parts, { pid: input.pid, q: input.q }),
          ],
        }),
        // Nullable sub-struct write with overflowing RHS possibility
        BumpMeta: Transition.make({
          state: Row,
          input: Schema.Struct({ note: Schema.String }),
          apply: ({ state, input }) => [
            Transition.set(state.meta.note, input.note),
            Transition.set(state.meta.count, Num.add(state.n, 1)),
          ],
        }),
        // Variant write (may be Unwritable or Evaluation)
        SetVariantA: Transition.make({
          state: Row,
          input: Schema.Struct({ a: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(
              // @ts-expect-error deliberate untyped variant path for property test
              Path.make<Transition.TransitionEnv<Row, { readonly a: number }>, number>([
                'state',
                'step',
                'a',
              ]),
              Num.add(state.n, input.a),
            ),
          ],
        }),
        // Guard that can evaluate to null
        GuardedMeta: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          when: ({ state }) => Ord.gt(state.meta.count, 0),
          apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
        }),
        // Non-boolean guard
        NonBoolGuard: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          when: () => Path.make<Transition.TransitionEnv<Row, {}>, boolean>(['state', 'n']),
          apply: ({ state }) => [Transition.set(state.n, 0)],
        }),
        // Child input sharing key field name (H6)
        KeyedChildInput: Transition.make({
          state: Row,
          input: Schema.Struct({ id: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(input.id, 1))],
        }),
        // Opaque child inspecting input keys (M4)
        OpaqueKeys: Transition.opaque({
          name: 'OpaqueKeys',
          state: Row,
          input: Schema.Struct({ tag: Schema.String }),
          reads: ({ input }) => [input.tag],
          writes: ({ state }) => [state.tags],
          run: (s, i) => ({
            ...s,
            tags: new Set([...s.tags, `${i.tag}:${Object.keys(i).sort().join(',')}`]),
          }),
        }),
        // H3: child reading input whole in write and emit
        SaveInputWhole: Transition.make({
          state: Row,
          input: InputRecord,
          apply: ({ state, input }) => [Transition.set(state.lastInput, input)],
          emits: ({ input }) => [Transition.emit('SavedInput', { payload: input })],
        }),
        // H5 part 1: nullable sub-struct write paired with an emit that may overflow
        MetaWithEmit: Transition.make({
          state: Row,
          input: Schema.Struct({ note: Schema.String }),
          apply: ({ state, input }) => [Transition.set(state.meta.note, input.note)],
          emits: ({ state }) => [Transition.emit('MetaBumped', { next: Num.add(state.n, 1) })],
        }),
        // H5 part 2: multi-write in reverse Schema property order (count before note)
        ReverseMetaOrder: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [
            Transition.set(state.meta.count, Num.add(state.n, 1)),
            Transition.set(
              state.meta.note,
              Expr.when(Ord.gt(Num.div(1, state.n, { onZero: 'refuse', rounding: 'floor' }), 0), {
                then: 'pos',
                else: 'nonpos',
              }),
            ),
          ],
        }),
      },
    })
    const placed = Machine.each(Path.from(Outer).rows, Child).transitions

    const rand = seeded(20261206)
    const ids = ['a', 'b', 'c'] as const
    const nums = [-1, 0, 1, 5, MAX] as const
    const tagChoices = ['x', 'y', 'z'] as const
    const partLists = [
      [{ pid: 'p1', q: 1 }],
      [
        { pid: 'p1', q: 1 },
        { pid: 'p1', q: 2 },
      ],
      [],
    ] as const

    const makeRow = (id: string): Row => ({
      id,
      n: pick(rand, nums),
      tags: new Set(rand() < 0.5 ? ['x'] : ['x', 'y']),
      maybeParts: rand() < 0.5 ? null : Keyed.make(Parts, [{ pid: 'p0', q: 0 }]),
      box: {
        note: pick(rand, ['old', 'new']),
        parts: Keyed.make(Parts, [{ pid: 'p1', q: 1 }]),
      },
      meta: rand() < 0.4 ? null : { note: pick(rand, ['old', 'new']), count: pick(rand, [0, 2]) },
      step: rand() < 0.5 ? { _tag: 'A', a: 1 } : { _tag: 'B', b: 2 },
      lastInput: null,
    })

    let cases = 0
    for (let i = 0; i < 120; i++) {
      const state = { rows: Keyed.make(Rows, ids.map(makeRow)) }
      const id = pick(rand, ids)
      const delta = pick(rand, [0, 1, 2])
      const tag = pick(rand, tagChoices)
      const parts = [...pick(rand, partLists)]
      const note = pick(rand, ['old', 'new'])
      const pid = pick(rand, ['p1', 'p2'])

      assertAgrees({
        label: `s${i}-ReplaceWhole`,
        child: Child.transitions.ReplaceWhole,
        placed: placed.ReplaceWhole,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { delta },
        placedInput: { id, delta },
        outerAdmits: admits,
        checkIdentity: false,
      })
      assertAgrees({
        label: `s${i}-IncludeTag`,
        child: Child.transitions.IncludeTag,
        placed: placed.IncludeTag,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { tag },
        placedInput: { id, tag },
        outerAdmits: admits,
      })
      assertAgrees({
        label: `s${i}-SetMaybeParts`,
        child: Child.transitions.SetMaybeParts,
        placed: placed.SetMaybeParts,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { parts },
        placedInput: { id, parts },
        outerAdmits: admits,
      })
      assertAgrees({
        label: `s${i}-InsertPart`,
        child: Child.transitions.InsertPart,
        placed: placed.InsertPart,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { pid, q: 3 },
        placedInput: { id, pid, q: 3 },
        outerAdmits: admits,
        checkIdentity: false,
      })
      assertAgrees({
        label: `s${i}-BumpMeta`,
        child: Child.transitions.BumpMeta,
        placed: placed.BumpMeta,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { note },
        placedInput: { id, note },
        outerAdmits: admits,
        checkIdentity: false,
      })
      assertAgrees({
        label: `s${i}-SetVariantA`,
        child: Child.transitions.SetVariantA,
        placed: placed.SetVariantA,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { a: 2 },
        placedInput: { id, a: 2 },
        outerAdmits: admits,
        checkIdentity: false,
      })
      assertAgrees({
        label: `s${i}-GuardedMeta`,
        child: Child.transitions.GuardedMeta,
        placed: placed.GuardedMeta,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: {},
        placedInput: { id },
        outerAdmits: admits,
      })
      assertAgrees({
        label: `s${i}-NonBoolGuard`,
        child: Child.transitions.NonBoolGuard,
        placed: placed.NonBoolGuard,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: {},
        placedInput: { id },
      })
      assertAgrees({
        label: `s${i}-KeyedChildInput`,
        child: Child.transitions.KeyedChildInput,
        placed: placed.KeyedChildInput,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { id: 4 },
        placedInput: { id, input: { id: 4 } },
        outerAdmits: admits,
      })
      assertAgrees({
        label: `s${i}-OpaqueKeys`,
        child: Child.transitions.OpaqueKeys,
        placed: placed.OpaqueKeys,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { tag },
        placedInput: { id, tag },
        outerAdmits: admits,
      })
      assertAgrees({
        label: `s${i}-SaveInputWhole`,
        child: Child.transitions.SaveInputWhole,
        placed: placed.SaveInputWhole,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { note, count: delta },
        placedInput: { id, note, count: delta },
        outerAdmits: admits,
      })
      assertAgrees({
        label: `s${i}-MetaWithEmit`,
        child: Child.transitions.MetaWithEmit,
        placed: placed.MetaWithEmit,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: { note },
        placedInput: { id, note },
        outerAdmits: admits,
        checkIdentity: false,
      })
      assertAgrees({
        label: `s${i}-ReverseMetaOrder`,
        child: Child.transitions.ReverseMetaOrder,
        placed: placed.ReverseMetaOrder,
        outerState: state,
        getList: s => s.rows,
        rowKey: id,
        childInput: {},
        placedInput: { id },
        outerAdmits: admits,
        checkIdentity: false,
      })
      cases += 13
    }
    expect(cases).toBe(1560)
    // About 2.7 s on a workstation; CI's unit shard ran it past the 5 s default (run 50380326368).
  }, 30_000)

  it('seeded nested colliding-key Machine.each agrees on writeChecks RHS and emit refusal order (H4, H5)', () => {
    const Phase = Schema.Union([
      Schema.TaggedStruct('A', { x: Schema.Int }),
      Schema.TaggedStruct('B', { y: Schema.Int }),
    ])
    const Item = Schema.Struct({
      id: Schema.String,
      n: Schema.Number,
      phase: Phase,
    })
    const Items = Arr.keyed(Item, each => each.id)
    const Group = Schema.Struct({ id: Schema.String, items: Items })
    const Groups = Arr.keyed(Group, each => each.id)
    const Root = Schema.Struct({ groups: Groups })

    const KeepTag = Transition.make({
      state: Item,
      input: Schema.Struct({ tag: Schema.Literals(['A', 'B']) }),
      apply: ({ input }) => [
        Transition.set(
          // @ts-expect-error deliberate untyped tag path for nested colliding-key test
          Path.make<
            Transition.TransitionEnv<typeof Item.Type, { readonly tag: 'A' | 'B' }>,
            string
          >(['state', 'phase', '_tag']),
          input.tag,
        ),
      ],
      emits: ({ state }) => [Transition.emit('Tagged', { next: Num.add(state.n, 1) })],
    })
    const itemM = Machine.make({ state: Item, transitions: { KeepTag } })
    const groupM = Machine.compose({
      state: Group,
      transitions: {},
      children: { I: Machine.each(Path.from(Group).items, itemM) },
    })
    const rootM = Machine.compose({
      state: Root,
      transitions: {},
      children: { G: Machine.each(Path.from(Root).groups, groupM) },
    })

    const rand = seeded(20261207)
    for (let i = 0; i < 40; i++) {
      const item: typeof Item.Type = {
        id: 'i1',
        n: pick(rand, [0, 1, MAX]),
        phase: rand() < 0.5 ? { _tag: 'A', x: 1 } : { _tag: 'B', y: 2 },
      }
      const tag = pick(rand, ['A', 'B'] as const)
      const root0 = {
        groups: Keyed.make(Groups, [{ id: 'g1', items: Keyed.make(Items, [item]) }]),
      }
      const direct = Transition.step(KeepTag, item, { tag })
      const nested = Machine.dispatch(rootM, root0, {
        _tag: 'GIKeepTag',
        input: { id: 'g1', input: { id: 'i1', tag } },
      })
      expect(Result.isSuccess(nested), `nested-${i}`).toBe(Result.isSuccess(direct))
      if (Result.isFailure(direct) && Result.isFailure(nested)) {
        expect(refusalDiffs(direct.failure, nested.failure), `nested-${i}`).toEqual([])
      }
    }
  })

  it('seeded Machine.each agrees on holdWrite vs writeChecks refusal order and opaque Option.none()/undefined (second pass H4, H5)', () => {
    const SubRow = Schema.Struct({ k: Schema.String })
    const SubItems = Arr.keyed(SubRow, r => r.k)
    const Row = Schema.Struct({
      id: Schema.String,
      subItems: SubItems,
      meta: Schema.NullOr(Schema.Struct({ count: Schema.Int })),
      note: Schema.optionalKey(Schema.Option(Schema.String)),
      opt: Schema.optional(Schema.String),
    })
    const Items = Arr.keyed(Row, r => r.id)
    const Outer = Schema.Struct({ items: Items })
    const admitsOuter = Schema.is(Outer)

    const Child = Machine.make({
      state: Row,
      transitions: {
        HoldThenMeta: Transition.make({
          state: Row,
          input: Schema.Struct({ dup: Schema.Boolean, count: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(
              state.subItems,
              Expr.when(input.dup, {
                then: [{ k: 'dup' }, { k: 'dup' }],
                else: [{ k: 'a' }],
              }),
            ),
            Transition.set(
              Path.compose(state, Path.make<typeof Row.Type, number>(['meta', 'count'])),
              input.count,
            ),
          ],
        }),
        MetaThenHold: Transition.make({
          state: Row,
          input: Schema.Struct({ dup: Schema.Boolean, count: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(
              Path.compose(state, Path.make<typeof Row.Type, number>(['meta', 'count'])),
              input.count,
            ),
            Transition.set(
              state.subItems,
              Expr.when(input.dup, {
                then: [{ k: 'dup' }, { k: 'dup' }],
                else: [{ k: 'a' }],
              }),
            ),
          ],
        }),
        OpaqueEdit: Transition.opaque({
          name: 'OpaqueEdit',
          state: Row,
          input: Schema.Struct({
            noteMode: Schema.Literals(['omit', 'none', 'some']),
            optMode: Schema.Literals(['omit', 'undef', 'val']),
          }),
          reads: ({ state }) => [state],
          writes: ({ state }) => [state],
          run: (state, input) => {
            const { note: _n, opt: _o, ...base } = state
            return {
              ...base,
              ...(input.noteMode === 'omit'
                ? {}
                : { note: input.noteMode === 'none' ? Option.none() : Option.some('hi') }),
              ...(input.optMode === 'omit'
                ? {}
                : { opt: input.optMode === 'undef' ? undefined : 'v' }),
            }
          },
        }),
      },
    })
    const placed = Machine.each(Path.from(Outer).items, Child).transitions
    const rand = seeded(20261208)
    let cases = 0
    for (let i = 0; i < 60; i++) {
      const noteInit = pick(rand, ['omit', 'none', 'some'] as const)
      const optInit = pick(rand, ['omit', 'undef', 'val'] as const)
      const row: typeof Row.Type = {
        id: 'r1',
        subItems: Keyed.make(SubItems, rand() < 0.5 ? [] : [{ k: 'a' }]),
        meta: rand() < 0.5 ? null : { count: 0 },
        ...(noteInit === 'omit'
          ? {}
          : { note: noteInit === 'none' ? Option.none() : Option.some('old') }),
        ...(optInit === 'omit' ? {} : { opt: optInit === 'undef' ? undefined : 'old' }),
      }
      const outerState: typeof Outer.Type = { items: Keyed.make(Items, [row]) }
      const dup = rand() < 0.5
      const count = pick(rand, [0, 1])
      assertAgrees({
        label: `h4-hold-then-meta-${i}`,
        child: Child.transitions.HoldThenMeta,
        placed: placed.HoldThenMeta,
        outerState,
        getList: s => s.items,
        rowKey: 'r1',
        childInput: { dup, count },
        placedInput: { id: 'r1', dup, count },
        outerAdmits: admitsOuter,
        checkIdentity: false,
      })
      assertAgrees({
        label: `h4-meta-then-hold-${i}`,
        child: Child.transitions.MetaThenHold,
        placed: placed.MetaThenHold,
        outerState,
        getList: s => s.items,
        rowKey: 'r1',
        childInput: { dup, count },
        placedInput: { id: 'r1', dup, count },
        outerAdmits: admitsOuter,
        checkIdentity: false,
      })
      const noteMode = pick(rand, ['omit', 'none', 'some'] as const)
      const optMode = pick(rand, ['omit', 'undef', 'val'] as const)
      assertAgrees({
        label: `h5-opaque-${i}`,
        child: Child.transitions.OpaqueEdit,
        placed: placed.OpaqueEdit,
        outerState,
        getList: s => s.items,
        rowKey: 'r1',
        childInput: { noteMode, optMode },
        placedInput: { id: 'r1', noteMode, optMode },
        outerAdmits: admitsOuter,
        checkIdentity: false,
      })
      cases += 3
    }
    expect(cases).toBe(180)
  })
})
