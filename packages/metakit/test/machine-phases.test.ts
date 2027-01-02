/**
 * Phases over a literal field (plan §5.2, W5 step 5.2): `Machine.phases`,
 * `from`, `to` and `choose`, and the readers of their edges.
 * `pnpm mutate packages/metakit/test/machine-phases.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Ticket = Schema.Struct({
  count: Schema.Int,
  note: Schema.String,
  stage: Schema.Literals(['Open', 'Review', 'Done', 'Archived']),
})
type Ticket = typeof Ticket.Type

const { phase, from } = Machine.phases(Ticket, state => state.stage)
const ticket = (stage: Ticket['stage'], count = 0): Ticket => ({ count, note: '', stage })

const Bump = from(phase.Open).to(phase.Open, ({ state }) => [Transition.add(state.count, 1)])
const Submit = from(phase.Open).choose(({ state }) => [
  { when: Num.gte(state.count, 10), to: phase.Done },
  { when: Num.gte(state.count, 5), to: phase.Review, writes: [Transition.set(state.note, 'big')] },
  { otherwise: true, to: phase.Open, writes: [Transition.set(state.note, 'too small')] },
])
const Approve = from(phase.Review).to(phase.Done)
const Reopen = from(phase.Review, phase.Done).to(phase.Open)
const Comment = Transition.make({
  state: Ticket,
  input: Schema.Struct({ text: Schema.String }),
  when: ({ state }) => Eq.is(state.stage, phase.Review.name),
  apply: ({ state, input }) => [Transition.set(state.note, input.text)],
})

const Tickets = Machine.make({
  state: Ticket,
  start: ticket(phase.Open.name),
  transitions: { Bump, Submit, Approve, Reopen, Comment },
})

const stateAfter = (state: Ticket, message: Machine.MessageOf<typeof Tickets.transitions>) =>
  Result.getOrThrow(Machine.dispatch(Tickets, state, message)).state

describe('Machine.phases', () => {
  it('gives one reference per literal, in the order the Schema declares them', () => {
    expect(Object.keys(phase)).toEqual(['Open', 'Review', 'Done', 'Archived'])
    expect(phase.Review).toEqual({ _tag: 'Phase', name: 'Review' })
  })

  it('throws for a field that is not a union of string literals', () => {
    expect(() => Machine.phases(Ticket, state => state.note)).toThrow(
      /"note" is not a union of string literals/,
    )
    const Mixed = Schema.Struct({ stage: Schema.Literals(['Open', 1]) })
    // @ts-expect-error a phase field holds string literals only
    expect(() => Machine.phases(Mixed, state => state.stage)).toThrow(
      /"stage" is not a union of string literals/,
    )
  })

  it('throws for a reference of another field, a phase named twice, or no from at all', () => {
    const other = Machine.phases(Ticket, state => state.stage)
    expect(() => from(other.phase.Open)).toThrow(/from at 1 is not a phase of "stage"/)
    expect(() => from(phase.Open).to(other.phase.Done)).toThrow(/to is not a phase of "stage"/)
    expect(() => from(phase.Open, phase.Open)).toThrow(/from names Open twice/)
  })
})

describe('from and to', () => {
  it('is refused outside the phases it leaves, and enters its phase', () => {
    expect(stateAfter(ticket('Review'), { _tag: 'Approve', input: {} }).stage).toBe('Done')
    expect(stateAfter(ticket('Done'), { _tag: 'Reopen', input: {} }).stage).toBe('Open')
    expect(stateAfter(ticket('Review'), { _tag: 'Reopen', input: {} }).stage).toBe('Open')
    const refused = Machine.dispatch(Tickets, ticket('Open'), { _tag: 'Approve', input: {} })
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Guard')
  })

  it('writes no phase for a transition from a phase to itself', () => {
    expect(Transition.footprint(Tickets.transitions.Bump).writes.must).toEqual([['state', 'count']])
    expect(Transition.footprint(Tickets.transitions.Approve).writes.must).toEqual([
      ['state', 'stage'],
    ])
  })

  it('throws for writes that set the phase themselves', () => {
    expect(() =>
      from(phase.Open).to(phase.Done, ({ state }) => [
        Transition.set(state.stage, phase.Review.name),
      ]),
    ).toThrow(/into Done writes "stage", which its phase sets/)
  })
})

describe('choose', () => {
  it('takes the first alternative whose condition holds, so the order decides', () => {
    // Twelve meets both conditions: the earlier one, into Done, is taken.
    expect(stateAfter(ticket('Open', 12), { _tag: 'Submit', input: {} })).toEqual(
      ticket('Done', 12),
    )
    expect(stateAfter(ticket('Open', 7), { _tag: 'Submit', input: {} })).toEqual({
      ...ticket('Review', 7),
      note: 'big',
    })
    expect(stateAfter(ticket('Open', 1), { _tag: 'Submit', input: {} })).toEqual({
      ...ticket('Open', 1),
      note: 'too small',
    })
  })

  it('records edges of which exactly one holds wherever the transition is admitted', () => {
    const { edges } = Submit.phaseEdges
    expect(edges.map(edge => edge.to)).toEqual([phase.Done, phase.Review, phase.Open])
    for (const count of [0, 4, 5, 9, 10, 20]) {
      const env = { state: ticket('Open', count), input: {}, supplied: {} }
      expect(edges.filter(edge => Expr.evaluate(edge.when, env))).toHaveLength(1)
    }
    const closed = { state: ticket('Review', 20), input: {}, supplied: {} }
    expect(edges.filter(edge => Expr.evaluate(edge.when, closed))).toHaveLength(0)
  })

  it('holds how each edge was given, with an alternative’s own condition as a term', () => {
    const given = (taken: (typeof Submit.phaseEdges.edges)[number]['taken']) =>
      Machine.Taken.$match(taken, {
        To: () => 'to',
        When: ({ condition }) => `when ${Expr.show(condition)}`,
        Otherwise: () => 'otherwise',
      })
    expect(Submit.phaseEdges.edges.map(edge => given(edge.taken))).toEqual([
      'when (state.count >= 10)',
      'when (state.count >= 5)',
      'otherwise',
    ])
    expect(Bump.phaseEdges.edges.map(edge => given(edge.taken))).toEqual(['to'])
  })

  it('is refused where no condition holds and there is no otherwise', () => {
    const Strict = from(phase.Open).choose(({ state }) => [
      { when: Num.gte(state.count, 10), to: phase.Done },
      { when: Num.gte(state.count, 5), to: phase.Review },
    ])
    const step = (count: number) => Transition.step(Strict, ticket('Open', count), {})
    expect(Result.isFailure(step(1))).toBe(true)
    expect(Result.getOrThrow(step(5)).state.stage).toBe('Review')
    expect(Result.getOrThrow(step(10)).state.stage).toBe('Done')
  })

  it('throws for no alternatives, and for an otherwise that is not the last', () => {
    expect(() => from(phase.Open).choose(() => [])).toThrow(/at least one alternative/)
    expect(() =>
      from(phase.Open).choose(({ state }) => [
        // @ts-expect-error an otherwise is the last alternative
        { otherwise: true, to: phase.Done },
        { when: Num.gte(state.count, 5), to: phase.Review },
      ]),
    ).toThrow(/otherwise is alternative 1 of 2; it must be the last/)
  })
})

describe('Machine.diagram', () => {
  it('draws the start, every phase and one line per edge', () => {
    expect(Machine.diagram(Tickets)).toBe(
      [
        'stateDiagram-v2',
        '  Open',
        '  Review',
        '  Done',
        '  Archived',
        '  [*] --> Open',
        '  Open --> Open: Bump',
        '  Open --> Done: Submit when (state.count >= 10)',
        '  Open --> Review: Submit when (state.count >= 5)',
        '  Open --> Open: Submit otherwise',
        '  Review --> Done: Approve',
        '  Review --> Open: Reopen',
        '  Done --> Open: Reopen',
      ].join('\n'),
    )
  })

  it('aliases a phase whose name is no Mermaid id, and draws no start for a machine without one', () => {
    const Spaced = Schema.Struct({ stage: Schema.Literals(['to do', 'done']) })
    const spaced = Machine.phases(Spaced, state => state.stage)
    const Finish = spaced.from(spaced.phase['to do']).to(spaced.phase.done)
    expect(Machine.diagram(Machine.make({ state: Spaced, transitions: { Finish } }))).toBe(
      ['stateDiagram-v2', '  state "to do" as phase0', '  done', '  phase0 --> done: Finish'].join(
        '\n',
      ),
    )
  })
})

describe('Machine.reachability', () => {
  it('reports a phase no edge enters and one no edge leaves', () => {
    expect(Machine.reachability(Tickets)).toEqual({
      start: [phase.Open],
      unreachable: [phase.Archived],
      deadEnds: [phase.Archived],
      children: [],
    })
  })

  it('counts the start as entered, and walks from the states given in from', () => {
    const Archive = from(phase.Done).to(phase.Archived)
    // An edge from a phase to itself does not leave it: Archived stays a dead end.
    const Touch = from(phase.Archived).to(phase.Archived)
    const Archiving = Machine.make({
      state: Ticket,
      start: ticket('Review'),
      transitions: { Approve, Archive, Touch },
    })
    expect(Machine.reachability(Archiving)).toEqual({
      start: [phase.Review],
      unreachable: [phase.Open],
      deadEnds: [phase.Open, phase.Archived],
      children: [],
    })
    expect(Machine.reachability(Archiving, { from: [ticket('Done')] }).unreachable).toEqual([
      phase.Open,
      phase.Review,
    ])
  })

  it('refuses a machine with no start unless from gives one', () => {
    const NoStart = Machine.make({ state: Ticket, transitions: { Approve } })
    expect(() => Machine.reachability(NoStart)).toThrow(/Machine\.reachability needs a start/)
    expect(Machine.reachability(NoStart, { from: [ticket('Review')] }).start).toEqual([
      phase.Review,
    ])
  })
})

describe('Machine.phaseTable', () => {
  it('lists, per phase, where each message may lead and which are refused', () => {
    const table = Machine.phaseTable(Tickets)
    expect(table.rows[0]).toEqual({
      phase: phase.Open,
      moves: [
        { message: 'Bump', to: [phase.Open] },
        { message: 'Submit', to: [phase.Done, phase.Review, phase.Open] },
      ],
      refused: ['Approve', 'Reopen', 'Comment'],
    })
    expect(table.format()).toBe(
      [
        '| phase | Bump | Submit | Approve | Reopen | Comment |',
        '| --- | --- | --- | --- | --- | --- |',
        '| Open | Open | Done or Review or Open | refused | refused | refused |',
        '| Review | refused | refused | Done | Open | Review |',
        '| Done | refused | refused | refused | Open | refused |',
        '| Archived | refused | refused | refused | refused | refused |',
      ].join('\n'),
    )
  })

  it('refuses an edge outside its from even where the judge cannot tell its condition', () => {
    // A comparison of text may refuse (a NUL), so the guard is not judged false knowing the phase alone.
    const Settle = from(phase.Review).choose(({ state }) => [
      { when: Eq.is(state.note, 'ok'), to: phase.Done },
      { otherwise: true, to: phase.Open },
    ])
    const table = Machine.phaseTable(Machine.make({ state: Ticket, transitions: { Settle } }))
    expect(table.rows.map(row => row.refused)).toEqual([['Settle'], [], ['Settle'], ['Settle']])
  })
})

describe('what the readers refuse', () => {
  const Jump = Transition.make({
    state: Ticket,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.stage, phase.Done.name)],
  })

  it('a transition not built with from that writes the phase field', () => {
    const m = Machine.make({ state: Ticket, start: ticket('Open'), transitions: { Approve, Jump } })
    for (const read of [Machine.diagram, Machine.reachability, Machine.phaseTable]) {
      expect(() => read(m)).toThrow(
        /"Jump" writes the phase field "stage" but was not built with from/,
      )
    }
  })

  it('a machine with no transition built with from, or with the phases of two fields', () => {
    expect(() =>
      Machine.diagram(Machine.make({ state: Ticket, transitions: { Comment } })),
    ).toThrow(/Machine\.diagram: no transition of the machine was built with from/)
    const other = Machine.phases(Ticket, state => state.stage)
    const Elsewhere = other.from(other.phase.Open).to(other.phase.Done)
    expect(() =>
      Machine.phaseTable(Machine.make({ state: Ticket, transitions: { Approve, Elsewhere } })),
    ).toThrow(/"Elsewhere" moves the phases of another Machine\.phases/)
  })
})
