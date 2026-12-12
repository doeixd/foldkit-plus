/**
 * SQL's update refuses at lowering what the step refuses before it reads a
 * row, in `docs/semantics.md` §6's order (the input's check, then the
 * supplied values'), and writes a row exactly where `Transition.step`
 * succeeds on it: every other refusal is one screen of the update, whose
 * order picks no first refusal. Run on SQLite over every pair of the stages
 * SQL lowers. `lowerUpdate` walks the kernel's order (`writeStepOrder.ts`).
 */
import { DatabaseSync } from 'node:sqlite'
import { Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Num, Transition } from '@doeixd/metakit'
import type { ExprInput } from '@doeixd/metakit/build'
import * as Sql from '@doeixd/metakit/sql'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Int, big: Schema.Int })
type Row = typeof Row.Type
const Input = Schema.Struct({ d: Schema.Int })
type Env = Transition.TransitionEnv<Row, typeof Input.Type, Transition.NoSupplied>
type Paths = Transition.TransitionPaths<Row, typeof Input.Type, Transition.NoSupplied>

/**
 * One refusal. `Sql.toUpdate` takes no transition with supplied values (a
 * type error), so the supplied values' check is not among them.
 */
interface Piece {
  readonly name: string
  readonly refuses: 'Input' | 'row'
  readonly input?: { readonly d: number }
  readonly when?: (paths: Paths) => ExprInput<Env, boolean | null>
  readonly value?: (paths: Paths) => ExprInput<Env, number>
  readonly emits?: (paths: Paths) => ReadonlyArray<Transition.Emitted<Env, unknown>>
}

const pieces: ReadonlyArray<Piece> = [
  { name: 'input', refuses: 'Input', input: { d: 0.5 } },
  { name: 'guard false', refuses: 'row', when: ({ state }) => Num.lt(state.n, 0) },
  { name: 'guard refused', refuses: 'row', when: ({ state }) => Num.gt(Num.add(state.big, 1), 0) },
  { name: 'write value', refuses: 'row', value: ({ state }) => Num.add(state.big, 1) },
  {
    name: 'emit value',
    refuses: 'row',
    emits: ({ state }) => [Transition.emit('E', { v: Num.sub(Num.neg(state.big), 2) })],
  },
]

/** The pieces' transition: a write of `n` (refused by a piece's value, or `n + d`). */
const transitionOf = (both: ReadonlyArray<Piece>) => {
  const when = both.find(piece => piece.when !== undefined)?.when
  const value = both.find(piece => piece.value !== undefined)?.value
  return Transition.make({
    state: Row,
    input: Input,
    ...(when === undefined ? {} : { when }),
    apply: paths => [
      Transition.set(paths.state.n, value?.(paths) ?? Num.add(paths.state.n, paths.input.d)),
    ],
    emits: paths => both.flatMap(piece => piece.emits?.(paths) ?? []),
  })
}

const cases = [[], ...pieces.map(piece => [piece])].concat(
  pieces.flatMap(first =>
    pieces.flatMap(second =>
      first === second ||
      (first.when !== undefined && second.when !== undefined) ||
      (first.value !== undefined && second.value !== undefined) ||
      (first.input !== undefined && second.input !== undefined)
        ? []
        : [[first, second]],
    ),
  ),
)

/** A refusal §6 puts before any row is read: the input's check. */
const firstAtLowering = (both: ReadonlyArray<Piece>): 'Input' | undefined =>
  both.some(piece => piece.refuses === 'Input') ? 'Input' : undefined

const db = new DatabaseSync(':memory:')
afterAll(() => db.close())
const start: Row = { id: 'r1', n: 1, big: Number.MAX_SAFE_INTEGER }

describe("SQL's update refuses and writes as the step does", () => {
  it('on every pair of the stages it lowers', () => {
    const reached = new Set<boolean>()
    for (const both of cases) {
      const name = both.map(piece => piece.name).join(' + ') || 'none'
      const transition = transitionOf(both)
      const input = both.find(piece => piece.input !== undefined)?.input ?? { d: 1 }
      const lowered = Sql.toUpdate('rows', transition, input, { dialect: 'sqlite' })
      const atLowering = firstAtLowering(both)
      if (atLowering !== undefined) {
        const why = Result.match(lowered, {
          onSuccess: () => 'lowered',
          onFailure: failure =>
            failure instanceof Transition.Refused ? failure.why._tag : failure.message,
        })
        expect({ name, why }).toEqual({ name, why: atLowering })
        continue
      }
      const update = Result.getOrThrow(lowered)
      db.exec('DROP TABLE IF EXISTS "rows"; CREATE TABLE "rows" (id TEXT, n INTEGER, big INTEGER)')
      db.prepare('INSERT INTO "rows" VALUES (?, ?, ?)').run(start.id, start.n, start.big)
      const { changes } = db.prepare(update.text).run(...update.params)
      const stepped = Transition.step(transition, start, input, {})
      expect({ name, written: Number(changes) === 1 }).toEqual({
        name,
        written: Result.isSuccess(stepped),
      })
      reached.add(Result.isSuccess(stepped))
    }
    // A row written (no refusal) and a row left (each refusal the screen holds).
    expect([...reached].sort()).toEqual([false, true])
  })
})
