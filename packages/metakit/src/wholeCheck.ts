/**
 * The whole-check oracle: whether a value is a value of a Schema,
 * by Effect's own parser, and held in decoded form under the interpretation
 * that parser accepted. A step runs it on every occurrence of its contract
 * after its writes; an entry runs it on what it installs.
 *
 * The verdict and the first issue come from one type-side parse
 * (`SchemaParser.decodeUnknownExit` with default options), read through its
 * `Cause`: an issue is `Invalid`, a check that could not finish synchronously
 * is `Unavailable`, and a check that throws is `Unreadable`. Decoded form is then
 * walked on the stored value: a union under the member Effect chose (a
 * representation failure never tries the next member), a `Schema.Class`
 * instance under its field struct as well as its instance test, a keyed list,
 * a declared set, a map's keys and values, an `Option` and a
 * `Schema.Redacted` through what they hold.
 */
import { Cause, Exit, Result, Schema, SchemaAST, type SchemaIssue, SchemaParser } from 'effect'
import { asText, create, facts, find, freeze, isPlainObject, some } from './platform.js'
import { frozen } from './schemaFreeze.js'
import { aliases, copying, isStop, admissionOf, type StepAdmission, Stop } from './stateCopy.js'
import { copyUnder } from './stateCopyForms.js'
import { Segment } from './storedPath.js'
import { storedPathOf } from './wholeCheckPath.js'
import { type Outcome, passed, invalid, walkBy, WholeFailure } from './wholeWalk.js'

/** What a check caught, as text: a caller's thrown value may throw again when shown. */
const thrownText = (thrown: unknown): string => {
  try {
    return asText(thrown)
  } catch {
    return 'a value that cannot be shown'
  }
}

export { passed, WholeFailure, type Leaf, type Outcome } from './wholeWalk.js'

/** A whole check's answer: the copy it checked, which is the value, or why it failed. */
export type Checked = Result.Result<unknown, WholeFailure>

type Parse = (value: unknown) => Exit.Exit<unknown, SchemaIssue.Issue>

const parsers = facts<SchemaAST.AST, Parse>() // state: one type-side AST's parser, made once (an AST never changes); it dies with the AST

/**
 * The options every parse is given: Effect's defaults, as a frozen object
 * with no prototype, so a key `Object.prototype` holds (`disableChecks`) is
 * never read as one of them.
 */
const parseOptions: SchemaAST.ParseOptions = freeze(create(null))

/** The options of a parse that reports every issue, read only where a value is refused. */
const everyIssue: SchemaAST.ParseOptions = freeze(
  create(null, { errors: { value: 'all', enumerable: true } }),
)

const everyParser = facts<SchemaAST.AST, Parse>() // state: one type-side AST's parse reporting every issue, made once a value is refused under it; it dies with the AST

/** The options of a parse that refuses a key no struct of the Schema declares (Effect's `onExcessProperty`). */
const declaredOnly: SchemaAST.ParseOptions = freeze(
  create(null, { onExcessProperty: { value: 'error', enumerable: true } }),
)

const declaredParser = facts<SchemaAST.AST, Parse>() // state: one type-side AST's parse refusing undeclared keys, made once it is asked; it dies with the AST

const parserOf = (
  ast: SchemaAST.AST,
  made: typeof parsers,
  options: SchemaAST.ParseOptions,
): Parse => {
  const known = made.get(ast)
  if (known !== undefined) return known
  // cast: a state's type side asks no service; one that does fails its parse, read below as a defect
  const schema = Schema.make(ast) as Schema.ConstraintDecoder<unknown, never>
  const parse = SchemaParser.decodeUnknownExit(schema, options)
  made.set(ast, parse)
  return parse
}

/**
 * Whether `value`, which the whole check of `ast` passed, holds no key a
 * struct of `ast` does not declare: Effect's parse with `onExcessProperty:
 * 'error'`. A record's keys are declared by its index signature.
 */
export const holdsOnlyDeclared = (ast: SchemaAST.AST, value: unknown): boolean =>
  Exit.isSuccess(parserOf(ast, declaredParser, declaredOnly)(value))

/**
 * The issue a refusal reports: of every issue a parse reporting all of them
 * finds, the one `storedPathOf` takes at the least part of each node, so the
 * place does not follow the order fields were declared in, which no hash reads; the
 * first parse's issue where that parse refuses otherwise (a check of a later
 * part throws).
 */
const reported = (
  ast: SchemaAST.AST,
  value: unknown,
  first: SchemaIssue.Issue,
): SchemaIssue.Issue => {
  const exit = parserOf(ast, everyParser, everyIssue)(value)
  if (Exit.isSuccess(exit)) return first
  return find(exit.cause.reasons, Cause.isFailReason)?.error ?? first
}

/**
 * The one parse of `value` under the type-side `ast`, its issue translated
 * to a stored path from `value`. A check of the Schema's own that throws (a
 * filter, a transformation) refuses the value at the place parsed as
 * `Unreadable`, naming what it threw, as the copy refuses a value whose
 * reading throws.
 */
export const parse = (ast: SchemaAST.AST, value: unknown): Outcome => {
  // Effect's synchronous parse turns a check that throws into a defect of the exit.
  const exit = parserOf(ast, parsers, parseOptions)(value)
  if (Exit.isSuccess(exit)) return passed
  const reasons = exit.cause.reasons
  if (
    some(reasons, reason => Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect))
  ) {
    return Result.fail(WholeFailure.Unavailable())
  }
  const failed = find(reasons, Cause.isFailReason)
  if (failed === undefined) return threw(Cause.squash(exit.cause))
  return invalid(storedPathOf(ast, value, reported(ast, value, failed.error)))
}

const threw = (thrown: unknown): Outcome =>
  Result.fail(
    WholeFailure.Unreadable({ at: [], kind: `a value whose check threw (${thrownText(thrown)})` }),
  )

export { isPlainObject }

/** Decoded form of `value` under the type-side `ast`, which Effect's parser has accepted it by. */
export const walk = /* @__PURE__ */ walkBy(parse)

/**
 * The whole check of `value` against the Schema whose AST is `ast`, made on
 * a copy of it (`checkOfType`): Effect's type-side parse, then decoded form
 * under the interpretation it accepted. A failure's `at` is a stored path
 * from `value`.
 */
export const wholeCheck = (ast: SchemaAST.AST, value: unknown): Checked =>
  checkOfType(SchemaAST.toType(ast), value)

/** Effect's parse of `value`, then its decoded form: the whole check of a copy a check made. */
export const checkData = (type: SchemaAST.AST, value: unknown): Outcome => {
  const parsed = parse(type, value)
  return Result.isFailure(parsed) ? parsed : walk(type, value)
}

/** The failure a copy's `Stop` gives: an accessor or a property that is not data is `Invalid`; a value no copy rebuilds is `Unreadable`. */
export const stopped = (stop: Stop<Segment>): Result.Result<never, WholeFailure> =>
  Result.fail(
    stop.kind === undefined
      ? WholeFailure.Invalid({ at: stop.at })
      : WholeFailure.Unreadable({ at: stop.at, kind: stop.kind }),
  )

/**
 * The whole check of `value` against an AST already on its type side: a
 * copy of it made by one read (`stateCopy.ts`), then Effect's parse and
 * decoded form of the copy, which nothing else can reach. With the copy,
 * which is the value the check vouches for.
 */
export const checkOfType = (
  type: SchemaAST.AST,
  value: unknown,
  frame?: StepAdmission,
): Checked => {
  const state = copying()
  const copy = copyUnder(type, value, undefined, state, aliases(state, admissionOf(frame)))
  if (isStop<Segment>(copy)) return stopped(copy)
  const checked = checkData(type, copy)
  return Result.isFailure(checked) ? checked : Result.succeed(copy)
}

/** One Schema's whole check of a value, as a step holds it: the copy it checked, or why it failed. */
export type WholeCheck = (value: unknown) => Checked

/**
 * `schema`'s whole check, its type side found once. A definition hands it
 * the Schema `rebuilt` gives (`schemaRebuild.ts`), whose identified checks
 * are the ones their identities name.
 */
export const checkerOf = (schema: Schema.Top): WholeCheck => {
  const type = SchemaAST.toType(frozen(schema).ast)
  return (value, frame?: StepAdmission) => checkOfType(type, value, frame)
}
