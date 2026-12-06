import { Option, Schema } from 'effect'
import { Eq, Num, Transition, Verdict } from '@doeixd/metakit'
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
    expect(bumps?.why).toBe(
      'an add and an add of "count": integer amounts, and every total either order passes through stays in the safe range',
    )
    expect(resets?.why).toBe('a set and a set of "count": both write one literal')
    expect(Verdict.isTrue(bumps!.verdict)).toBe(true)
    expect(Verdict.isTrue(resets!.verdict)).toBe(true)
    expect([bumpAndReset, notes, retitles].map(pair => Verdict.isTrue(pair!.verdict))).toEqual([
      false,
      false,
      false,
    ])
    expect(notes?.why).toBe('a append and a append of "log" do not decide')
  })

  it('owes a walk for each pair that does not decide, and for no other', () => {
    expect(Pairs.owed(Notebook).map(({ name }) => name)).toEqual([
      'Bump/Reset',
      'Note/Note',
      'Retitle/Retitle',
    ])
    expect(Pairs.owed(Notebook)[1]).toEqual({
      kind: 'walk',
      name: 'Note/Note',
      detail:
        'the order of Note and Note is undecided: a append and a append of "log" do not decide',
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
    const Mirrored = Machine.make({ state: State, transitions: { Retitle, Mirror, Bump } })
    const found = Pairs.pairs(Mirrored)
    expect(found.map(({ name }) => name)).toEqual([
      'Retitle/Retitle',
      'Retitle/Mirror',
      'Mirror/Mirror',
      'Bump/Bump',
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

  it('holds for two adds of integers in range', () => {
    expect(Pairs.walkPair(Notebook, [bump, bump])).toEqual(
      Temporal.WalkResult.Held({ seed: 1, runs: 100 }),
    )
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
    Temporal.WalkResult.$match(result, { Held: () => 'held', Broken: ({ reason }) => reason })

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
})

describe('settling a machine', () => {
  it('discharges each undecided pair by its walk and checks each decided one', () => {
    const report = Temporal.report(Pairs.settle(Notebook, { owner: 'notebook' }))
    expect(report.ok).toBe(true)
    expect(report.open).toEqual([])
    expect(report.discharged.map(({ obligation }) => obligation.name)).toEqual([
      'Bump/Reset',
      'Note/Note',
      'Retitle/Retitle',
    ])
    expect(report.discharged.map(({ discharge }) => discharge.answer)).toEqual([
      'order-matters',
      'order-matters',
      'order-matters',
    ])
    expect(report.decided.map(({ name, checked }) => [name, Option.isSome(checked)])).toEqual([
      ['Bump/Bump', true],
      ['Reset/Reset', true],
    ])
    expect(report.format()).toContain('notebook Bump/Bump: an add and an add of "count"')
    expect(report.format()).toContain('notebook Note/Note: the order matters (seed 1: with Note')
  })

  it('leaves each undecided pair open until it is walked, naming where it was declared', () => {
    const report = Temporal.report(Pairs.declare(Notebook, { owner: 'notebook' }))
    expect(report.ok).toBe(false)
    expect(report.open.map(({ obligation }) => obligation.name)).toEqual([
      'Bump/Reset',
      'Note/Note',
      'Retitle/Retitle',
    ])
    expect(report.open.every(({ where }) => where.includes('pairs.test.ts'))).toBe(true)
    expect(report.format()).toContain('notebook Note/Note (declared at ')
    expect(report.decided.every(({ checked }) => Option.isNone(checked))).toBe(true)
  })

  it('has no pair of a machine decided wrongly', () => {
    expect(Temporal.report(Pairs.settle(Notebook, { owner: 'notebook' })).refuted).toEqual([])
    expect(['Bump/Bump', 'Reset/Reset'].map(verdictOf)).toEqual([true, true])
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
})
