import { Effect, Result } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { Dialog, DialogMachine, phase } from '../src/dialog/index.js'

const closed = { saved: 'hello', draft: 'hello', phase: phase.Closed.name }
const run = (
  state: typeof Dialog.Type,
  ...messages: ReadonlyArray<Machine.MessageOf<typeof DialogMachine.transitions>>
) =>
  messages.reduce((current, message) => Machine.update(DialogMachine, current, message)[0], state)

describe('the dialog of plan §5.2 on a literal phase field', () => {
  it('closes at once when nothing changed, and asks first when the draft did', () => {
    expect(run(closed, { _tag: 'Open', input: {} }, { _tag: 'RequestClose', input: {} })).toEqual(
      closed,
    )
    const asking = run(
      closed,
      { _tag: 'Open', input: {} },
      { _tag: 'Edit', input: { value: 'hello, world' } },
      { _tag: 'RequestClose', input: {} },
    )
    expect(asking).toEqual({ saved: 'hello', draft: 'hello, world', phase: 'Confirming' })
    expect(run(asking, { _tag: 'Discard', input: {} })).toEqual(closed)
    expect(run(asking, { _tag: 'Save', input: {} })).toEqual({
      saved: 'hello, world',
      draft: 'hello, world',
      phase: 'Closed',
    })
    expect(run(asking, { _tag: 'KeepEditing', input: {} }).phase).toBe('Editing')
  })

  it('refuses a message its phase does not take', () => {
    const refused = Machine.dispatch(DialogMachine, closed, { _tag: 'Discard', input: {} })
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Guard')
  })

  it('generates its state diagram', () => {
    expect(Machine.diagram(DialogMachine)).toBe(
      [
        'stateDiagram-v2',
        '  Closed',
        '  Editing',
        '  Confirming',
        '  [*] --> Closed',
        '  Closed --> Editing: Open',
        '  Editing --> Editing: Edit',
        '  Editing --> Closed: RequestClose when (state.draft == state.saved)',
        '  Editing --> Confirming: RequestClose otherwise',
        '  Confirming --> Editing: KeepEditing',
        '  Confirming --> Closed: Discard',
        '  Editing --> Closed: Save',
        '  Confirming --> Closed: Save',
      ].join('\n'),
    )
  })

  it('reaches every phase from its start and leaves every phase', () => {
    expect(Machine.reachability(DialogMachine)).toEqual({
      start: [phase.Closed],
      unreachable: [],
      deadEnds: [],
      children: [],
    })
  })

  it('generates its phase-by-message table', () => {
    expect(Machine.phaseTable(DialogMachine).format()).toBe(
      [
        '| phase | Open | Edit | RequestClose | KeepEditing | Discard | Save |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        '| Closed | Editing | refused | refused | refused | refused | refused |',
        '| Editing | refused | Editing | Closed or Confirming | refused | refused | Closed |',
        '| Confirming | refused | refused | refused | Editing | Closed | Closed |',
      ].join('\n'),
    )
  })

  it('refuses a start that breaks the invariant, where the machine is defined', () => {
    expect(() =>
      Machine.make({
        state: Dialog,
        start: { saved: 'hello', draft: 'unsaved', phase: phase.Closed.name },
        transitions: DialogMachine.transitions,
      }),
    ).toThrow(/Machine\.make start is not a state of the machine/)
  })

  it('proves both halves of the invariant: the start holds it and every transition keeps it', async () => {
    const report = await Effect.runPromise(Prove.machine(DialogMachine))
    expect(report.startChecked).toBe(true)
    expect(report.entries.map(entry => [entry.tag, entry.status])).toEqual([
      ['Open', 'proved'],
      ['Edit', 'proved'],
      ['RequestClose', 'proved'],
      ['KeepEditing', 'proved'],
      ['Discard', 'proved'],
      ['Save', 'proved'],
    ])
    expect(report.ok).toBe(true)
    expect(report.format()).toMatch(/^START checked against the state Schema\n/)
  })
})
