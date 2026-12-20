/**
 * What a write of `null` stores at a place, from the forms of absence its
 * Schema admits (`absenceShape.formsOf`), what a null write stores there
 * (`absenceShape.absentWriteOf`) and what the place holds: the one decision
 * every writer takes. A leaf that keeps no Schema parser, so every writer
 * of the hold plan (`writeHolds.ts`: a step, `Path.set`, `Arr.with`) runs
 * the same; so too where a union holds an `Option` beside other members
 * (`storedInside`), whose tests read the members' ASTs (`typeAdmits`).
 */
import { Option, type SchemaAST } from 'effect'
import { Absent } from './absent.js'
import { readable, Refusal } from './nodeOps.js'
import { map, some } from './platform.js'
import { typeAdmits } from './typeAdmits.js'

/** The forms of absence a field's Schema admits. */
export interface AbsenceForms {
  readonly null: boolean
  readonly undefined: boolean
  /** Its key may be left out (`Schema.optionalKey`, `Schema.optional`). */
  readonly omitted: boolean
  /** It stores an `Option`, so a none, and a value inside a `Some`. */
  readonly none: boolean
}

/** The forms of absence, in the order a plan's descriptor lists the ones a place admits. */
export const absenceKinds: ReadonlyArray<keyof AbsenceForms> = [
  'none',
  'null',
  'omitted',
  'undefined',
]

/**
 * What a write of logical `null` stores at a place of `ast`: a none where it
 * holds an `Option`, a `null` where it admits one, the key left out, an
 * `undefined`, or nothing it can hold, so the write refuses.
 */
export const absentWrites = ['none', 'null', 'omit', 'undefined', 'refused'] as const

export type AbsentWrite = (typeof absentWrites)[number]

/** Whether `value` names an `AbsentWrite`, as a decoded plan's descriptor gives one. */
export const isAbsentWrite = (value: unknown): value is AbsentWrite => {
  // By index: a step runs this, and `some` would be looked up on the prototype when called.
  for (let i = 0; i < absentWrites.length; i++) if (absentWrites[i] === value) return true
  return false
}

/**
 * What a write of `null` gives where the place's key may be left out: the key
 * is left out. It is the step's own `Absent`, so a step's `putAt` deletes the
 * key the hold plan leaves out, as it does for an opaque write.
 */
export const leftOut: typeof Absent = Absent

/** The site a write's refusal of a `null` its place holds no absence for names (`nullRefused`). */
const nullSite = 'write'

/**
 * The refusal of a `null` written where its place holds no absence, or at a
 * list position whose element would leave its key out. A step reports it as
 * `Invalid` at the write's place (`refusesNull`), never as `Evaluation`.
 */
export const nullRefused = (detail: string): Refusal =>
  new Refusal({ reason: 'ill-typed', at: nullSite, detail })

/** Whether `refusal` is a write's refusal of a `null` its place cannot hold (`nullRefused`). */
export const refusesNull = (refusal: Refusal): boolean => refusal.at === nullSite

/**
 * What a write of logical `null` stores at a place whose absence `forms`
 * admits and whose null write is `write` (`absentWriteOf`): the absence the
 * place holds already where its Schema admits that form, so writing back
 * what was read keeps it; else `storedAbsence`. `hasPrevious` is false where
 * the key is left out now. A field of a record value written whole that the
 * place's record did not hold is no place a read came from: it takes
 * `storedAbsence` alone, as `Rec.make` builds it.
 */
export const heldAbsence = (
  forms: AbsenceForms,
  write: AbsentWrite,
  previous: unknown,
  hasPrevious: boolean,
): unknown => {
  if (!hasPrevious) {
    if (forms.omitted) return leftOut
  } else if (previous === undefined) {
    if (forms.undefined) return previous
  } else if (previous === null) {
    if (forms.null) return previous
    // What reads as null and is neither null nor undefined is an `Option` holding none (or a `null`).
  } else if (readable(previous) === null && forms.none) return previous
  return storedAbsence(write)
}

/**
 * How a union that holds an `Option` beside members that hold none (or
 * several `Option`s) stores a value written there, other than a null or an
 * `Option`: in an `Option` (`Option.some`) or as it is. The value read is the
 * same either way, so neither the value's form nor the previous value's says
 * which; the members' Schemas do (`storedInside`).
 */
export interface OptionBeside {
  /** The union the tests are of: two plans of one union agree (`agreedHoldPlan`). */
  readonly of: SchemaAST.AST
  /** Whether a member other than the `Option`s admits the value as it is. */
  readonly bare: (value: unknown) => boolean
  /** Whether an `Option` member admits the value as the value it holds. */
  readonly inside: (value: unknown) => boolean
}

/** Whether one of `members` admits a value, as their union's `Schema.is` asks. */
const admitsOf = (members: ReadonlyArray<SchemaAST.AST>): ((value: unknown) => boolean) => {
  const tests = map(members, typeAdmits)
  return value => some(tests, test => test(value))
}

/**
 * The tests of the union `of`, from the value Schemas of its `Option` members
 * (`insides`) and its members that hold none (`bares`); none where it holds no
 * `Option` or is one alone.
 */
export const optionBeside = (
  of: SchemaAST.AST,
  insides: ReadonlyArray<SchemaAST.AST>,
  bares: ReadonlyArray<SchemaAST.AST>,
): Option.Option<OptionBeside> =>
  insides.length === 0 || insides.length + bares.length < 2
    ? Option.none()
    : Option.some({ of, bare: admitsOf(bares), inside: admitsOf(insides) })

/**
 * Whether a written `value`, held as `kept` inside an `Option`, is stored
 * inside it at a place `beside` chooses for: where only an `Option` admits
 * it, or both do and the place holds an `Option` now, so writing back what
 * was read changes nothing. Where neither admits it, it is stored as it is,
 * for the place's Schema to refuse.
 */
export const storedInside = (
  beside: OptionBeside,
  value: unknown,
  kept: unknown,
  holdsOption: boolean,
): boolean => beside.inside(kept) && (holdsOption || !beside.bare(value))

/** What `write` stores for a `null`: a none, a `null`, the key left out (`leftOut`), an `undefined`, or a refusal where the place holds no absence. */
export const storedAbsence = (write: AbsentWrite): unknown => {
  switch (write) {
    case 'none':
      return Option.none()
    case 'null':
      return null
    case 'omit':
      return leftOut
    case 'undefined':
      return undefined
    case 'refused':
      return nullRefused('null written where the Schema holds no absence')
  }
}
