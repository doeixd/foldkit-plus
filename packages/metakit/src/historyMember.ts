/**
 * What a union wrote, where two of its members read the text as different
 * values: a set and a list that hold the same have one JSON, as a date and its
 * text do. Such a text is written with the member it is of (`Said`), and one
 * that does not say is refused, so no reader chooses. Every other text stands
 * alone, as it always did.
 */
import { Effect, Option, Result, Schema, SchemaAST, SchemaGetter, SchemaIssue } from 'effect'
import { optionInner } from './absenceShape.js'
import { historySetOf } from './collectionOrigin.js'
import { withContextAndChecks } from './historyBudget.js'
import { Said, wireLeaf } from './historyEscape.js'
import { liveDifference } from './journalSame.js'
import { keyedListOf } from './pathSchema.js'
import { facts } from './platform.js'
import { flatUnion, holdsNothing } from './schemaUnion.js'
import { tagsOfStructs } from './variantTags.js'
import { mapOf } from './wholeCheckForms.js'

/** Why a text is refused that an older format, or a hand, wrote without its member. */
export const UNSAID =
  'two members of a union read this text apart, and it does not say which wrote it; say it as {"_id":"metakit/Member","member":<its place in the union, from 0>,"value":<the text>} in the format written now, or start a new log from the state it should hold'

/** A value whose text is the value itself, whichever member reads it. */
const isItsText = (ast: SchemaAST.AST): boolean =>
  holdsNothing(ast) ||
  SchemaAST.isString(ast) ||
  SchemaAST.isNumber(ast) ||
  SchemaAST.isBoolean(ast) ||
  SchemaAST.isLiteral(ast) ||
  SchemaAST.isTemplateLiteral(ast) ||
  SchemaAST.isEnum(ast) ||
  SchemaAST.isNever(ast)

/** A value whose text is a list or a record. */
const isInParts = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isObjects(ast) ||
  SchemaAST.isArrays(ast) ||
  historySetOf(ast) !== undefined ||
  Option.isSome(mapOf(ast)) ||
  Option.isSome(keyedListOf(ast)) ||
  Option.isSome(optionInner(ast))

/** Whether two members of `union` could read one text apart; false only where none can. */
export const mayReadApart = (union: SchemaAST.Union): boolean => {
  // A null beside one union: that union says the member itself.
  if (union.types.filter(member => !holdsNothing(member)).length < 2) return false
  const members = flatUnion(union).filter(member => !holdsNothing(member))
  const others = members.filter(member => !isItsText(member))
  if (others.length === 0) return false
  if (others.length === 1) return !isInParts(others[0]!)
  return !(others.every(SchemaAST.isObjects) && Option.isSome(tagsOfStructs(others)))
}

/** Whether two readings of one text are one value; the content of a secret is in no text. */
const alike = (a: unknown, b: unknown): boolean =>
  Option.isNone(liveDifference(a, b, { secrets: { withheld: () => {} }, unread: 'apart' }))

type Read = Result.Result<unknown, Schema.SchemaError>

/** What the members that take a text read it as, and whether that is one value. */
interface Readings {
  readonly of: ReadonlyArray<Read>
  readonly first: Option.Option<unknown>
  readonly apart: boolean
}

const PRECISE = { onExcessProperty: 'error' } as const

/**
 * `whole`, a union as a history rewrites it, whose `members` stand in the order
 * the Schema declares them: the same values, written so that each is read back
 * as the member it is.
 */
export const sayingMember = (
  whole: SchemaAST.AST,
  members: ReadonlyArray<SchemaAST.AST>,
): SchemaAST.AST => {
  const typed = Schema.make<Schema.Codec<unknown>>(whole)
  const is = Schema.is(typed)
  // Built at the first value, when a Schema that holds itself is whole.
  const build = () => {
    const codecOf = (ast: SchemaAST.AST) => {
      const codec = Schema.toCodecJson(Schema.make<Schema.Codec<unknown>>(ast))
      return {
        is: Schema.is(Schema.make<Schema.Codec<unknown>>(ast)),
        read: Schema.decodeUnknownResult(codec),
        write: Schema.encodeUnknownResult(codec),
      }
    }
    return { all: codecOf(whole), each: members.map(codecOf) }
  }
  let built: ReturnType<typeof build> | undefined
  const codecs = () => (built ??= build())

  // A member inside another is read once for each text, not once for each member above it.
  const known = facts<object, Readings>() // state: what each text was read as; it dies with the text
  const readings = (text: unknown): Readings => {
    const kept = typeof text === 'object' && text !== null ? known.get(text) : undefined
    if (kept !== undefined) return kept
    const of = codecs().each.map(({ read }) => read(text, PRECISE))
    const [first, ...others] = of.filter(Result.isSuccess)
    const made: Readings = {
      of,
      first: Option.map(Option.fromUndefinedOr(first), ({ success }) => success),
      apart: first !== undefined && others.some(each => !alike(first.success, each.success)),
    }
    if (typeof text === 'object' && text !== null) known.set(text, made)
    return made
  }

  const refused = (message: string) => Effect.fail(new SchemaIssue.InvalidValue({ message }))
  const asked = (answer: Read) => Effect.mapError(Effect.fromResult(answer), ({ issue }) => issue)
  /** A null, an `undefined` and what stands for one or for a secret: `whole` says what each is. */
  const isBare = (part: unknown): boolean =>
    part === null || part === undefined || typeof part === 'symbol'

  /** Whether `text` is written with its member: another reads it too, or it says one of a union inside, whose place is not this union's. */
  const isOwed = (text: unknown): boolean => text instanceof Said || readings(text).apart

  const encode = (value: unknown, options: SchemaAST.ParseOptions) => {
    const { all, each } = codecs()
    if (isBare(value)) return asked(all.write(value, options))
    let taken: Option.Option<readonly [member: number, text: unknown]> = Option.none()
    for (const [member, codec] of each.entries()) {
      if (!codec.is(value)) continue
      const text = codec.write(value, PRECISE)
      if (Result.isFailure(text)) continue
      const read = readings(text.success).of[member]!
      const same = Result.isSuccess(read) && alike(read.success, value)
      if (same || Option.isNone(taken)) taken = Option.some([member, text.success])
      if (same) break
    }
    if (Option.isNone(taken)) return asked(all.write(value, options))
    const [member, text] = taken.value
    return Effect.succeed(isOwed(text) ? new Said(member, text) : text)
  }

  const decode = (text: unknown, options: SchemaAST.ParseOptions) => {
    if (text instanceof Said) {
      const read = readings(text.text).of[text.member]
      return read === undefined || !isOwed(text.text)
        ? refused('a text says a member it is not one of several of')
        : asked(read)
    }
    if (isBare(text)) return asked(codecs().all.read(text, options))
    const { first, apart } = readings(text)
    if (apart) return refused(UNSAID)
    return Option.match(first, {
      // Read again for its reason, which says where a secret was looked for.
      onNone: () => asked(codecs().all.read(text, options)),
      onSome: value => Effect.succeed(value),
    })
  }

  const link = Schema.link<unknown>()(
    wireLeaf((_): _ is unknown => true),
    {
      decode: SchemaGetter.transformEffect(decode),
      encode: SchemaGetter.transformEffect(encode),
    },
  )
  return withContextAndChecks(Schema.declare(is, { toCodecJson: () => link }).ast, {
    ...whole,
    checks: undefined,
  })
}

/** `detail`, a text refused with `error`, and that it does not say its member where that is why. Nothing else of the error is said: it may show a value. */
export const refusedText = (detail: string, error: unknown): string =>
  Schema.isSchemaError(error) && isUnsaid(error.issue) ? `${detail}: ${UNSAID}` : detail

/** Whether `issue` says, at any depth, that a text does not say its member. */
export const isUnsaid = (issue: SchemaIssue.Issue): boolean =>
  (issue._tag === 'InvalidValue' && issue.annotations?.['message'] === UNSAID) ||
  ('issue' in issue && isUnsaid(issue.issue)) ||
  ('issues' in issue && issue.issues.some(isUnsaid))
