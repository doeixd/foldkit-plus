import { Option, Result, Schema } from 'effect'
import { Arr, Eq, Num, Path, Transition, Verdict, type NoSupplied } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Temporal from '@doeixd/metakit/temporal'
import { describe, expect, it } from 'vitest'

const State = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  log: Schema.Array(Schema.String),
  title: Schema.String,
})
const Amount = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))

const Bump = Transition.make({
  state: State,
  input: Schema.Struct({ by: Amount }),
  apply: ({ state, input }) => [Transition.add(state.count, input.by)],
})
const Reset = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, 0)],
})
const Note = Transition.make({
  state: State,
  input: Schema.Struct({ line: Schema.String }),
  apply: ({ state, input }) => [Transition.append(state.log, input.line)],
})
const Retitle = Transition.make({
  state: State,
  input: Schema.Struct({ title: Schema.String }),
  apply: ({ state, input }) => [Transition.set(state.title, input.title)],
})
const Notebook = Machine.make({ state: State, transitions: { Bump, Reset, Note, Retitle } })

const verdictOf = (name: string) =>
  Verdict.isTrue(Pairs.pairs(Notebook).find(pair => pair.name === name)!.verdict)

describe('the pairs of a machine', () => {
  it('lists each pair whose footprints overlap, and none on disjoint state', () => {
    expect(Pairs.pairs(Notebook).map(({ name }) => name)).toEqual([
      'Bump/Bump',
      'Bump/Reset',
      'Reset/Reset',
      'Note/Note',
      'Retitle/Retitle',
    ])
  })

  it('decides a pair from the rule and says which', () => {
    const [bumps, bumpAndReset, resets, notes, retitles] = Pairs.pairs(Notebook)
    // Two adds near the bound on `count` refuse different steps in the two orders, so no rule
    // lists two adds as commuting (row 227) and the pair owes its walk.
    expect(bumps?.why).toContain('a add and a add of "count" do not decide')
    expect(resets?.why).toBe('a set and a set of "count": both write one literal')
    expect(Verdict.isTrue(resets!.verdict)).toBe(true)
    expect(
      [bumps, bumpAndReset, notes, retitles].map(pair => Verdict.isTrue(pair!.verdict)),
    ).toEqual([false, false, false, false])
    expect(notes?.why).toContain('a append and a append of "log" do not decide')
  })

  it('owes a walk for each pair that does not decide, and for no other', () => {
    expect(Pairs.owed(Notebook).map(({ name }) => name)).toEqual([
      'Bump/Bump',
      'Bump/Reset',
      'Note/Note',
      'Retitle/Retitle',
    ])
    expect(Pairs.owed(Notebook)[2]).toEqual({
      kind: 'walk',
      name: 'Note/Note',
      detail:
        'the order of Note and Note is undecided: a append and a append of "log" do not decide: no rule lists these two ways as commuting',
      over: ['Note', 'Note'],
    })
  })

  it('leaves a pair with an opaque transition undecided where it overlaps the declared footprint', () => {
    const Mirror = Transition.opaque({
      name: 'Mirror',
      state: State,
      input: Schema.Struct({ title: Schema.String }),
      reads: ({ input }) => [input.title],
      writes: ({ state }) => [state.title],
      run: (state, input) => ({ ...state, title: input.title.trim() }),
    })
    const Mirrored = Machine.make({ state: State, transitions: { Retitle, Mirror, Reset } })
    const found = Pairs.pairs(Mirrored)
    expect(found.map(({ name }) => name)).toEqual([
      'Retitle/Retitle',
      'Retitle/Mirror',
      'Mirror/Mirror',
      'Reset/Reset',
    ])
    expect(found.map(({ verdict }) => Verdict.isTrue(verdict))).toEqual([false, false, false, true])
  })
})

describe('walking both orders of a pair', () => {
  const { Bump: bump, Reset: reset, Note: note } = Notebook.transitions

  it('breaks on two appends with a seed, and the seed runs the case again', () => {
    const result = Pairs.walkPair(Notebook, [note, note])
    expect(result._tag).toBe('Broken')
    if (!Temporal.WalkResult.$is('Broken')(result)) return
    expect(result.reason).toContain('differ in log')
    expect(result.interleaving).toEqual(['Note', 'Note'])
    const again = Pairs.walkPair(Notebook, [note, note], { seed: result.seed, runs: 1 })
    expect(again).toEqual(result)
  })

  it('holds for two adds to a total with no bound, and breaks under one', () => {
    const Unbounded = Schema.Struct({ count: Schema.Int })
    const Add = Transition.make({
      state: Unbounded,
      input: Schema.Struct({ by: Amount }),
      apply: ({ state, input }) => [Transition.add(state.count, input.by)],
    })
    const Open = Machine.make({ state: Unbounded, transitions: { Add } })
    expect(Pairs.walkPair(Open, [Open.transitions.Add, Open.transitions.Add])).toEqual(
      Temporal.WalkResult.Held({ seed: 1, runs: 100 }),
    )
    // Each step checks the state it leaves (W12 item 66): near 1000 one order refuses the other add.
    const result = Pairs.walkPair(Notebook, [bump, bump])
    expect(reasonOf(result)).toContain('which step was refused')
  })

  it('breaks where an add meets a set of the same total', () => {
    expect(Pairs.walkPair(Notebook, [bump, reset])._tag).toBe('Broken')
  })

  it('refuses an arm of another machine, though its name is one of this machine', () => {
    const Other = Machine.make({ state: State, transitions: { Bump } })
    expect(() => Pairs.walkPair(Notebook, [bump, Other.transitions.Bump])).toThrow(
      'Pairs.walkPair: the transition named "Bump" is not a member of this definition',
    )
  })

  it('treats a step refused in one order as a difference, and two equal Messages as none', () => {
    const Once = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Num.lt(state.count, 1),
      apply: ({ state }) => [Transition.set(state.count, 1)],
    })
    const Gate = Machine.make({ state: State, transitions: { Once, Reset } })
    const { Once: once, Reset: gateReset } = Gate.transitions
    expect(Pairs.walkPair(Gate, [once, once])._tag).toBe('Held')
    expect(Pairs.walkPair(Gate, [once, gateReset])._tag).toBe('Broken')
  })

  const reasonOf = (result: Temporal.WalkResult) =>
    Temporal.WalkResult.$match(result, {
      Held: () => 'held',
      Unwitnessed: ({ reason }) => reason,
      Broken: ({ reason }) => reason,
    })

  it('tells which Message was refused: two claims leave one state, and the one refused differs', () => {
    const claim = (title: string) =>
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        when: ({ state }) => Eq.equals(state.title, ''),
        apply: ({ state }) => [Transition.set(state.title, title)],
      })
    const Claims = Machine.make({
      state: State,
      transitions: { Left: claim('x'), Right: claim('x') },
    })
    const { Left: left, Right: right } = Claims.transitions
    const result = Pairs.walkPair(Claims, [left, right])
    expect(reasonOf(result)).toContain('which step was refused')
    expect(Pairs.walkPair(Claims, [left, left])._tag).toBe('Held')
  })

  it('compares the records emitted: two writes of one literal still tell what they saw', () => {
    const say = (record: 'Heard' | 'Shouted') =>
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.title, 'x')],
        emits: ({ state }) => [Transition.emit(record, { title: state.title })],
      })
    const Echo = Machine.make({
      state: State,
      transitions: { Hear: say('Heard'), Shout: say('Shouted') },
    })
    expect(
      reasonOf(Pairs.walkPair(Echo, [Echo.transitions.Hear, Echo.transitions.Shout])),
    ).toContain('the records emitted')
  })

  it('draws a Message toward the rows the state holds: two renames of one row do not commute', () => {
    const Items = Schema.Struct({
      items: Schema.Array(
        Schema.Struct({ id: Schema.String.check(Schema.isMinLength(12)), title: Schema.String }),
      ),
    })
    const Rename = Transition.make({
      state: Items,
      input: Schema.Struct({
        id: Schema.String.check(Schema.isMinLength(12)),
        title: Schema.String,
      }),
      apply: ({ state, input }) => [
        Transition.patch(state.items, input.id, () => ({ title: input.title })),
      ],
    })
    const Shelf = Machine.make({ state: Items, transitions: { Rename } })
    const rename = Shelf.transitions.Rename
    expect(reasonOf(Pairs.walkPair(Shelf, [rename, rename]))).toContain('differ in items')
  })

  it('keeps the Message it generated where a drawn string would break its Schema', () => {
    const Kind = Schema.Literals(['x', 'y'])
    const Picks = Schema.Struct({ a: Kind, b: Kind, c: Kind, d: Kind, e: Kind, f: Kind })
    const Mark = Transition.make({
      state: State,
      input: Picks,
      apply: ({ state, input }) => [Transition.set(state.title, input.a)],
    })
    const Marks = Machine.make({ state: State, transitions: { Mark } })
    const mark = Marks.transitions.Mark
    expect(Pairs.walkPair(Marks, [mark, mark])._tag).toBe('Broken')
  })

  it('walks a machine whose arms declare supplied values and breaks where orders differ', () => {
    const Stamp = Transition.make({
      state: State,
      input: Schema.Struct({}),
      supplied: { actor: Schema.String },
      apply: ({ state, supplied }) => [Transition.append(state.log, supplied.actor)],
    })
    const Stamped = Machine.make({ state: State, transitions: { Stamp } })
    const stamp = Stamped.transitions.Stamp
    const result = Pairs.walkPair(Stamped, [stamp, stamp])
    expect(result._tag).toBe('Broken')
    expect(reasonOf(result)).toContain('differ in log')
  })

  it('tells refused steps apart by their supplied values when the Message is the same', () => {
    // Whoever claims first leaves the same state; the other claimant is refused, so only who was refused differs.
    const Claim = Transition.make({
      state: State,
      input: Schema.Struct({}),
      supplied: { actor: Schema.Literals(['ann', 'bob']) },
      when: ({ state }) => Eq.equals(state.title, ''),
      apply: ({ state }) => [Transition.set(state.title, 'claimed')],
    })
    const Claims = Machine.make({ state: State, transitions: { Claim } })
    const result = Pairs.walkPair(Claims, [Claims.transitions.Claim, Claims.transitions.Claim])
    expect(reasonOf(result)).toMatch(/differ in which step was refused$/)
  })
})

describe('settling a machine', () => {
  it('discharges each undecided pair by its walk and checks each decided one', () => {
    const report = Temporal.report(Pairs.settle(Notebook, { owner: 'notebook' }))
    expect(report.ok).toBe(true)
    expect(report.open).toEqual([])
    // Two bumps owe a walk since each step checks the bound on `count` (W12 item 66).
    expect(report.discharged.map(({ obligation }) => obligation.name)).toEqual([
      'Bump/Bump',
      'Bump/Reset',
      'Note/Note',
      'Retitle/Retitle',
    ])
    expect(report.discharged.map(({ discharge }) => discharge.answer)).toEqual([
      'order-matters',
      'order-matters',
      'order-matters',
      'order-matters',
    ])
    expect(
      report.decided.map(({ name, checked }) => [name, Temporal.PairCheck.$is('Walked')(checked)]),
    ).toEqual([['Reset/Reset', true]])
    expect(report.format()).toContain('notebook Reset/Reset: a set and a set of "count"')
    expect(report.format()).toContain('notebook Note/Note: the order matters (seed 1: with Note')
  })

  it('leaves each undecided pair open until it is walked, naming where it was declared', () => {
    const report = Temporal.report(Pairs.declare(Notebook, { owner: 'notebook' }))
    expect(report.ok).toBe(false)
    expect(report.open.map(({ obligation }) => obligation.name)).toEqual([
      'Bump/Bump',
      'Bump/Reset',
      'Note/Note',
      'Retitle/Retitle',
    ])
    expect(report.open.every(({ where }) => where.includes('pairs.test.ts'))).toBe(true)
    expect(report.format()).toContain('notebook Note/Note (declared at ')
    expect(
      report.decided.every(({ checked }) => Temporal.PairCheck.$is('Unchecked')(checked)),
    ).toBe(true)
  })

  it('has no pair of a machine decided wrongly', () => {
    expect(Temporal.report(Pairs.settle(Notebook, { owner: 'notebook' })).refuted).toEqual([])
    expect(['Bump/Bump', 'Reset/Reset'].map(verdictOf)).toEqual([false, true])
  })
})

describe('the report of evidence', () => {
  const broken = Temporal.WalkResult.Broken({
    seed: 3,
    interleaving: ['A', 'B'],
    minimal: ['A', 'B'],
    reason: 'x',
  })
  const held = Temporal.WalkResult.Held({ seed: 1, runs: 5 })
  const owed = [Temporal.obligation({ name: 'A/B', shows: 'order', over: ['A', 'B'] })]
  const at = { owner: 'p', where: 'p.ts:1' }

  it('keeps an obligation open while any ordinary walk broke, whatever another walk held', () => {
    for (const discharges of [
      [{ obligation: 'A/B' as const, result: broken }],
      [
        { obligation: 'A/B' as const, result: broken },
        { obligation: 'A/B' as const, result: held },
      ],
    ]) {
      const report = Temporal.report(Temporal.evidence(at, { owed, discharges }))
      expect(report.ok).toBe(false)
      expect(report.open[0]?.why).toBe('broke at seed 3 in the order A, B: x')
    }
  })

  it('closes a pair whose walk answered that the order matters', () => {
    const answered = Temporal.evidence(at, {
      owed,
      discharges: [{ obligation: 'A/B', result: broken, answer: 'order-matters' }],
    })
    expect(Temporal.report(answered).ok).toBe(true)
  })

  it('refuses a discharge of an obligation not owed, and a name listed twice', () => {
    const stray = { owed, discharges: [{ obligation: 'B/A', result: held }] }
    // @ts-expect-error: a discharge names an obligation the account owes
    expect(() => Temporal.evidence({ owner: 'q' }, stray)).toThrow('q owes no obligation "B/A"')
    expect(() => Temporal.evidence(at, { owed: [...owed, ...owed] })).toThrow('p lists "A/B" twice')
    expect(() => Temporal.evidence(at, { owed, decided: [{ name: 'A/B', reason: 'r' }] })).toThrow(
      'p lists "A/B" twice',
    )
  })

  it('fails the report for a decided pair a walk refutes', () => {
    const report = Temporal.report(
      Temporal.evidence(at, { owed: [], decided: [{ name: 'A/B', reason: 'r', checked: broken }] }),
    )
    expect(report.ok).toBe(false)
    expect(report.format()).toContain('decided wrongly')
  })

  it('reads the same after the evidence crosses structuredClone (T20)', () => {
    const evidence = Temporal.evidence(at, {
      owed,
      discharges: [{ obligation: 'A/B', result: held }],
      decided: [
        { name: 'C/D', reason: 'r', checked: broken },
        { name: 'E/F', reason: 'r' },
      ],
    })
    const summary = (report: Temporal.ObligationReport) => ({
      ok: report.ok,
      refuted: report.refuted.map(({ name }) => name),
      discharged: report.discharged.map(({ obligation }) => obligation.name),
      format: report.format(),
    })
    const direct = summary(Temporal.report(evidence))
    expect(direct.refuted).toEqual(['C/D'])
    expect(summary(Temporal.report(structuredClone(evidence)))).toEqual(direct)
  })

  it('keeps only declared fields, so a caller object carrying a callback still clones', () => {
    const either = {
      ...Temporal.obligation({ name: 'A/B', shows: 'order', over: ['A', 'B'] }),
      eitherOrder: true as const,
      onReport: () => 'not data',
    }
    const evidence = Temporal.evidence(at, {
      owed: [either],
      discharges: [
        {
          obligation: 'A/B',
          result: held,
          coverage: { steps: ['A', 'B'], forward: 'observed', reverse: 'observed' },
        },
      ],
    })
    const cloned = structuredClone(evidence)
    expect(Temporal.report(cloned).ok).toBe(true)
    expect(Temporal.report(cloned).format()).toBe(Temporal.report(evidence).format())
  })
})

describe('Pairs over nested keyed rows, records, index signatures, Options, and key renames', () => {
  const Item = Schema.Struct({ iid: Text.wellFormed, v: Schema.Int })
  const Items = Arr.keyed(Item, i => i.iid)
  const OtherItems = Arr.keyed(Item, i => i.v)
  const RestItems = Schema.StructWithRest(Schema.Struct({ primary: Items }), [
    Schema.Record(Schema.String, Items),
  ])
  // One Schema for the field and the input written to it: each step checks the state it leaves
  // (W12 item 66), and a value read from a field of the Schema it is written under passes it.
  const PlainDict = Schema.Record(Schema.String, Schema.Array(Item))
  const Row = Schema.Struct({
    id: Text.wellFormed,
    items: Items,
    dict: Schema.Record(Schema.String, Items),
    restStruct: RestItems,
    optItems: Schema.Option(Items),
    optDict: Schema.Option(Schema.Record(Schema.String, Items)),
    tupItems: Schema.Tuple([Schema.Int, Items]),
    plainDict: PlainDict,
    qty: Schema.Int,
    flag: Schema.Boolean,
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const NestedState = Schema.Struct({ rows: Rows })

  it('leaves the order of two inserts to a walk even when the keys differ', () => {
    // A refinement on the row can independently keep the pair undecided.
    const state = Schema.Struct({ items: Schema.Array(Schema.Struct({ iid: Schema.String })) })
    const insert = (iid: string) =>
      Transition.make({
        state,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.insert(state.items, { iid }, { key: item => item.iid })],
      })
    const machine = Machine.make({ state, transitions: { A: insert('a'), B: insert('b') } })
    const report = Temporal.report(Pairs.settle(machine, { owner: 'items' }))
    const pair = report.discharged.find(({ obligation }) => obligation.name === 'A/B')
    expect(pair?.discharge.answer).toBe('order-matters')
  })

  it('agrees with seeded two-order execution for every pair decided True over nested keyed rows, records, index signatures, and Options', () => {
    const PatchUnkeyed = Transition.make({
      state: NestedState,
      input: Schema.Struct({ items: Schema.Array(Item) }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ items: input.items })),
      ],
    })
    const PatchSameKeyed = Transition.make({
      state: NestedState,
      input: Schema.Struct({ items: Items }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ items: input.items })),
      ],
    })
    const PatchOtherKeyed = Transition.make({
      state: NestedState,
      input: Schema.Struct({ items: OtherItems }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning a differently-keyed list to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ items: input.items })),
      ],
    })
    const PatchDictBad = Transition.make({
      state: NestedState,
      input: Schema.Struct({ dict: Schema.Record(Schema.String, Schema.Array(Item)) }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ dict: input.dict })),
      ],
    })
    const PatchRestBad = Transition.make({
      state: NestedState,
      input: Schema.Struct({
        rest: Schema.StructWithRest(Schema.Struct({ primary: Schema.Array(Item) }), [
          Schema.Record(Schema.String, Schema.Array(Item)),
        ]),
      }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ restStruct: input.rest })),
      ],
    })
    const PatchOptBad = Transition.make({
      state: NestedState,
      input: Schema.Struct({ opt: Schema.Option(Schema.Array(Item)) }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ optItems: input.opt })),
      ],
    })
    const PatchOptGood = Transition.make({
      state: NestedState,
      input: Schema.Struct({ opt: Schema.Option(Items) }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ optItems: input.opt })),
      ],
    })
    const PatchOptDictBad = Transition.make({
      state: NestedState,
      input: Schema.Struct({
        opt: Schema.Option(Schema.Record(Schema.String, Schema.Array(Item))),
      }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ optDict: input.opt })),
      ],
    })
    const PatchTupBad = Transition.make({
      state: NestedState,
      input: Schema.Struct({ tup: Schema.Tuple([Schema.Int, Schema.Array(Item)]) }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ tupItems: input.tup })),
      ],
    })
    const PatchPlainDict = Transition.make({
      state: NestedState,
      input: Schema.Struct({ dict: PlainDict }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ plainDict: input.dict })),
      ],
    })
    const PatchQty = Transition.make({
      state: NestedState,
      input: Schema.Struct({ qty: Schema.Int }),
      apply: ({ state, input }) => [Transition.patch(state.rows, 'x', () => ({ qty: input.qty }))],
    })
    const PatchRename = Transition.make({
      state: NestedState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.rows, 'x', () => ({ id: 'y' }))],
    })
    const RemoveX = Transition.make({
      state: NestedState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.remove(state.rows, 'x')],
    })
    const RemoveFlag = Transition.make({
      state: NestedState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.removeWhere(state.rows, r => r.flag)],
    })

    expect(Verdict.isUnknown(Pairs.commutes(PatchUnkeyed, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchOtherKeyed, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchDictBad, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchRestBad, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchOptBad, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchOptDictBad, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchTupBad, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchRename, RemoveFlag))).toBe(true)
    expect(Verdict.isTrue(Pairs.commutes(PatchSameKeyed, RemoveX))).toBe(true)
    expect(Verdict.isTrue(Pairs.commutes(PatchOptGood, RemoveX))).toBe(true)
    expect(Verdict.isTrue(Pairs.commutes(PatchPlainDict, RemoveX))).toBe(true)
    expect(Verdict.isTrue(Pairs.commutes(PatchQty, RemoveX))).toBe(true)

    const NestedMachine = Machine.make({
      state: NestedState,
      transitions: {
        PatchUnkeyed,
        PatchSameKeyed,
        PatchOtherKeyed,
        PatchDictBad,
        PatchRestBad,
        PatchOptBad,
        PatchOptGood,
        PatchOptDictBad,
        PatchTupBad,
        PatchPlainDict,
        PatchQty,
        PatchRename,
        RemoveX,
        RemoveFlag,
      },
    })
    const decidedNames = new Set(
      Pairs.pairs(NestedMachine)
        .filter(pair => Verdict.isTrue(pair.verdict))
        .map(pair => pair.name),
    )

    const makeArm = <Input>(
      name: keyof typeof NestedMachine.transitions,
      t: Transition.Transition<
        typeof NestedState.Type,
        Input,
        never,
        Path.EnvOf<NoSupplied>,
        never
      >,
      inputs: ReadonlyArray<Input>,
    ) => ({
      name,
      steps: inputs.map(input => (cur: typeof NestedState.Type) => Transition.step(t, cur, input)),
    })

    const dup = [
      { iid: 'k', v: 1 },
      { iid: 'k', v: 2 },
    ] as const
    const single = [{ iid: 'k', v: 1 }] as const

    const arms = [
      makeArm('PatchUnkeyed', PatchUnkeyed, [{ items: [...dup] }, { items: [...single] }]),
      makeArm('PatchSameKeyed', PatchSameKeyed, [
        { items: Keyed.make(Items, [...single]) },
        { items: Keyed.empty(Items) },
      ]),
      makeArm('PatchOtherKeyed', PatchOtherKeyed, [{ items: Keyed.make(OtherItems, [...dup]) }]),
      makeArm('PatchDictBad', PatchDictBad, [
        { dict: { a: [...dup] } },
        { dict: { a: [...single] } },
      ]),
      makeArm('PatchRestBad', PatchRestBad, [
        { rest: { primary: [...single], extra: [...dup] } },
        { rest: { primary: [...single] } },
      ]),
      makeArm('PatchOptBad', PatchOptBad, [{ opt: Option.some([...dup]) }, { opt: Option.none() }]),
      makeArm('PatchOptGood', PatchOptGood, [
        { opt: Option.some(Keyed.make(Items, [...single])) },
        { opt: Option.none() },
      ]),
      makeArm('PatchOptDictBad', PatchOptDictBad, [
        { opt: Option.some({ a: [...dup] }) },
        { opt: Option.none() },
      ]),
      makeArm('PatchTupBad', PatchTupBad, [{ tup: [1, [...dup]] }, { tup: [2, [...single]] }]),
      makeArm('PatchPlainDict', PatchPlainDict, [{ dict: { a: [...dup] } }, { dict: {} }]),
      makeArm('PatchQty', PatchQty, [{ qty: 7 }, { qty: 9 }]),
      makeArm('PatchRename', PatchRename, [{}]),
      makeArm('RemoveX', RemoveX, [{}]),
      makeArm('RemoveFlag', RemoveFlag, [{}]),
    ]

    const makeRow = (
      id: string,
      items: typeof Items.Type,
      qty: number,
      flag: boolean,
    ): typeof Row.Type => ({
      id,
      items,
      dict: {},
      restStruct: { primary: Keyed.empty(Items) },
      optItems: Option.none(),
      optDict: Option.none(),
      tupItems: [0, Keyed.empty(Items)],
      plainDict: {},
      qty,
      flag,
    })

    const states: ReadonlyArray<typeof NestedState.Type> = [
      { rows: Keyed.empty(Rows) },
      { rows: Keyed.make(Rows, [makeRow('x', Keyed.empty(Items), 1, false)]) },
      {
        rows: Keyed.make(Rows, [
          makeRow('x', Keyed.make(Items, [{ iid: 'a', v: 1 }]), 1, false),
          makeRow('y', Keyed.empty(Items), 2, true),
        ]),
      },
      {
        rows: Keyed.make(Rows, [
          makeRow('x', Keyed.empty(Items), 1, true),
          makeRow('z', Keyed.empty(Items), 3, false),
        ]),
      },
    ]

    const runOrder = (
      start: typeof NestedState.Type,
      first: (
        s: typeof NestedState.Type,
      ) => Result.Result<Transition.StepResult<typeof NestedState.Type, never>, Transition.Refused>,
      firstTag: string,
      second: (
        s: typeof NestedState.Type,
      ) => Result.Result<Transition.StepResult<typeof NestedState.Type, never>, Transition.Refused>,
      secondTag: string,
    ) => {
      let cur = start
      const refused: Array<string> = []
      const r1 = first(cur)
      if (Result.isSuccess(r1)) cur = r1.success.state
      else refused.push(firstTag)
      const r2 = second(cur)
      if (Result.isSuccess(r2)) cur = r2.success.state
      else refused.push(secondTag)
      return { rows: cur.rows.toArray(), refused: refused.sort() }
    }

    let decidedPairCases = 0
    for (const a of arms) {
      for (const b of arms) {
        if (!decidedNames.has(`${a.name}/${b.name}`) && !decidedNames.has(`${b.name}/${a.name}`)) {
          continue
        }
        for (const s of states) {
          for (const stepA of a.steps) {
            for (const stepB of b.steps) {
              const ab = runOrder(s, stepA, a.name, stepB, b.name)
              const ba = runOrder(s, stepB, b.name, stepA, a.name)
              expect(ab, `${a.name}/${b.name} decided True but orders differed`).toEqual(ba)
              decidedPairCases++
            }
          }
        }
      }
    }
    expect(decidedPairCases).toBeGreaterThanOrEqual(140)
  })
})
