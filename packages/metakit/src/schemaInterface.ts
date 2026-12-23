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
import { DOMAIN_ANNOTATION_KEY } from './domain/annotation.js'
import { REFINEMENT_ANNOTATION_KEY } from './exprRules.js'
import { digest, domains, type Digest, type Hashable, Unhashable } from './hash.js'
import type * as Node from './node.js'

/** The canonical interface of a Schema, as `schemaInterface` writes it. */
export type SchemaInterface = Hashable

/** Hash of a Schema's interface (`sha256:<hex>`, domain `metakit/schema@2`). */
export type SchemaFingerprint = Digest<'schema'>

type Failure = Unhashable | EncodeError

interface Walk {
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
    Suspend: ({ thunk }) => project(thunk, where, walk),
    Declaration: declaration => {
      const identity = declaration.representation
      if (identity === undefined) {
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
            id: identity.id,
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

// state: an AST's interface, kept once computed (an AST never changes); it dies with the AST.
const cache = new WeakMap<SchemaAST.AST, Hashable>()

/**
 * The interface of the Schema `ast`, refusing with `Unhashable('unidentified')`
 * a check or declaration with no representation identity. `where` names the
 * value `ast` describes in a refusal's `detail`.
 */
export const interfaceOfAst = (
  ast: SchemaAST.AST,
  where = '',
): Effect.Effect<SchemaInterface, Failure> => {
  const known = cache.get(ast)
  if (known !== undefined) return Effect.succeed(known)
  return Effect.suspend(() => {
    const document = SchemaRepresentation.toRepresentation(SchemaAST.toType(ast))
    return project(document.representation, where, {
      references: document.references,
      expanding: [],
    })
  }).pipe(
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
 * check or declaration with no representation identity.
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
