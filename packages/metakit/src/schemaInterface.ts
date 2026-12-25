/**
 * A Schema's interface: what a definition reading a value of it relies on,
 * written as a canonical value a hash covers. It is a projection of Effect's `SchemaRepresentation` of the Schema's
 * decoded side: types, literals, optional keys, unions, identified checks and
 * `metakit/domain` metadata stay; names and documentation go. The rules are in
 * `docs/semantics.md` ("The interface of a Schema").
 */
import { Effect, Match, Option, type Schema, SchemaAST, SchemaRepresentation } from 'effect'
import { noHash, noReads, tableWith } from './artifactTable.js'
import { CODEC_VERSION, type EncodeError } from './artifactSchema.js'
import { collectionIdentified, ownValue } from './collectionOrigin.js'
import { DOMAIN_ANNOTATION_KEY } from './domain/annotation.js'
import { REFINEMENT_ANNOTATION_KEY } from './exprRules.js'
import { digest, domains, type Digest, type Hashable, Unhashable } from './hash.js'
import type * as Node from './node.js'
import { sameData } from './sameData.js'

/** The canonical interface of a Schema, as `schemaInterface` writes it. */
export type SchemaInterface = Hashable

/** Hash of a Schema's interface (`sha256:<hex>`, domain `metakit/schema@2`). */
export type SchemaFingerprint = Digest<'schema'>

type Failure = Unhashable | EncodeError

interface Walk {
  readonly declarations: ReadonlyMap<unknown, string>
  readonly references: SchemaRepresentation.References
  /** The references being expanded, outermost first: a reference met again is a cycle. */
  readonly expanding: ReadonlyArray<string>
}

const place = (where: string): string => (where === '' ? 'the root' : where)

const unidentified = (what: string, where: string, expected: unknown): Unhashable => {
  const found = `${what} at ${place(where)}`
  return new Unhashable({
    reason: 'unidentified',
    detail: `${found}${typeof expected === 'string' ? ` (expected: ${expected})` : ''}`,
    unidentified: found,
  })
}

const field = (where: string, name: string): string => (where === '' ? name : `${where}.${name}`)

// cast: annotations are untyped; canonical JSON refuses, as `'leaf'`, what is not JSON.
const domainOf = (annotations: Schema.Annotations.Annotations | undefined): Hashable | undefined =>
  annotations?.[DOMAIN_ANNOTATION_KEY] as Hashable | undefined

interface Body {
  readonly rep: SchemaRepresentation.Representation
  readonly walk: Walk
  /** The domain of the outermost suspend that names one. */
  readonly domain: Hashable | undefined
}

/** What stands past the suspends and references at `rep`; a reference already being expanded is where it ends. */
const bodyOf = (rep: SchemaRepresentation.Representation, walk: Walk): Body => {
  let at: Body = { rep, walk, domain: undefined }
  for (;;) {
    const { rep, walk, domain } = at
    if (rep._tag === 'Suspend') {
      at = { rep: rep.thunk, walk, domain: domain ?? domainOf(rep.annotations) ?? undefined }
      continue
    }
    if (rep._tag !== 'Reference' || walk.expanding.includes(rep.$ref)) return at
    const expanding = [...walk.expanding, rep.$ref]
    at = { rep: walk.references[rep.$ref]!, walk: { ...walk, expanding }, domain }
  }
}

/** The domain a representation holds itself; a reference being expanded is what it names. */
const ownDomain = ({ rep, walk }: Body): Hashable | undefined => {
  if (rep._tag !== 'Reference') return domainOf(rep.annotations)
  const named = bodyOf(rep, { ...walk, expanding: [] }).rep
  return Match.value(named).pipe(
    Match.tag('Reference', () => undefined),
    Match.orElse(({ annotations }) => domainOf(annotations)),
  )
}

const projectAll = (
  reps: ReadonlyArray<SchemaRepresentation.Representation>,
  where: (index: number) => string,
  walk: Walk,
): Effect.Effect<ReadonlyArray<Hashable>, Failure> =>
  Effect.forEach(reps, (rep, index) => project(rep, where(index), walk))

const projectCheck = (
  check: SchemaRepresentation.Check,
  where: string,
  walk: Walk,
): Effect.Effect<Hashable, Failure> => {
  const domain = domainOf(check.annotations)
  const identity = check.representation
  if (identity !== undefined) {
    return Effect.map(
      identity.schemas === undefined
        ? Effect.succeed(undefined)
        : projectAll(identity.schemas, () => where, walk),
      schemas => ({ id: identity.id, payload: identity.payload, schemas, domain }),
    )
  }
  return Match.valueTags(check, {
    FilterGroup: group =>
      Effect.map(
        Effect.forEach(group.checks, inner => projectCheck(inner, where, walk)),
        checks => ({ group: checks, domain }),
      ),
    Filter: filter => {
      const rule = filter.annotations?.[REFINEMENT_ANNOTATION_KEY]
      if (rule === undefined) {
        return Effect.fail(
          unidentified(
            'a check with no representation identity',
            where,
            filter.annotations?.expected,
          ),
        )
      }
      // A rule's artifact holds no interfaces: it reads the value it refines, whose interface holds the rule.
      // cast: `Expr.refine` stores its rule's `Node` under this key (`exprRules.ts`).
      return tableWith([rule as Node.Node], noReads).pipe(
        Effect.catchTag('UnsupportedNodeError', error => Effect.fail(noHash(error))),
        Effect.map(table => ({
          rule: { codecVersion: CODEC_VERSION, nodes: table.entries },
          domain,
        })),
      )
    },
  })
}

const checksOf = (
  checks: ReadonlyArray<SchemaRepresentation.Check>,
  where: string,
  walk: Walk,
): Effect.Effect<ReadonlyArray<Hashable>, Failure> =>
  Effect.forEach(checks, check => projectCheck(check, where, walk))

/** The fields every keyword shares: its tag, checks and domain metadata. */
const keyword = (
  rep: {
    readonly _tag: string
    readonly checks: ReadonlyArray<SchemaRepresentation.Check>
    readonly annotations?: Schema.Annotations.Annotations | undefined
  },
  where: string,
  walk: Walk,
  extra: Readonly<Record<string, Hashable | undefined>> = {},
): Effect.Effect<Hashable, Failure> =>
  Effect.map(checksOf(rep.checks, where, walk), checks => ({
    _tag: rep._tag,
    checks,
    domain: domainOf(rep.annotations),
    ...extra,
  }))

const project = (
  rep: SchemaRepresentation.Representation,
  where: string,
  walk: Walk,
): Effect.Effect<Hashable, Failure> =>
  Match.valueTags(rep, {
    Reference: ({ $ref }) => {
      const index = walk.expanding.lastIndexOf($ref)
      if (index !== -1) {
        return Effect.succeed({ _tag: 'Recursive', depth: walk.expanding.length - 1 - index })
      }
      return project(walk.references[$ref]!, where, {
        ...walk,
        expanding: [...walk.expanding, $ref],
      })
    },
    // Past every suspend, so that only a domain other than the body's own leaves a mark.
    Suspend: suspend => {
      const body = bodyOf(suspend, walk)
      const of = project(body.rep, where, body.walk)
      return body.domain === undefined || sameData(body.domain, ownDomain(body))
        ? of
        : Effect.map(of, of => ({ _tag: 'Suspend', domain: body.domain, of }))
    },
    Declaration: declaration => {
      const identity = declaration.representation
      const id = walk.declarations.get(identity)
      if (identity === undefined || id === undefined) {
        return Effect.fail(
          unidentified(
            'a declaration with no representation identity',
            where,
            declaration.annotations?.expected,
          ),
        )
      }
      return Effect.flatMap(
        projectAll(declaration.typeParameters, index => `${where}<${index}>`, walk),
        typeParameters =>
          keyword(declaration, where, walk, {
            id,
            payload: identity.payload,
            typeParameters,
          }),
      )
    },
    Null: rep => keyword(rep, where, walk),
    Undefined: rep => keyword(rep, where, walk),
    Void: rep => keyword(rep, where, walk),
    Never: rep => keyword(rep, where, walk),
    Unknown: rep => keyword(rep, where, walk),
    Any: rep => keyword(rep, where, walk),
    Number: rep => keyword(rep, where, walk),
    Boolean: rep => keyword(rep, where, walk),
    BigInt: rep => keyword(rep, where, walk),
    Symbol: rep => keyword(rep, where, walk),
    ObjectKeyword: rep => keyword(rep, where, walk),
    String: rep => {
      const content = rep.content
      if (content === undefined) return keyword(rep, where, walk)
      return Effect.flatMap(
        content.schema === undefined
          ? Effect.succeed(undefined)
          : project(content.schema, where, walk),
        schema => keyword(rep, where, walk, { content: { mediaType: content.mediaType, schema } }),
      )
    },
    Literal: rep =>
      keyword(rep, where, walk, {
        literal: typeof rep.literal === 'bigint' ? { bigint: String(rep.literal) } : rep.literal,
      }),
    UniqueSymbol: rep => {
      const key = Symbol.keyFor(rep.symbol)
      return key === undefined
        ? Effect.fail(unidentified('a unique symbol not made with Symbol.for', where, undefined))
        : keyword(rep, where, walk, { key })
    },
    Enum: rep => keyword(rep, where, walk, { values: rep.enums.map(([, value]) => value) }),
    TemplateLiteral: rep =>
      Effect.flatMap(
        projectAll(rep.parts, () => where, walk),
        parts => keyword(rep, where, walk, { parts }),
      ),
    Arrays: rep =>
      Effect.flatMap(
        Effect.all({
          elements: Effect.forEach(rep.elements, (element, index) =>
            Effect.map(project(element.type, `${where}[${index}]`, walk), type => ({
              isOptional: element.isOptional,
              type,
            })),
          ),
          rest: projectAll(rep.rest, () => `${where}[]`, walk),
        }),
        ({ elements, rest }) => keyword(rep, where, walk, { elements, rest }),
      ),
    Objects: rep =>
      Effect.flatMap(
        Effect.all({
          properties: Effect.forEach(
            [...rep.propertySignatures].sort((a, b) =>
              String(a.name) < String(b.name) ? -1 : String(a.name) > String(b.name) ? 1 : 0,
            ),
            property => {
              const name = property.name
              if (typeof name !== 'string') {
                return Effect.fail(
                  unidentified(`the key ${String(name)}, which is not a string,`, where, undefined),
                )
              }
              return Effect.map(project(property.type, field(where, name), walk), type => ({
                name,
                type,
                isOptional: property.isOptional,
              }))
            },
          ),
          indexSignatures: Effect.forEach(rep.indexSignatures, index =>
            Effect.all({
              parameter: project(index.parameter, `${where}[key]`, walk),
              type: project(index.type, field(where, '*'), walk),
            }),
          ),
        }),
        ({ properties, indexSignatures }) =>
          keyword(rep, where, walk, { properties, indexSignatures }),
      ),
    Union: rep =>
      Effect.flatMap(
        projectAll(rep.types, index => `${where}|${index}`, walk),
        types => keyword(rep, where, walk, { types, mode: rep.options?.mode }),
      ),
  })

interface Place {
  readonly ast: SchemaAST.AST
  readonly where: string
}

/** The Schemas `ast` is made of, each with its place. */
const partsAt = ({ ast, where }: Place): ReadonlyArray<Place> => {
  const each = (asts: ReadonlyArray<SchemaAST.AST>, at: (index: number) => string) =>
    asts.map((ast, index) => ({ ast, where: at(index) }))
  if (SchemaAST.isSuspend(ast)) return [{ ast: ast.thunk(), where }]
  if (SchemaAST.isDeclaration(ast)) return each(ast.typeParameters, i => `${where}<${i}>`)
  if (SchemaAST.isTemplateLiteral(ast)) return each(ast.parts, () => where)
  if (SchemaAST.isUnion(ast)) return each(ast.types, i => `${where}|${i}`)
  if (SchemaAST.isArrays(ast)) {
    return [...each(ast.elements, i => `${where}[${i}]`), ...each(ast.rest, () => `${where}[]`)]
  }
  if (SchemaAST.isObjects(ast)) {
    return [
      ...ast.propertySignatures.map(({ name, type }) => ({
        ast: type,
        where: field(where, String(name)),
      })),
      ...ast.indexSignatures.flatMap(({ parameter, type }) => [
        { ast: parameter, where: `${where}[key]` },
        { ast: type, where: field(where, '*') },
      ]),
    ]
  }
  return []
}

/** The Schemas that `checks` hold, a group's own among them. */
const heldBy = (checks: ReadonlyArray<SchemaAST.Check<any>>): ReadonlyArray<SchemaAST.AST> =>
  checks.flatMap(check => [
    ...(check.annotations?.representation?.schemas ?? []),
    ...Match.valueTags(check, { Filter: () => [], FilterGroup: group => heldBy(group.checks) }),
  ])

/**
 * What Effect's representation leaves out without a word, so it is looked for
 * in the Schema itself: a check on a suspend, and how a Schema that a check
 * holds decodes. `schemaSame.ts` answers `Unknown` for both.
 */
const declarationIds = (root: Place): Effect.Effect<ReadonlyMap<unknown, string>, Unhashable> => {
  const declarations = new Map<unknown, string>()
  const seen = new Set<SchemaAST.AST>()
  const places = [root]
  for (const place of places) {
    const { ast, where } = place
    if (seen.has(ast)) continue
    seen.add(ast)
    if (SchemaAST.isDeclaration(ast)) {
      // Effect forwards this very annotation, leaving the parser behind. Use
      // the id we checked here even if a later property read would disagree.
      const identity = ownValue(ast.annotations, 'representation')
      const id = declarations.get(identity) ?? ownValue(identity, 'id')
      if (!collectionIdentified(ast, identity, id))
        return Effect.fail(
          unidentified('a collection without its factory identity', where, undefined),
        )
      if (typeof id === 'string') declarations.set(identity, id)
    }
    const checks = [
      ...(ast.checks ?? []),
      ...(('encodingChecks' in ast ? ast.encodingChecks : undefined) ?? []),
    ]
    if (SchemaAST.isSuspend(ast) && checks.length > 0) {
      return Effect.fail(unidentified('a check on a suspended Schema', where, undefined))
    }
    const held = heldBy(checks)
    if (held.some(inner => SchemaAST.toType(inner) !== inner)) {
      return Effect.fail(
        unidentified('a check over a Schema that encodes its values', where, undefined),
      )
    }
    places.push(...held.map(inner => ({ ast: inner, where })), ...partsAt(place))
  }
  return Effect.succeed(declarations)
}

// state: an AST's interface, kept once computed (an AST never changes); it dies with the AST.
const cache = new WeakMap<SchemaAST.AST, Hashable>()

/**
 * The interface of the Schema `ast`, refusing with `Unhashable('unidentified')`
 * what no interface can tell from another: a check or declaration with no
 * representation identity, a check that holds a Schema which encodes, and a
 * check on a suspend. `where` names the
 * value `ast` describes in a refusal's `detail`.
 */
export const interfaceOfAst = (
  ast: SchemaAST.AST,
  where = '',
): Effect.Effect<SchemaInterface, Failure> => {
  const known = cache.get(ast)
  if (known !== undefined) return Effect.succeed(known)
  return Effect.suspend(() => declarationIds({ ast, where })).pipe(
    Effect.flatMap(declarations => {
      const document = SchemaRepresentation.toRepresentation(SchemaAST.toType(ast))
      return project(document.representation, where, {
        declarations,
        references: document.references,
        expanding: [],
      })
    }),
    Effect.map(projected => {
      cache.set(ast, projected)
      return projected
    }),
  )
}

/**
 * The interface of `schema`'s decoded side, as a canonical value: two Schemas
 * that differ only in documentation, names or field order have equal
 * interfaces. Fails with `Unhashable('unidentified')`, naming the field, for a
 * check or declaration with no representation identity, a check that holds a
 * Schema which encodes its values, and a check on a suspended Schema.
 */
export const schemaInterface = (schema: Schema.Top): Effect.Effect<SchemaInterface, Failure> =>
  interfaceOfAst(schema.ast)

/**
 * Hash `schema`'s interface (domain `metakit/schema@2`): the value
 * `EvidenceKeyInput.schemaFingerprint` takes for a target's Schema.
 */
export const schemaFingerprint = (schema: Schema.Top): Effect.Effect<SchemaFingerprint, Failure> =>
  Effect.flatMap(interfaceOfAst(schema.ast), projected => digest(domains.schema, projected))

/** The interface of a read path's Schema, or `null` where the path carries none. */
export const interfaceOfRead = (
  ast: Option.Option<SchemaAST.AST>,
  where: string,
): Effect.Effect<SchemaInterface, Failure> =>
  Option.match(ast, {
    onNone: () => Effect.succeed(null),
    onSome: known => interfaceOfAst(known, where),
  })
