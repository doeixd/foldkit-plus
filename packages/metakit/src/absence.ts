/**
 * Single kernel reading of how an Effect Schema field holds no value
 * (`Schema.Option`, `Schema.OptionFromNullOr`, `Schema.NullOr`,
 * `Schema.optionalKey`, `Schema.optional`, and their combinations).
 */
import { Option, SchemaAST } from 'effect'
import { isEffectOption } from './effectValue.js'
import { flatUnion, declaredFormsOf, type AbsenceForms } from './absenceShape.js'

export type { AbsenceForms, AbsentWrite } from './absenceShape.js'

/**
 * The absence a field's Schema declares. It is about the Schema and not about
 * data: a Schema that takes a `null` itself (`Unknown`, `Json`, a declaration)
 * declares none, and what a state may hold there is `mayHold`'s answer.
 */
export interface AbsenceInfo {
  /** Whether the Schema declares any form of absence; whether a state may hold none is `mayHold(ast).noValue`. */
  readonly declaresAbsence: boolean
  /** Whether the Schema spells a `null`; one it takes without spelling it is in `mayHold(ast).heldForms`. */
  readonly declaresNull: boolean
  /** Whether the Schema spells an `undefined`, as `declaresNull`. */
  readonly declaresUndefined: boolean
  /** The forms no place holds undeclared: a key left out, and a none. */
  readonly forms: Pick<AbsenceForms, 'none' | 'omitted'>
  /** Unwrapped inner AST with `Option`, `Null`, and `Undefined` stripped. */
  readonly inner: SchemaAST.AST
  /** The members of `inner` that hold a value: none where the field is only null or undefined. */
  readonly present: ReadonlyArray<SchemaAST.AST>
  readonly isOption: boolean
  /** `Option<Option<T>>` (two absences that would collapse into one `null`). */
  readonly isNestedOption: boolean
  /** `Option<T | null | undefined>` (none and some-of-null would read alike). */
  readonly isNullableOption: boolean
}

/** Read how `ast` declares that it holds no value, and its unwrapped inner AST. */
export const absenceOf = (ast: SchemaAST.AST): AbsenceInfo => {
  const {
    forms,
    shape: { inner: current, isOption, isNestedOption, isNullableOption },
  } = declaredFormsOf(ast)
  const { none, null: declaresNull, omitted, undefined: declaresUndefined } = forms

  return {
    declaresAbsence: declaresNull || declaresUndefined || omitted || none,
    declaresNull,
    declaresUndefined,
    forms: { none, omitted },
    inner: current,
    present: flatUnion(current).filter(
      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
    ),
    isOption,
    isNestedOption,
    isNullableOption,
  }
}

/** Normalize a held value for expression reads: `Option.none()` and `undefined` become `null`, `Option.some(v)` unwraps to `v`. */
export const readAbsent = (value: unknown): unknown => {
  const unwrapped = isEffectOption(value) ? Option.getOrNull(value) : value
  return unwrapped === undefined ? null : unwrapped
}
