/**
 * How a place in a state may hold no value: what its Schema declares
 * (`absenceOf`), and a `null` or an `undefined` the Schema of the value takes
 * itself (`Unknown`, `Json`, a declaration, a suspended one). `absenceOf` says
 * what is written in the Schema; a reader that decides over data asks here.
 */
import type { SchemaAST } from 'effect'
import { declaredFormsOf, type AbsenceForms, type AbsentWrite } from './absenceShape.js'
import { absentWriteOf, storedAbsence } from './absenceWrite.js'
import { takes, type Takes } from './typeAdmits.js'

/**
 * What writing `null` onto a field leaves: a state its Schema admits, the
 * field's absence stored whatever it held (`fits`, `absentWriteOf`); nothing,
 * where the field holds no absence (`refused`); or `unknown`, where a check
 * of the Schema gives no answer for the form the write stores, and a reader
 * claims neither.
 */
export type NullWritePolicy = Takes

/** How a place may hold no value, and what a write of `null` stores there. */
export interface MayHold {
  /** Whether a state may hold no value there, so that a read of it may give `null`. */
  readonly noValue: boolean
  /** The forms of absence a state may hold there: what a claim about its states allows for. */
  readonly heldForms: AbsenceForms
  /** What a write of logical `null` stores (`absentWriteOf`); `'omit'` leaves the key out. */
  readonly absentWrite: AbsentWrite
}

/** The forms `ast` declares, and those `holds` finds in what its Schema says of the absence itself. */
const formsWhere = (
  ast: SchemaAST.AST,
  holds: (answer: Takes, declared: boolean) => boolean,
): AbsenceForms => {
  const { forms } = declaredFormsOf(ast)
  return {
    null: holds(takes(ast, null), forms.null),
    undefined: holds(takes(ast, undefined), forms.undefined),
    omitted: forms.omitted,
    none: forms.none,
  }
}

/** How a place of `ast` may hold no value, whether its Schema declares the form or takes it itself. */
export const mayHold = (ast: SchemaAST.AST): MayHold => {
  const heldForms = formsWhere(ast, (answer, declared) => declared || answer !== 'refused')
  return {
    noValue: heldForms.null || heldForms.undefined || heldForms.omitted || heldForms.none,
    heldForms,
    absentWrite: absentWriteOf(ast, takenForms(ast), heldForms, declaredFormsOf(ast).shape),
  }
}

/**
 * The forms of absence the Schema of a place surely takes: what a claim that
 * an absence fits rests on. A declared form is refused only by a check around
 * it, which the readers of checks answer for.
 */
export const takenForms = (ast: SchemaAST.AST): AbsenceForms =>
  formsWhere(ast, (answer, declared) => answer === 'fits' || (declared && answer === 'refused'))

/** What a write of `null` at a place of `ast` leaves, asked of the very form it stores. */
export const nullWriteOf = (ast: SchemaAST.AST): NullWritePolicy => {
  const { noValue, absentWrite } = mayHold(ast)
  if (!noValue || absentWrite === 'refused' || absentWrite === 'unsaid') return 'refused'
  // A key left out is no value for the Schema to refuse; a form it refuses is a declared one.
  return absentWrite !== 'omit' && takes(ast, storedAbsence(absentWrite)) === 'unknown'
    ? 'unknown'
    : 'fits'
}
