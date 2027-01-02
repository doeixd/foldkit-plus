import { Option } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Temporal from '../src/temporal.js'

interface UndoState {
  readonly items: ReadonlyArray<string>
  readonly undoBuffer: string | null
  readonly restored: boolean
}

const initial: UndoState = {
  items: [],
  undoBuffer: 'deleted-todo',
  restored: false,
}

const expireVsRestore = Temporal.obligation({
  name: 'expire-vs-restore',
  over: ['ExpireUndo', 'Restore'],
  shows: 'ExpireUndo and Restore racing never both lose the item and mark it restored',
})
const UndoProtocol = Temporal.protocol([expireVsRestore])

describe('Temporal.protocol (Phase 9 Bout 9.5)', () => {
  it('reports open obligations before discharge, holds when guarded, and breaks with a seed when unguarded', () => {
    // Open while undischarged.
    expect(Temporal.undischarged([expireVsRestore], [])).toHaveLength(1)

    // Guarded: Restore only restores when undoBuffer is still present.
    const guardedDischarge = UndoProtocol.discharge(
      expireVsRestore,
      {
        initial: () => initial,
        steps: [
          {
            name: 'expire',
            of: 'ExpireUndo',
            run: s => ({ ...s, undoBuffer: null }),
          },
          {
            name: 'restore',
            of: 'Restore',
            run: s =>
              s.undoBuffer === null
                ? s
                : { items: [...s.items, s.undoBuffer], undoBuffer: null, restored: true },
          },
        ],
        holds: s =>
          !s.restored || s.items.length === 1
            ? Option.none()
            : Option.some('restored without item'),
      },
      { seed: 7, runs: 20 },
    )
    expect(Temporal.WalkResult.$is('Held')(guardedDischarge.result)).toBe(true)
    expect(Temporal.undischarged([expireVsRestore], [guardedDischarge])).toEqual([])

    // Removing the guard breaks the invariant with a reproducible seed.
    const unguardedDischarge = UndoProtocol.discharge(
      expireVsRestore,
      {
        initial: () => initial,
        steps: [
          {
            name: 'expire',
            of: 'ExpireUndo',
            run: s => ({ ...s, undoBuffer: null }),
          },
          {
            name: 'restore',
            of: 'Restore',
            run: s => ({
              items: s.undoBuffer === null ? s.items : [...s.items, s.undoBuffer],
              undoBuffer: null,
              restored: true,
            }),
          },
        ],
        holds: s =>
          !s.restored || s.items.length === 1
            ? Option.none()
            : Option.some('restored without item'),
      },
      { seed: 7, runs: 20 },
    )
    expect(Temporal.WalkResult.$is('Broken')(unguardedDischarge.result)).toBe(true)
    expect(Temporal.undischarged([expireVsRestore], [unguardedDischarge])).toHaveLength(1)
  })
  it('names its obligations and refuses a discharge of another', () => {
    expect(UndoProtocol.names).toEqual(['expire-vs-restore'])
    const another = Temporal.obligation({
      name: 'expire-vs-restore',
      over: ['ExpireUndo'],
      shows: 'a look-alike with the same name',
    })
    const scenario = {
      initial: () => initial,
      steps: [{ name: 'expire', of: 'ExpireUndo', run: (s: UndoState) => s }],
      holds: () => Option.none<string>(),
    }
    // @ts-expect-error the look-alike is no obligation of the protocol
    expect(() => UndoProtocol.discharge(another, scenario)).toThrow(
      'obligation "expire-vs-restore" is not in the protocol [expire-vs-restore]',
    )
  })

  it('makes a hand-written discharge from the obligation, which names it', () => {
    const result = Temporal.WalkResult.Held({ seed: 1, runs: 1 })
    const made = Temporal.discharged(expireVsRestore, { result })
    expect(made).toEqual({ obligation: 'expire-vs-restore', result })
    expect(Temporal.undischarged([expireVsRestore], [made])).toEqual([])
  })
})
