/**
 * How a value of a history becomes JSON and is read back, in one place. Between
 * Effect's codec and the text a secret is one symbol, `HIDDEN`, which no record,
 * text or JSON of a Schema takes: so in a union with a record that spells the
 * marker, a secret and that record are two things at every step. It is made by
 * the codec at a secret's own place (`historyRedact.ts`), and leaves this module
 * as the marker in a text, or as the absence of the secret in a value.
 */
import {
  Effect,
  Match,
  Option,
  Redacted,
  Result,
  Schema,
  SchemaAST,
  SchemaGetter,
  SchemaIssue,
} from 'effect'
import { SECRET_STAND_IN } from './redactedStandIn.js'
import { escapeWireValue, HELD_NULL, HIDDEN, unescapeWireValue, wireLeaf } from './historyEscape.js'
import { isUnsaid, UNSAID } from './historyMember.js'
import { wholeCheckAstFor } from './historyRedactedMarkers.js'
import { holdsPart } from './heldParts.js'
import { misplacedSecret } from './historySecretsWritten.js'
import { isEffectRedacted } from './effectValue.js'
import { isPlainRecord } from './transitionObserveSchema.js'
import { facts } from './platform.js'
import { checkOfType, holdsOnlyDeclared } from './wholeCheck.js'

type Secret = Redacted.Redacted<unknown>

const Hidden = wireLeaf((u): u is typeof HIDDEN => u === HIDDEN)

/**
 * What a secret is read back as, since no text holds its content: absent, as a state holds it, or a
 * secret whose content is gone, as the writes of a history hold it, which say where one was written.
 */
export type SecretsRead = 'absent' | 'stand-in'

/**
 * A secret as its JSON, in an `Option`, beside a null, and under a key that may be left out. A key's
 * is absent by being left out, so the codec of a value that is a secret itself reads the stand-in.
 */
export const secretLinks = (read: SecretsRead) => ({
  option: Schema.link<Option.Option<Secret>>()(
    Schema.Union([
      Schema.Struct({ _tag: Schema.Literal('None') }),
      Schema.Struct({ _tag: Schema.Literal('Some'), value: Hidden }),
    ]),
    {
      decode: SchemaGetter.transform(json =>
        Match.valueTags(json, {
          None: () => Option.none(),
          Some: () => (read === 'absent' ? Option.none() : Option.some(SECRET_STAND_IN)),
        }),
      ),
      encode: SchemaGetter.transform(held =>
        Option.isSome(held)
          ? ({ _tag: 'Some', value: HIDDEN } as const)
          : ({ _tag: 'None' } as const),
      ),
    },
  ),
  nullable: Schema.link<Secret | null>()(Schema.Union([Schema.Null, Hidden]), {
    decode: SchemaGetter.transform(json =>
      json !== null && read === 'stand-in' ? SECRET_STAND_IN : null,
    ),
    encode: SchemaGetter.transform(held => (held === null ? null : HIDDEN)),
  }),
  key: Schema.link<Secret>()(Hidden, {
    decode:
      read === 'stand-in' ? SchemaGetter.transform(() => SECRET_STAND_IN) : SchemaGetter.omit(),
    encode: SchemaGetter.transform(() => HIDDEN),
  }),
})

const HeldNull = wireLeaf((u): u is typeof HELD_NULL => u === HELD_NULL)
const HeldUndefined = wireLeaf((u): u is undefined => u === undefined)

/**
 * JSON has one `null` for a null and an `undefined`, so of a union that takes
 * both one is read back as the other. Which of them a bare `null` means is what
 * the codec of `union` itself reads it as, as it always did; these are two more
 * members, which take the form that is lost and write it as an envelope: both
 * forms where it reads a bare `null` as neither, as a `oneOf` does. It is asked at the first value, when a Schema that holds itself is whole.
 */
export const lostNullish = (union: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const codec = Schema.make<Schema.Codec<unknown>>(union)
  let known: ReadonlyArray<null | undefined> | undefined
  const find = (): ReadonlyArray<null | undefined> => {
    const bare = Schema.decodeUnknownResult(Schema.toCodecJson(codec))(null)
    const isBare = (form: null | undefined) => Result.isSuccess(bare) && bare.success === form
    return [null, undefined].filter(form => !isBare(form) && Schema.is(codec)(form))
  }
  const isLost = (form: null | undefined): boolean => {
    known ??= Result.getOrElse(Result.try(find), () => [])
    return known.includes(form)
  }
  return [
    Schema.declare((u): u is null => u === null && isLost(null), {
      toCodecJson: () =>
        Schema.link<null>()(HeldNull, {
          decode: SchemaGetter.transform(() => null),
          encode: SchemaGetter.transform(() => HELD_NULL),
        }),
    }).ast,
    Schema.declare((u): u is undefined => u === undefined && isLost(undefined), {
      toCodecJson: () =>
        Schema.link<undefined>()(HeldUndefined, {
          decode: SchemaGetter.transform(() => undefined),
          encode: SchemaGetter.transform(() => undefined),
        }),
    }).ast,
  ]
}

/** Whether `issue` only says that a value is not the form of absence `lostNullish` takes. */
const isOfLostNullish = (issue: SchemaIssue.Issue): boolean =>
  'issue' in issue
    ? isOfLostNullish(issue.issue)
    : issue._tag === 'InvalidType' &&
      (issue.ast === HeldNull.ast || issue.ast === HeldUndefined.ast)

/** Whether `u` is a live secret, or what stands for one. */
const isSecret = (u: unknown): boolean => u === HIDDEN || isEffectRedacted(u)

/** Whether `u` is a secret, or stands for a value: no record of a caller's is one. */
const isOurs = (u: unknown): boolean => u === HELD_NULL || isSecret(u)

/**
 * `ast`, which takes no secret: a record takes any object that lacks no key of
 * it, a live secret among them, and one that declares no key hands on whatever
 * is under it, so there no secret may be at any depth.
 */
export const takingNoSecret = (ast: SchemaAST.AST): SchemaAST.AST => {
  const keyless =
    !SchemaAST.isObjects(ast) ||
    (ast.propertySignatures.length === 0 && ast.indexSignatures.length === 0)
  return Schema.make<Schema.Codec<unknown>>(ast).check(
    Schema.makeFilter(u => (keyless ? !holdsPart(u, isOurs) : !isOurs(u))),
  ).ast
}

/** Each codec's own way to write, which says why it refuses a value. */
const writers = facts<
  Schema.Codec<unknown, unknown>,
  (value: unknown) => Result.Result<unknown, string>
>() // state: each entry dies with its codec

const MISFIT = 'value does not match schema'

// Unescaping makes a fresh record at each position. Only a rejected record can
// be an old secret. A sibling with identical text may already have decoded as data.
const rejectedMarkers = (failure: SchemaIssue.Issue, escaped: ReadonlySet<unknown>) => {
  const markers = new Set<unknown>()
  const visit = (issue: SchemaIssue.Issue): void => {
    if (issue._tag === 'InvalidType' && issue.ast === Hidden.ast && escaped.has(issue.input)) {
      markers.add(issue.input)
    }
    if ('issue' in issue) visit(issue.issue)
    // A failed union branch says nothing about which fields its siblings accepted.
    if (
      issue._tag === 'AnyOf' &&
      issue.issues.filter(each => !isOfLostNullish(each)).length > 1 &&
      !escaped.has(issue.input)
    )
      return
    if ('issues' in issue) issue.issues.forEach(visit)
  }
  visit(failure)
  return markers
}

const legacySecrets = (plain: unknown, rejected: ReadonlySet<unknown>): unknown => {
  if (rejected.has(plain)) return HIDDEN
  if (Array.isArray(plain)) return plain.map(item => legacySecrets(item, rejected))
  if (!isPlainRecord(plain)) return plain
  return Object.fromEntries(
    Object.entries(plain).map(([key, item]) => [key, legacySecrets(item, rejected)]),
  )
}

/**
 * The codec of a value of `ast` that `rewritten` writes: a value is held to the
 * whole of its Schema first, and what was written to every secret in it last.
 * With `standIns` it takes the stand-in of a secret too (`historyRedactedMarkers.ts`).
 */
export const closedCodec = (
  ast: SchemaAST.AST,
  rewritten: SchemaAST.AST,
  standIns: boolean,
): Schema.Codec<unknown, unknown> => {
  const inner = Schema.toCodecJson(Schema.make<Schema.Codec<unknown>>(rewritten))
  const decode = Schema.decodeUnknownSync(inner)
  const encode = Schema.encodeUnknownSync(inner)
  const checked = wholeCheckAstFor(ast, standIns)
  const write = (value: unknown): Result.Result<unknown, string> => {
    try {
      const whole = checkOfType(checked, value)
      if (Result.isFailure(whole)) return Result.fail(MISFIT)
      if (!holdsOnlyDeclared(checked, whole.success)) {
        return Result.fail('value has excess properties')
      }
      const wire = encode(whole.success, { onExcessProperty: 'error' })
      const misplaced = misplacedSecret(whole.success, wire, ast)
      if (Option.isSome(misplaced)) {
        return Result.fail(`a secret would not be hidden at ${misplaced.value}`)
      }
      // The absence of a secret may be no value where the secret was one, as in a union that
      // takes one member alone: such a text would be written and never read.
      if (holdsPart(wire, isSecret)) {
        const absent = checkOfType(checked, decode(wire, { onExcessProperty: 'error' }))
        if (Result.isFailure(absent)) return Result.fail(MISFIT)
      }
      return Result.succeed(escapeWireValue(wire))
    } catch {
      return Result.fail(MISFIT)
    }
  }
  const readValue = Schema.decodeUnknownResult(inner)
  const read = (wire: unknown): Result.Result<unknown, string> => {
    const escaped = new Set<unknown>()
    const plain = unescapeWireValue(wire, escaped)
    if (Result.isFailure(plain)) return Result.fail(plain.failure.detail)
    try {
      if (escaped.size === 0)
        return Result.mapError(
          readValue(plain.success, { onExcessProperty: 'error' }),
          ({ issue }) => (isUnsaid(issue) ? UNSAID : MISFIT),
        )
      const now = readValue(plain.success, {
        onExcessProperty: 'error',
        errors: 'all',
        reportInput: true,
      })
      if (Result.isSuccess(now)) return Result.succeed(now.success)
      const rejected = rejectedMarkers(now.failure.issue, escaped)
      if (rejected.size === 0) return Result.fail(isUnsaid(now.failure.issue) ? UNSAID : MISFIT)
      return Result.succeed(
        decode(legacySecrets(plain.success, rejected), { onExcessProperty: 'error' }),
      )
    } catch {
      return Result.fail(MISFIT)
    }
  }
  const asked = (answer: Result.Result<unknown, string>) =>
    Effect.mapError(Effect.fromResult(answer), message => new SchemaIssue.InvalidValue({ message }))
  const codec: Schema.Codec<unknown, unknown> = Schema.Unknown.pipe(
    Schema.decodeTo(Schema.Unknown, {
      decode: SchemaGetter.transformEffect((wire: unknown) => asked(read(wire))),
      encode: SchemaGetter.transformEffect((value: unknown) => asked(write(value))),
    }),
  )
  writers.set(codec, write)
  return codec
}

/** `value` as `codec` writes it, or why it is refused: of a secret its place, and nothing of its value. */
export const writtenBy = (
  codec: Schema.Codec<unknown, unknown>,
  value: unknown,
): Result.Result<unknown, string> => {
  const write = writers.get(codec)
  return write === undefined ? Result.fail(MISFIT) : write(value)
}
