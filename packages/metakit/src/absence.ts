/**
 * Single kernel reading of how an Effect Schema field holds no value
 * (`Schema.Option`, `Schema.OptionFromNullOr`, `Schema.NullOr`,
 * `Schema.optionalKey`, `Schema.optional`, and their combinations).
 */
import { Option, SchemaAST } from 'effect'
import {
  absentWriteOf,
  flatUnion,
  formsOf,
  type AbsenceForms,
  type AbsentWrite,
} from './absenceShape.js'

export type { AbsenceForms, AbsentWrite } from './absenceShape.js'

/** What writing `null` onto a field leaves: fits, fits only where the key is absent, or is refused. */
export type NullWritePolicy = 'fits' | 'whereAbsent' | 'refused'

/** Complete absence metadata for a field's Schema AST. */
export interface AbsenceInfo {
  readonly mayBeAbsent: boolean
  readonly forms: AbsenceForms
  /** Unwrapped inner AST with `Option`, `Null`, and `Undefined` stripped. */
  readonly inner: SchemaAST.AST
  /** The members of `inner` that hold a value: none where the field is only null or undefined. */
  readonly present: ReadonlyArray<SchemaAST.AST>
  readonly isOption: boolean
  /** `Option<Option<T>>` (two absences that would collapse into one `null`). */
  readonly isNestedOption: boolean
  /** `Option<T | null | undefined>` (none and some-of-null would read alike). */
  readonly isNullableOption: boolean
  readonly nullWrite: NullWritePolicy
  /** Whether writing `null` onto a record field (`Transition.replace`, `Rec.make`, `Machine.each`) omits the key. */
  readonly omitsNull: boolean
  /** What the hold plan stores for a write of logical `null` (`absentWriteOf`). */
  readonly absentWrite: AbsentWrite
}

/** Read how `ast` holds no value, its unwrapped inner AST, and its `null` write policy. */
export const absenceOf = (ast: SchemaAST.AST): AbsenceInfo => {
  const {
    forms,
    shape: { inner: current, isOption, isNestedOption, isNullableOption },
  } = formsOf(ast)
  const mayBeAbsent = forms.null || forms.undefined || forms.omitted || forms.none
  const nullWrite: NullWritePolicy =
    forms.null || (isOption && !forms.undefined && !isNestedOption)
      ? 'fits'
      : forms.omitted && !forms.undefined
        ? 'whereAbsent'
        : 'refused'

  return {
    mayBeAbsent,
    forms,
    inner: current,
    present: flatUnion(current).filter(
      member => !SchemaAST.isNull(member) && !SchemaAST.isUndefined(member),
    ),
    isOption,
    isNestedOption,
    isNullableOption,
    nullWrite,
    omitsNull: !isOption && forms.omitted && !forms.null,
    absentWrite: absentWriteOf(ast, forms),
  }
}

/** Normalize a held value for expression reads: `Option.none()` and `undefined` become `null`, `Option.some(v)` unwraps to `v`. */
export const readAbsent = (value: unknown): unknown => {
  const unwrapped = Option.isOption(value) ? Option.getOrNull(value) : value
  return unwrapped === undefined ? null : unwrapped
}
