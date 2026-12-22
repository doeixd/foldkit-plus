/**
 * The checks a reader runs, rebuilt from their identities. A check with an
 * identity (`representation: { id, payload }`) hashes by that identity alone
 * (`schemaInterface.ts`), so every reader keyed by the hash runs the check
 * the identity names, rebuilt here, never the function the author attached:
 * a filter labelled as a check it does not make answers as its label says,
 * as its hash does. Effect's own `Schema.is*` constructors rebuild standard
 * checks directly, and MetaKit's constructors rebuild its own. A filter with no
 * identity keeps its function. A check whose `id` no reviver here rebuilds is
 * refused, naming it, where its Schema is taken.
 */
import { Result, Schema, SchemaAST, SchemaParser } from 'effect'
import { make as idOf } from './domain/id.js'
import { schema as ordinal } from './domain/ordinal.js'
import { schema as noNul } from './domain/text.js'
import { refusesLoneSurrogate } from './domain/wellFormed.js'
import { create, facts, protoOf } from './platform.js'
import { frozen } from './schemaFreeze.js'
import { priorAt } from './stateCopy.js'

/** A check reviver, its payload erased at this collection's boundary. */
interface Reviver<P = any> {
  readonly id: string
  readonly payloadSchema: Schema.Decoder<P>
  readonly revive: (args: {
    readonly payload: P
    readonly schemas: ReadonlyArray<Schema.Top>
    readonly annotations: Schema.Annotations.Filter | undefined
  }) => SchemaAST.Check<any>
}

const makeReviver = <P>(
  id: string,
  payloadSchema: Schema.Decoder<P>,
  revive: Reviver<P>['revive'],
): Reviver => ({ id, payloadSchema, revive })

/**
 * The check a MetaKit constructor adds last to the Schema it builds, which
 * is its own: its identity is read off it, so it is written in one place, the
 * constructor's module.
 */
const madeBy = (schema: Schema.Top): SchemaAST.Filter<any> => {
  const checks = SchemaAST.toType(schema.ast).checks ?? []
  const own = checks[checks.length - 1]
  if (own === undefined || own._tag !== 'Filter') {
    throw new Error("[metakit] a MetaKit constructor's Schema ends in no check of its own")
  }
  return own
}

const idOfCheck = (check: SchemaAST.Check<any>): string =>
  String(priorAt(priorAt(check.annotations, 'representation'), 'id'))

/** A reviver of a check MetaKit makes once, with no payload: that check, under the annotations given. */
const fixed = (made: SchemaAST.Filter<any>): Reviver =>
  makeReviver(idOfCheck(made), Schema.Null, ({ annotations }) =>
    annotations === undefined ? made : made.annotate(annotations),
  )

/** A reviver for an Effect standard check taking no payload (`Schema.Null`). */
const nullR = (make: (annotations?: Schema.Annotations.Filter) => SchemaAST.Filter<any>): Reviver =>
  makeReviver(idOfCheck(make()), Schema.Null, ({ annotations }) => make(annotations))

/** Revivers for Effect standard checks taking one named field of a shared value Schema. */
const fieldGroup = <T>(
  valueSchema: Schema.Decoder<T>,
  sample: T,
  entries: ReadonlyArray<
    readonly [string, (value: T, annotations?: Schema.Annotations.Filter) => SchemaAST.Filter<any>]
  >,
): ReadonlyArray<Reviver> =>
  entries.map(([field, make]) =>
    makeReviver(
      idOfCheck(make(sample)),
      Schema.Struct({ [field]: valueSchema }),
      ({ payload, annotations }) => make(payload[field]!, annotations),
    ),
  )

const naturalRange = Schema.Struct({ minimum: Schema.Natural, maximum: Schema.Natural })

/** A reviver for an Effect standard check taking `{ minimum, maximum }` natural bounds. */
const rangeR = (
  make: (
    minimum: number,
    maximum: number,
    annotations?: Schema.Annotations.Filter,
  ) => SchemaAST.Filter<any>,
): Reviver =>
  makeReviver(idOfCheck(make(0, 0)), naturalRange, ({ payload, annotations }) =>
    make(payload.minimum, payload.maximum, annotations),
  )

const optionalTrue = Schema.optional(Schema.Literal(true))

/** A reviver for an Effect `isBetween*` check with optional exclusive flags. */
const betweenR = <T>(
  bound: Schema.Decoder<T>,
  sample: T,
  make: (
    options: {
      readonly minimum: T
      readonly maximum: T
      readonly exclusiveMinimum?: boolean | undefined
      readonly exclusiveMaximum?: boolean | undefined
    },
    annotations?: Schema.Annotations.Filter,
  ) => SchemaAST.Filter<any>,
): Reviver =>
  makeReviver(
    idOfCheck(make({ minimum: sample, maximum: sample })),
    Schema.Struct({
      minimum: bound,
      maximum: bound,
      exclusiveMinimum: optionalTrue,
      exclusiveMaximum: optionalTrue,
    }),
    ({ payload, annotations }) => make(payload, annotations),
  )

const patternPayload = Schema.Struct({
  source: Schema.String,
  flags: Schema.String,
}).check(
  Schema.makeFilter(payload => {
    try {
      const regExp = new globalThis.RegExp(payload.source, payload.flags)
      return regExp.source === payload.source && regExp.flags === payload.flags
    } catch {
      return false
    }
  }),
)

const patternReviver: Reviver = makeReviver(
  idOfCheck(Schema.isPattern(/(?:)/)),
  patternPayload,
  ({ payload, annotations }) =>
    Schema.isPattern(new globalThis.RegExp(payload.source, payload.flags), annotations),
)

const uuidReviver: Reviver = makeReviver(
  idOfCheck(Schema.isUUID()),
  Schema.Struct({
    version: Schema.Union([Schema.Literals([1, 2, 3, 4, 5, 6, 7, 8]), Schema.Null]),
  }),
  ({ payload, annotations }) => Schema.isUUID(payload.version ?? undefined, annotations),
)

const propertyNamesReviver: Reviver = makeReviver(
  idOfCheck(Schema.isPropertyNames(Schema.String)),
  Schema.Null,
  ({ schemas, annotations }) => Schema.isPropertyNames(schemas[0]!, annotations),
)

/**
 * `Id.make`'s check: a text identifier's (its payload holds `minLength`) as
 * `Id.make` makes it from the payload, or a structured key's, which refuses
 * nothing.
 */
const idReviver: Reviver = makeReviver(
  idOfCheck(madeBy(idOf('_'))),
  Schema.Struct({
    entity: Schema.String,
    minLength: Schema.optional(Schema.Number),
    maxLength: Schema.optional(Schema.Number),
    prefix: Schema.optional(Schema.String),
  }),
  ({ payload: { entity, minLength, maxLength, prefix }, annotations }) => {
    if (minLength === undefined) return Schema.makeFilter(() => undefined, annotations)
    const made = madeBy(
      idOf(entity, {
        minLength,
        ...(maxLength === undefined ? {} : { maxLength }),
        ...(prefix === undefined ? {} : { prefix }),
      }),
    )
    return annotations === undefined ? made : made.annotate(annotations)
  },
)

const epoch = new Date(0)

/** Every check reviver this module holds, by the `id` it rebuilds. */
const revivers: ReadonlyMap<string, Reviver> = new Map( // state: filled at load, never changed
  [
    ...[
      Schema.isTrimmed,
      Schema.isStringFinite,
      Schema.isStringBigInt,
      Schema.isStringSymbol,
      Schema.isGUID,
      Schema.isULID,
      Schema.isAscii,
      Schema.isBase64,
      Schema.isBase64Url,
      Schema.isUppercased,
      Schema.isLowercased,
      Schema.isCapitalized,
      Schema.isUncapitalized,
      Schema.isFinite,
      Schema.isInt,
      Schema.isUnique,
      Schema.isUniqueKey,
    ].map(nullR),
    ...[
      Schema.isBetweenLength,
      Schema.isBetweenCodePoints,
      Schema.isBetweenSize,
      Schema.isBetweenProperties,
    ].map(rangeR),
    ...fieldGroup(Schema.String, '', [
      ['startsWith', Schema.isStartingWith],
      ['endsWith', Schema.isEndingWith],
      ['includes', Schema.isIncluding],
    ]),
    ...fieldGroup(Schema.Finite, 1, [
      ['exclusiveMinimum', Schema.isGreaterThan],
      ['minimum', Schema.isGreaterThanOrEqualTo],
      ['exclusiveMaximum', Schema.isLessThan],
      ['maximum', Schema.isLessThanOrEqualTo],
      ['divisor', Schema.isMultipleOf],
    ]),
    ...fieldGroup(Schema.Natural, 0, [
      ['minLength', Schema.isMinLength],
      ['maxLength', Schema.isMaxLength],
      ['minCodePoints', Schema.isMinCodePoints],
      ['maxCodePoints', Schema.isMaxCodePoints],
      ['minSize', Schema.isMinSize],
      ['maxSize', Schema.isMaxSize],
      ['minProperties', Schema.isMinProperties],
      ['maxProperties', Schema.isMaxProperties],
    ]),
    ...fieldGroup(Schema.Date, epoch, [
      ['exclusiveMinimum', Schema.isGreaterThanDate],
      ['minimum', Schema.isGreaterThanOrEqualToDate],
      ['exclusiveMaximum', Schema.isLessThanDate],
      ['maximum', Schema.isLessThanOrEqualToDate],
    ]),
    ...fieldGroup(Schema.BigInt, 0n, [
      ['exclusiveMinimum', Schema.isGreaterThanBigInt],
      ['minimum', Schema.isGreaterThanOrEqualToBigInt],
      ['exclusiveMaximum', Schema.isLessThanBigInt],
      ['maximum', Schema.isLessThanOrEqualToBigInt],
    ]),
    betweenR(Schema.Finite, 0, Schema.isBetween),
    betweenR(Schema.Date, epoch, Schema.isBetweenDate),
    betweenR(Schema.BigInt, 0n, Schema.isBetweenBigInt),
    patternReviver,
    uuidReviver,
    propertyNamesReviver,
    fixed(madeBy(noNul)),
    fixed(refusesLoneSurrogate),
    fixed(madeBy(ordinal)),
    idReviver,
  ].map(reviver => [reviver.id, reviver] as const),
)

/** `annotations` without the identity, as Effect's revival hands a reviver the rest. */
const ordinary = (
  annotations: Schema.Annotations.Filter | undefined,
): Schema.Annotations.Filter | undefined => {
  if (annotations === undefined) return undefined
  const { representation: _, ...rest } = annotations
  return rest
}

type Decode = (payload: unknown) => Result.Result<unknown, unknown>

const decoders = facts<Reviver, Decode>() // state: a reviver's payload decoder, made the first time a check of its id is rebuilt

/**
 * The decoder of `reviver`'s payloads. A check's constructor writes its
 * payload as JSON (a `Date` as its text), as Effect's revival reads it.
 */
const payloadOf = (reviver: Reviver): Decode => {
  const known = decoders.get(reviver)
  if (known !== undefined) return known
  const made = SchemaParser.decodeUnknownResult(Schema.toCodecJson(reviver.payloadSchema))
  decoders.set(reviver, made)
  return made
}

/** The check `identity` names, rebuilt by its reviver; a throw naming an id no reviver here holds. */
const revive = (
  identity: unknown,
  annotations: Schema.Annotations.Filter | undefined,
): SchemaAST.Check<any> => {
  const id = priorAt(identity, 'id')
  const reviver = typeof id === 'string' ? revivers.get(id) : undefined
  if (reviver === undefined) {
    throw new Error(
      `[metakit] the check ${String(id)} cannot be rebuilt: a check runs as the check its identity names, and MetaKit rebuilds Effect's standard checks and its own`,
    )
  }
  const payload = payloadOf(reviver)(priorAt(identity, 'payload'))
  if (Result.isFailure(payload)) {
    throw new Error(`[metakit] the check ${id} holds a payload its reviver refuses`)
  }
  const held = priorAt(identity, 'schemas')
  const schemas = Array.isArray(held)
    ? held.map((ast: SchemaAST.AST) => Schema.make<Schema.Top>(rebuiltType(ast)))
    : []
  return reviver.revive({ payload: payload.success, schemas, annotations: ordinary(annotations) })
}

const rebuildCheck = (check: SchemaAST.Check<any>): SchemaAST.Check<any> => {
  switch (check._tag) {
    case 'Filter': {
      const identity = priorAt(check.annotations, 'representation')
      // An aborted filter is rebuilt unaborted: a check's verdict and its place do not read it.
      return identity === undefined ? check : revive(identity, check.annotations)
    }
    case 'FilterGroup': {
      const identity = priorAt(check.annotations, 'representation')
      if (identity !== undefined) return revive(identity, check.annotations)
      // cast: a map of the group's non-empty list of checks is non-empty
      const checks = check.checks.map(rebuildCheck) as [
        SchemaAST.Check<any>,
        ...Array<SchemaAST.Check<any>>,
      ]
      return checks.every((each, at) => each === check.checks[at])
        ? check
        : Schema.makeFilterGroup(checks, check.annotations)
    }
    default:
      return check satisfies never
  }
}

/** Effect's own map of a node's children (`SchemaAST.ts`), on every node that has them at run time, absent from the published declarations. */
interface Recurs {
  readonly recur: (recur: (ast: SchemaAST.AST) => SchemaAST.AST) => SchemaAST.AST
}

const done = facts<SchemaAST.AST, SchemaAST.AST>() // state: a type-side node's rebuild, made once (an AST never changes); it dies with the node

const rebuild = (ast: SchemaAST.AST): SchemaAST.AST => {
  const known = done.get(ast)
  if (known !== undefined) return known
  // cast: see `Recurs`; a suspended node's map is lazy, so a cycle ends at this memo
  const below = 'recur' in ast ? (ast as unknown as Recurs).recur(rebuild) : ast
  const checks = ast.checks?.map(rebuildCheck)
  const made =
    checks === undefined || checks.every((each, at) => each === ast.checks![at])
      ? below
      : // A node with checks of its own copied as Effect copies one (`replaceChecks`).
        Object.assign(create(protoOf(below)), below, { checks })
  done.set(ast, made)
  // A rebuilt node's checks are the ones their identities name already.
  done.set(made, made)
  return made
}

/**
 * The type side of `ast` with every identified check replaced by the check
 * its identity names, made once per node and frozen: what a step, a
 * machine's entry check and `checkOf` run. A node whose checks all rebuild
 * to themselves is itself. Throws, naming the id, for a check no reviver
 * here rebuilds.
 */
export const rebuiltType = (ast: SchemaAST.AST): SchemaAST.AST =>
  frozen({ ast: rebuild(SchemaAST.toType(ast)) }).ast

/** `schema`'s type side as `rebuiltType` gives it: the Schema a definition hands each check it builds. */
export const rebuilt = (schema: Schema.Top): Schema.Top =>
  Schema.make<Schema.Top>(rebuiltType(schema.ast))

/** The check identities this module rebuilds, for parity tests against Effect's reviver table. */
export const reviverIds = (): ReadonlyArray<string> => [...revivers.keys()]
