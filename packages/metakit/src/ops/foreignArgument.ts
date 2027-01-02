/**
 * What an implementation of a custom operation is given of a value a term holds. It is written for
 * what its argument's Schema holds, so a value read at a place of that Schema goes as it is held
 * there: an instance of a class, which a term reads as the record of its fields. Every caller of an
 * operation asks here, evaluation and partial evaluation alike.
 */
import { Option, type SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { conversionOf } from '../logicalSchema.js'
import { isForeign } from '../node.js'
import type * as Node from '../node.js'
import { openedFor } from '../openedFor.js'
import { facts, some } from '../platform.js'
import { walkSchema } from '../schemaInside.js'
import { classFields } from '../classFields.js'

const lossy = /* @__PURE__ */ facts<SchemaAST.AST, boolean>() // state: whether each argument's Schema is read with a loss, asked once; it dies with its node

/** Whether a place inside a value may hold more than one of the forms a term reads as null. */
const holdsNullTwoWays = (ast: SchemaAST.AST): boolean => {
  const { declaresNull, declaresUndefined, forms } = absenceOf(ast)
  return +declaresNull + +declaresUndefined + +forms.none + +forms.omitted > 1
}

/**
 * Whether two values of `ast` may be read as one plain value, so that what a term reads does not
 * say which of them is held: a class, a part whose Schema says nothing of it, and a part held as
 * nothing in more than one form. A Schema with no end may hold any of them.
 */
const readsWithLoss = (ast: SchemaAST.AST): boolean => {
  const known = lossy.get(ast)
  if (known !== undefined) return known
  const answer =
    walkSchema([ast], part => {
      if (Option.isSome(classFields(part))) return undefined
      const given = conversionOf(part)
      return given.value === 'unknown' || some(given.inside, holdsNullTwoWays)
        ? undefined
        : given.inside
    }) !== 'all'
  lossy.set(ast, answer)
  return answer
}

/**
 * Whether argument `index` of `op` must be asked of what its place holds, since its plain value may
 * stand for more than one held value. A reader that holds only plain values asks evaluation then.
 */
export const asksHeld = (op: Node.AnyOp, index: number): boolean => {
  const ast = isForeign(op) ? op.args?.[index]?.ast : undefined
  return ast !== undefined && readsWithLoss(ast)
}

/** Argument `index` of a call of `op`, given `value` as a term holds it. */
export const argumentOf = (op: Node.ForeignOp, index: number, value: unknown): unknown =>
  openedFor(value, op.args?.[index]?.ast)
