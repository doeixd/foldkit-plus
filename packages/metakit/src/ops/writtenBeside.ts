/**
 * A literal given for a place a value may be written to. A field its author gave nothing for is kept
 * apart from one they gave a null: a write leaves the first out where the place lets it be left out,
 * and every reader has null for both. A comparison, which only reads, writes the null (`beside.ts`).
 */
import { Option, type SchemaAST } from 'effect'
import { completedBy, type FilledIn, storedBy, writtenBy } from '../literalWhole.js'
import * as Node from '../node.js'
import { unheld } from '../unheld.js'
import { isArray, isPlainObject } from '../platform.js'
import { fieldArgs } from '../recordFields.js'
import { unionAst } from '../schemaJoin.js'
import { appendOp } from './arrOps.js'
import { besidePlace, placeOf } from './beside.js'
import type { ExprInput } from './core.js'
import { refuseMadeApart, refusePassedApart } from './passedOn.js'
import { makeOp } from './recMake.js'
import { mayBe } from './shapes.js'

/**
 * The term of `whole`, a completed literal: each record in it that was given nothing for a field is
 * made without it, as `Rec.make` makes one. A literal given every field stays one.
 */
const asGiven = (whole: unknown, filledIn: FilledIn): Node.Node => {
  const literal = Node.Lit({ value: whole })
  if (isArray(whole)) {
    const items = whole.map(item => asGiven(item, filledIn))
    return items.every(Node.$is('Lit'))
      ? literal
      : items.reduce<Node.Node>(
          (list, item) => Node.Call({ op: appendOp, args: [list, item] }),
          Node.Lit({ value: [] }),
        )
  }
  if (!isPlainObject(whole)) return literal
  const leftOut = filledIn.get(whole) ?? []
  const given = Object.entries(whole)
    .filter(([name]) => !leftOut.includes(name))
    .map(([name, value]) => [name, asGiven(value, filledIn)] as const)
  return leftOut.length === 0 && given.every(([, value]) => Node.$is('Lit')(value))
    ? literal
    : Node.Call({ op: makeOp, args: fieldArgs(given, leftOut) })
}

/**
 * As `besidePlace`, for a value a record, a list or a write is made of: a key the
 * place does not declare is left out, as the write leaves it. A table in it is its rows. The caller's value is read once: the literal is made of the copy.
 */
export const writtenBeside = (
  place: Option.Option<SchemaAST.AST>,
  value: unknown,
  at: string,
  by: typeof completedBy = writtenBy,
): Node.Node => {
  const node = besidePlace(place, unheld(value, undefined, 'literal'), at, { by, as: asGiven })
  if (Option.isSome(place)) refusePassedApart(place.value, node, value, at)
  return node
}

/** As `writtenBeside`, for a value a step stores at the place (`storedBy`). */
export const storedBeside = (
  place: Option.Option<SchemaAST.AST>,
  value: unknown,
  at: string,
): Node.Node => {
  const node = writtenBeside(place, value, at, storedBy)
  if (Option.isSome(place)) refuseMadeApart(place.value, node, value, at)
  return node
}

const armBy: typeof completedBy = (ast, literal, filledIn) =>
  mayBe(ast, literal) ? completedBy(ast, literal, filledIn) : literal

/**
 * The nodes of the arms of one choice, each literal that may be a value of the
 * others' Schemas completed as they declare it. One that may not is of
 * another kind, as the types let an arm be, and stays as written.
 */
export const armsBeside = (
  arms: ReadonlyArray<ExprInput<never, unknown>>,
  at: string,
): ReadonlyArray<Node.Node> => {
  const place = arms.map(placeOf).reduce(
    (known, each) =>
      Option.match(known, {
        onNone: () => each,
        onSome: a =>
          Option.some(Option.match(each, { onNone: () => a, onSome: b => unionAst(a, b) })),
      }),
    Option.none<SchemaAST.AST>(),
  )
  return arms.map(arm => besidePlace(place, arm, at, { by: armBy, as: asGiven }))
}
