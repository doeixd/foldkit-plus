/**
 * What a write of `null` stores at a place, from the forms of absence its
 * Schema admits (`absenceShape.declaredFormsOf`), what a null write stores there
 * (`absentWriteOf`) and what the place holds: the one decision
 * every writer takes. A leaf that keeps no Schema parser, so every writer
 * of the hold plan (`writeHolds.ts`: a step, `Path.set`, `Arr.with`) runs
 * the same; so too where a union holds an `Option` beside other members
 * (`storedInside`), whose tests read the members' ASTs (`typeAdmits`).
 */
import { flatUnion } from './schemaUnion.js'
import { Option, SchemaAST } from 'effect'
import { isEffectOption } from './effectValue.js'
import { Absent } from './absent.js'
import { Refusal } from './nodeOps.js'
import {
  absenceOver,
  type Before,
  heldBefore,
  KeyLeftOut,
  unsaidAt,
  unsaidDetail,
  unsaidSiteAt,
  unsaidSite,
} from './placeBefore.js'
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
 * `undefined`, or nothing it can hold, so the write refuses. `'unsaid'`: it holds
 * an `Option` of a value that may itself be absent, so a `null` says neither a none
 * nor which `Some` was meant, and the write refuses that too.
 */
export const absentWrites = ['none', 'null', 'omit', 'undefined', 'refused', 'unsaid'] as const

export type AbsentWrite = (typeof absentWrites)[number]

/** The first admitted storage form for a logical null, in writer precedence order. */
export const writtenForm = (taken: AbsenceForms): AbsentWrite | undefined => {
  if (taken.none) return 'none'
  if (taken.null) return 'null'
  if (taken.omitted) return 'omit'
  if (taken.undefined) return 'undefined'
  return undefined
}

/**
 * What a write of logical `null` stores at a place of `ast` (`AbsentWrite`): the
 * first form its Schema surely takes, and else one its states may hold. A
 * declaration that is no `Option` and takes no `null` keeps it, for that Schema
 * to refuse.
 */
export const absentWriteOf = (
  ast: SchemaAST.AST,
  taken: AbsenceForms,
  held: AbsenceForms,
  { isNestedOption, isNullableOption }: { isNestedOption: boolean; isNullableOption: boolean },
): AbsentWrite => {
  if (isNestedOption || isNullableOption) return 'unsaid'
  const written = writtenForm(taken)
  if (written !== undefined) return written
  if (held.null) return 'null'
  if (held.undefined) return 'undefined'
  return some(
    flatUnion(ast),
    member =>
      SchemaAST.isUnknown(member) || SchemaAST.isAny(member) || SchemaAST.isDeclaration(member),
  )
    ? 'null'
    : 'refused'
}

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

/** Whether `refusal` is a write's of a `null` that does not say which absence is meant (`'unsaid'`). */
export const refusesUnsaid = (refusal: Refusal): boolean => refusal.at === unsaidSite

/** Both a step and a row patch know the target the hold plan cannot name. */
export const refusalAtTarget = (refusal: Refusal, target: ReadonlyArray<string>): Refusal =>
  refusesUnsaid(refusal)
    ? new Refusal({
        reason: refusal.reason,
        at: unsaidSiteAt(target),
        detail: unsaidAt(target, refusal.detail),
      })
    : refusal

/** Whether `refusal` is a write's refusal of a `null` its place cannot hold (`nullRefused`). */
export const refusesNull = (refusal: Refusal): boolean => refusal.at === nullSite

/** What stood at a place, as a read of it (`readAt`) gives it. */
export const beforeOf = (read: Option.Option<unknown>): Before =>
  Option.isSome(read) ? heldBefore(read.value) : KeyLeftOut

/**
 * What a write of logical `null` stores at a place whose absence `forms`
 * admits and whose null write is `write` (`absentWriteOf`), over what stood
 * there (`absenceOver`): a none that stood there is kept as it is.
 */
export const heldAbsence = (forms: AbsenceForms, write: AbsentWrite, before: Before): unknown => {
  const stores = absenceOver(before, write, form => forms[form], isNone)
  return stores === 'none' && isNone(before) ? before : storedAbsence(stores)
}

const isNone = (value: unknown): boolean => isEffectOption(value) && Option.isNone(value)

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
    case 'unsaid':
      return new Refusal({ reason: 'ill-typed', at: unsaidSite, detail: unsaidDetail })
  }
}
