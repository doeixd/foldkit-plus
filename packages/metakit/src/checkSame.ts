/**
 * Whether two checks refuse the same values, and what a check, or a
 * declaration, is known by: the part of `sameValues` (`schemaSame.ts`) that
 * needs no walk of a Schema, for a page that compares checks alone. A check
 * may hold Schemas of its own; the walk that compares those is handed in.
 */
import { Data, Option, type Schema, SchemaAST } from 'effect'
import { DOMAIN_ANNOTATION_KEY } from './domain/annotation.js'
import { isAuthentic } from './made.js'
import * as Node from './node.js'
import {
  KEYED_ANNOTATION_KEY,
  REFINEMENT_ANNOTATION_KEY,
  SET_ANNOTATION_KEY,
} from './pathSchemaLists.js'
import { sameData } from './sameData.js'
import { priorAt } from './stateCopyMarks.js'

/** Where in the first Schema an answer was found: field names, `[0]`, `[]` and `[key]`, outermost first. */
export type SchemaPlace = ReadonlyArray<string>

/**
 * What `sameValues` answers. Only `Same` supports a claim about the values.
 *
 * - `Same`: every value one admits, the other admits.
 * - `Differs`: they are written differently at `at`. That is about how they
 *   are written: they may admit the same values all the same, as a union does
 *   with its members in another order.
 * - `Unknown`: at `at` stands something that can be compared only by an
 *   identity it does not have, and `why` names it.
 */
export type SameValues = Data.TaggedEnum<{
  Same: {}
  Differs: { readonly at: SchemaPlace }
  Unknown: { readonly at: SchemaPlace; readonly why: string }
}>
export const SameValues = /* @__PURE__ */ Data.taggedEnum<SameValues>()

export const Same: SameValues = /* @__PURE__ */ SameValues.Same()

type Annotated = { readonly annotations?: Schema.Annotations.Annotations | undefined }

export const annotation = (of: Annotated, key: string): unknown => priorAt(of.annotations, key)

/** The first answer that is not `Same`. */
export const each = <A>(items: ReadonlyArray<A>, compare: (item: A, at: number) => SameValues) => {
  for (let at = 0; at < items.length; at++) {
    const answer = compare(items[at]!, at)
    if (!SameValues.$is('Same')(answer)) return answer
  }
  return Same
}

interface Identity {
  readonly id: string
  readonly payload: unknown
  readonly schemas: ReadonlyArray<SchemaAST.AST>
}

/** What a check or a declaration is known by: its representation, never its `meta` or its `identifier`. */
const identityOf = (of: Annotated): Option.Option<Identity> => {
  const held = annotation(of, 'representation')
  const id = priorAt(held, 'id')
  if (typeof id !== 'string') return Option.none()
  // cast: Effect writes `schemas` as a list of ASTs, and leaves it out where a check holds none
  const schemas = (priorAt(held, 'schemas') ?? []) as ReadonlyArray<SchemaAST.AST>
  return Option.some({ id, payload: priorAt(held, 'payload') ?? null, schemas })
}

/**
 * Every annotation Effect defines that says nothing of which values a Schema
 * admits: words about it and about its errors, what a JSON Schema of it says,
 * its own hooks for encoding, comparing, drawing and printing a value, which `Schema.Option` and its like make anew at each call, and what
 * `Sets.of` and `Arr.keyed` hold of their members, which are parameters too.
 * An annotation not listed counts, so a new hook of Effect's can cost a `Same`
 * and never give a wrong one.
 */
const ABOUT = {
  title: undefined,
  description: undefined,
  documentation: undefined,
  expected: undefined,
  message: undefined,
  messageMissingKey: undefined,
  messageUnexpectedKey: undefined,
  examples: undefined,
  default: undefined,
  readOnly: undefined,
  writeOnly: undefined,
  format: undefined,
  contentEncoding: undefined,
  contentMediaType: undefined,
  contentSchema: undefined,
  identifier: undefined,
  toCodec: undefined,
  toCodecJson: undefined,
  toCodecStringTree: undefined,
  toCodecIso: undefined,
  toCodecArbitrary: undefined,
  toEquivalence: undefined,
  toFormatter: undefined,
  toJsonSchema: undefined,
  toCode: undefined,
  arbitraryConstraint: undefined,
  [KEYED_ANNOTATION_KEY]: undefined,
  [SET_ANNOTATION_KEY]: undefined,
}

const readable = ({ annotations }: Annotated) => ({ ...annotations, ...ABOUT })

/** Where a node holds annotations: its own, its place's, and its checks', on whose last `annotate` writes. */
interface Read extends Annotated {
  readonly context?: Annotated | undefined
  readonly checks?: ReadonlyArray<Read> | undefined
}

/** Whether two nodes read alike, their checks aside. */
const ownAlike = (a: Read, b: Read): boolean =>
  (a.annotations === b.annotations || sameData(readable(a), readable(b))) &&
  (a.context === b.context || sameData(readable(a.context ?? {}), readable(b.context ?? {})))

/**
 * Whether a function given node `a` reads the annotations it would read of
 * `b`: a filter and a declaration's own parser are each handed their node, so
 * one function may refuse other values on another. The nodes beneath are the
 * caller's to ask of. Those in `ABOUT`, the order of fields and how a value
 * is encoded are left out: a function that decides by one of those is not told.
 */
export const readAlike = (a: Read, b: Read): boolean => {
  if (a === b) return true
  const [mine, theirs] = [a.checks ?? [], b.checks ?? []]
  return (
    ownAlike(a, b) &&
    mine.length === theirs.length &&
    mine.every((check, i) => readAlike(check, theirs[i]!))
  )
}

/** How the Schemas two checks hold are compared, by who has a walk of Schemas to compare them with. */
export type HeldSchemas = (a: SchemaAST.AST, b: SchemaAST.AST) => SameValues

/** Two things with an identity, by it; with none, by the function each runs, where `alike` says it reads one thing of both. */
export const sameIdentity = (
  a: Annotated & { readonly run?: unknown },
  b: Annotated & { readonly run?: unknown },
  alike: () => boolean,
  what: string,
  at: SchemaPlace,
  held: HeldSchemas,
): SameValues => {
  const [mine, theirs] = [identityOf(a), identityOf(b)]
  if (
    Option.isNone(mine) &&
    Option.isNone(theirs) &&
    a.run !== undefined &&
    a.run === b.run &&
    alike()
  ) {
    return Same
  }
  if (Option.isNone(mine) || Option.isNone(theirs)) {
    return SameValues.Unknown({ at, why: `${what} with no representation identity` })
  }
  const [x, y] = [mine.value, theirs.value]
  return x.id === y.id && sameData(x.payload, y.payload) && x.schemas.length === y.schemas.length
    ? each(x.schemas, (schema, i) => held(schema, y.schemas[i]!))
    : SameValues.Differs({ at })
}

export const sameDomain = (a: Annotated, b: Annotated): boolean =>
  sameData(annotation(a, DOMAIN_ANNOTATION_KEY), annotation(b, DOMAIN_ANNOTATION_KEY))

const isPlainGroup = (check: SchemaAST.Check<unknown>): check is SchemaAST.FilterGroup<unknown> =>
  check._tag === 'FilterGroup' &&
  Option.isNone(identityOf(check)) &&
  annotation(check, DOMAIN_ANNOTATION_KEY) === undefined

/** The checks with each group that only groups opened. */
const opened = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
): ReadonlyArray<SchemaAST.Check<unknown>> =>
  (checks ?? []).flatMap(check => (isPlainGroup(check) ? opened(check.checks) : [check]))

const isRule = (value: unknown): value is Node.Node => isAuthentic('node', value)

const checkWithin = (
  a: SchemaAST.Check<unknown>,
  b: SchemaAST.Check<unknown>,
  alike: () => boolean,
  at: SchemaPlace,
  held: HeldSchemas,
): SameValues => {
  if (!sameDomain(a, b)) return SameValues.Differs({ at })
  const [ruleA, ruleB] = [
    annotation(a, REFINEMENT_ANNOTATION_KEY),
    annotation(b, REFINEMENT_ANNOTATION_KEY),
  ]
  if (ruleA !== undefined && ruleB !== undefined) {
    if (!isRule(ruleA) || !isRule(ruleB))
      return SameValues.Unknown({ at, why: 'a refinement rule this copy did not make' })
    return Node.sameTerm(ruleA, ruleB) ? Same : SameValues.Differs({ at })
  }
  if (a._tag === 'FilterGroup' && b._tag === 'FilterGroup' && Option.isNone(identityOf(a))) {
    return checksWithin(a.checks, b.checks, alike, at, held)
  }
  return sameIdentity(a, b, alike, 'a check', at, held)
}

export const checksWithin = (
  a: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  b: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  alike: () => boolean,
  at: SchemaPlace,
  held: HeldSchemas,
): SameValues => {
  const [mine, theirs] = [opened(a), opened(b)]
  return mine.length === theirs.length
    ? each(mine, (check, i) => checkWithin(check, theirs[i]!, alike, at, held))
    : SameValues.Differs({ at })
}

/** A check and the node it stands on, which a filter is handed when it runs. */
type PlacedCheck = { readonly check: SchemaAST.Check<any>; readonly on: SchemaAST.AST }

/** What Effect says are a node's annotations, those of its last check where it has one, less what a check says of itself. */
const resolved = (ast: SchemaAST.AST) => ({
  ...readable({ annotations: SchemaAST.resolve(ast) }),
  representation: undefined,
  '~structural': undefined,
})

/**
 * `readAlike` of two nodes of which one may have the other's checks and then
 * more, as a Schema a caller narrowed has. A function that decides by which
 * checks stand after its own is not told.
 */
const readAlikeNarrowed = (a: SchemaAST.AST, b: SchemaAST.AST): boolean => {
  const [mine, theirs] = [a.checks ?? [], b.checks ?? []]
  const shared = Math.min(mine.length, theirs.length)
  return (
    ownAlike(a, b) &&
    mine.slice(0, shared).every((check, i) => readAlike(check, theirs[i]!)) &&
    sameData(resolved(a), resolved(b))
  )
}

/** What a node is made of. */
const PARTS = [
  '_tag',
  'propertySignatures',
  'indexSignatures',
  'elements',
  'rest',
  'types',
  'typeParameters',
  'parts',
  'thunk',
]

/**
 * Whether two checks refuse the same values: by their identities, never by
 * their `meta`. With no walk of Schemas here, what a check holds, and for one
 * known by its function alone what its node is made of, must be one object.
 * One node may have more checks than the other: `Sku` and `Sku` narrowed.
 */
export const sameCheck = (a: PlacedCheck, b: PlacedCheck): SameValues =>
  checkWithin(
    a.check,
    b.check,
    () =>
      readAlikeNarrowed(a.on, b.on) &&
      PARTS.every(part => priorAt(a.on, part) === priorAt(b.on, part)),
    [],
    (x, y) =>
      x === y ? Same : SameValues.Unknown({ at: [], why: 'a check over a Schema of its own' }),
  )
