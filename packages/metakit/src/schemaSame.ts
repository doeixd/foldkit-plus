/**
 * Whether two Schemas admit the same values: the one answer every reader asks
 * that takes one Schema for another (a proof, a migration, a policy).
 *
 * The question is about decoded values. How a value is encoded is not part of
 * it, so `Schema.NumberFromString` and `Schema.Number` are the same here. A
 * Schema's hash asks the same question through its interface
 * (`schemaInterface.ts`), and `schema-same.test.ts` holds the two together.
 */
import { Option, SchemaAST } from 'effect'
import { annotation, sameDomain } from './checkIdentity.js'
import {
  checksWithin,
  each,
  readAlike,
  Same,
  sameIdentity,
  SameValues,
  type HeldSchemas,
  type SchemaPlace,
} from './checkSame.js'
import { DOMAIN_ANNOTATION_KEY } from './domain/annotation.js'
import { declaredSetInfoOf, keyedInfoOf } from './collectionOrigin.js'
import { sameData } from './sameData.js'

interface Walk {
  /** The pairs being compared: one met again inside itself is a recursive Schema, the same if the rest is. */
  readonly pairs: Map<SchemaAST.AST, Set<SchemaAST.AST>>
  /** Whether each two nodes must also read alike: for a function that is handed the Schema and may read any part of it. */
  readonly read: boolean
}
const walk = (read = false): Walk => ({ pairs: new Map(), read })

/** The Schemas a check or a declaration at `at` holds. `toType` does not reach them, so one that encodes still does. */
const heldAt =
  (at: SchemaPlace, on: Walk): HeldSchemas =>
  (a, b) =>
    a === b || (SchemaAST.toType(a) === a && SchemaAST.toType(b) === b)
      ? within(a, b, at, on)
      : SameValues.Unknown({ at, why: 'a check over a Schema that encodes its values' })

const nameOf = (name: PropertyKey): string =>
  typeof name === 'symbol' ? name.toString() : `${name}`

/**
 * Two structs' fields, by name, whatever their order. A symbol is a key by
 * itself and not by its description, so one that only one struct holds may
 * name what a symbol of the other does: a relation's rows sit under such a
 * symbol, made anew for each relation of one name. A registered symbol is a
 * name like any other.
 */
const fieldsWithin = (
  a: SchemaAST.Objects,
  b: SchemaAST.Objects,
  at: SchemaPlace,
  on: Walk,
): SameValues => {
  const theirs = new Map(b.propertySignatures.map(field => [field.name, field.type] as const))
  const names = new Set(a.propertySignatures.map(field => field.name))
  const lone = [
    ...a.propertySignatures.filter(({ name }) => !theirs.has(name)),
    ...b.propertySignatures.filter(({ name }) => !names.has(name)),
  ]
  const named = lone.find(
    ({ name }) => typeof name !== 'symbol' || Symbol.keyFor(name) !== undefined,
  )
  if (named !== undefined) return SameValues.Differs({ at: [...at, nameOf(named.name)] })
  if (lone.length > 0) {
    return SameValues.Unknown({
      at: [...at, nameOf(lone[0]!.name)],
      why: 'a symbol key that only one of them holds, as the key of a relation is; two relations of one name are not one relation',
    })
  }
  return each(a.propertySignatures, ({ name, type }) =>
    placeWithin(type, theirs.get(name)!, [...at, nameOf(name)], on),
  )
}

/** A field or an element: whether it may be left out, then what it holds. */
const placeWithin = (a: SchemaAST.AST, b: SchemaAST.AST, at: SchemaPlace, on: Walk): SameValues =>
  SchemaAST.isOptional(a) === SchemaAST.isOptional(b)
    ? within(a, b, at, on)
    : SameValues.Differs({ at })

/** What a suspended Schema holds, and the domain it is read under: the outermost suspend's that names one, else its own. */
const heldBy = (ast: SchemaAST.AST) => {
  const passed = new Set<SchemaAST.AST>()
  let node = ast
  let domain: unknown
  let checked = false
  while (SchemaAST.isSuspend(node) && !passed.has(node)) {
    passed.add(node)
    domain ??= annotation(node, DOMAIN_ANNOTATION_KEY)
    checked ||= node.checks !== undefined
    node = node.thunk()
  }
  return { node, checked, domain: domain ?? annotation(node, DOMAIN_ANNOTATION_KEY) }
}

/** Whether a function handed `a` reads what it would read of `b`, all the way down. Asked once: a walk that reads has asked. */
const alikeWithin = (a: SchemaAST.AST, b: SchemaAST.AST, on: Walk) => (): boolean =>
  on.read || SameValues.$is('Same')(within(a, b, [], walk(true)))

const checksEncoding = (ast: SchemaAST.AST): boolean =>
  'encodingChecks' in ast && ast.encodingChecks !== undefined

/**
 * Two nodes as written. What a node is, its `encoding` aside, is what it decodes to, so the walk
 * reads the Schema itself; `SchemaAST.toType` would build each suspend anew and lose a check on it.
 */
const within = (a: SchemaAST.AST, b: SchemaAST.AST, at: SchemaPlace, on: Walk): SameValues => {
  if (a === b) return Same
  if (on.read && !readAlike(a, b)) {
    return SameValues.Unknown({ at, why: 'annotations that a function above them may read' })
  }
  const met = on.pairs.get(a)
  if (met?.has(b) === true) return Same
  if (met === undefined) on.pairs.set(a, new Set([b]))
  else met.add(b)
  if (SchemaAST.isSuspend(a) || SchemaAST.isSuspend(b)) {
    const [mine, theirs] = [heldBy(a), heldBy(b)]
    if (SchemaAST.isSuspend(mine.node) || SchemaAST.isSuspend(theirs.node)) {
      return SameValues.Unknown({ at, why: 'a Schema that holds only itself' })
    }
    // Effect puts no check on a suspend, and its own readers disagree about one a tree made by hand has.
    if (mine.checked || theirs.checked) {
      return SameValues.Unknown({ at, why: 'a check on a suspended Schema' })
    }
    return sameData(mine.domain, theirs.domain)
      ? within(mine.node, theirs.node, at, on)
      : SameValues.Differs({ at })
  }
  if (a._tag !== b._tag || !sameDomain(a, b)) return SameValues.Differs({ at })
  if (checksEncoding(a) || checksEncoding(b)) {
    return SameValues.Unknown({ at, why: 'a flipped Schema that checks its encoded side' })
  }
  const shape = shapeWithin(a, b, at, on)
  return SameValues.$is('Same')(shape)
    ? checksWithin(a.checks, b.checks, alikeWithin(a, b, on), at, heldAt(at, on))
    : shape
}

/** A node its tag says whole. */
const isKeyword = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  SchemaAST.isVoid(ast) ||
  SchemaAST.isNever(ast) ||
  SchemaAST.isUnknown(ast) ||
  SchemaAST.isAny(ast) ||
  SchemaAST.isString(ast) ||
  SchemaAST.isNumber(ast) ||
  SchemaAST.isBoolean(ast) ||
  SchemaAST.isBigInt(ast) ||
  SchemaAST.isSymbol(ast) ||
  SchemaAST.isObjectKeyword(ast)

const kind = (ast: SchemaAST.Declaration) => {
  if (declaredSetInfoOf(ast) !== undefined) return 'set'
  if (keyedInfoOf(ast) !== undefined) return 'keyed'
  return 'opaque'
}

/** Two nodes of one tag, their checks aside. */
const shapeWithin = (a: SchemaAST.AST, b: SchemaAST.AST, at: SchemaPlace, on: Walk): SameValues => {
  const when = (same: boolean): SameValues => (same ? Same : SameValues.Differs({ at }))
  if (SchemaAST.isLiteral(a) && SchemaAST.isLiteral(b)) return when(Object.is(a.literal, b.literal))
  if (SchemaAST.isUniqueSymbol(a) && SchemaAST.isUniqueSymbol(b)) return when(a.symbol === b.symbol)
  if (SchemaAST.isEnum(a) && SchemaAST.isEnum(b)) {
    return when(
      a.enums.length === b.enums.length &&
        a.enums.every(([, value], i) => Object.is(value, b.enums[i]![1])),
    )
  }
  if (SchemaAST.isTemplateLiteral(a) && SchemaAST.isTemplateLiteral(b)) {
    return a.parts.length === b.parts.length
      ? each(a.parts, (part, i) => within(part, b.parts[i]!, at, on))
      : when(false)
  }
  if (SchemaAST.isObjects(a) && SchemaAST.isObjects(b)) {
    if (a.indexSignatures.length !== b.indexSignatures.length) return when(false)
    const fields = fieldsWithin(a, b, at, on)
    if (!SameValues.$is('Same')(fields)) return fields
    return each(a.indexSignatures, (signature, i) => {
      const other = b.indexSignatures[i]!
      const key = within(signature.parameter, other.parameter, [...at, '[key]'], on)
      return SameValues.$is('Same')(key)
        ? within(signature.type, other.type, [...at, '*'], on)
        : key
    })
  }
  if (SchemaAST.isArrays(a) && SchemaAST.isArrays(b)) {
    if (a.elements.length !== b.elements.length || a.rest.length !== b.rest.length) {
      return when(false)
    }
    const elements = each(a.elements, (element, i) =>
      placeWithin(element, b.elements[i]!, [...at, `[${i}]`], on),
    )
    return SameValues.$is('Same')(elements)
      ? each(a.rest, (rest, i) => within(rest, b.rest[i]!, [...at, '[]'], on))
      : elements
  }
  if (SchemaAST.isUnion(a) && SchemaAST.isUnion(b)) {
    return a.types.length === b.types.length &&
      (a.options?.mode ?? 'anyOf') === (b.options?.mode ?? 'anyOf')
      ? each(a.types, (type, i) => within(type, b.types[i]!, at, on))
      : when(false)
  }
  if (SchemaAST.isDeclaration(a) && SchemaAST.isDeclaration(b)) {
    if (a.typeParameters.length !== b.typeParameters.length || kind(a) !== kind(b)) {
      return when(false)
    }
    const identity = sameIdentity(a, b, alikeWithin(a, b, on), 'a declaration', at, heldAt(at, on))
    return SameValues.$is('Same')(identity)
      ? each(a.typeParameters, (type, i) => within(type, b.typeParameters[i]!, at, on))
      : identity
  }
  return isKeyword(a)
    ? Same
    : SameValues.Unknown({ at, why: `a Schema of a kind not known here, ${a._tag}` })
}

/** Whether `a` and `b` admit the same decoded values, and may be left out alike where they stand in a struct or a tuple. */
export const sameValues = (a: SchemaAST.AST, b: SchemaAST.AST): SameValues =>
  placeWithin(a, b, [], walk())

/** Whether `a` and `b` are known to admit the same decoded values. */
export const areSame = (a: SchemaAST.AST, b: SchemaAST.AST): boolean =>
  SameValues.$is('Same')(sameValues(a, b))

/**
 * Whether `a` and `b` admit the same of the values that are there, whichever of
 * them may be left out: for a caller who judges a missing value by itself, as
 * one does that holds what a path reads to a whole Schema.
 */
export const areSamePresent = (a: SchemaAST.AST, b: SchemaAST.AST): boolean =>
  SameValues.$is('Same')(within(a, b, [], walk()))

/** `areSame` of two Schemas that may be missing: the same where both are. */
export const bothSame: (
  a: Option.Option<{ readonly ast: SchemaAST.AST }>,
  b: Option.Option<{ readonly ast: SchemaAST.AST }>,
) => boolean = /* @__PURE__ */ Option.makeEquivalence((a, b) => areSame(a.ast, b.ast))

/** A place as a message writes it. */
export const placeText = (at: SchemaPlace): string =>
  at.length === 0
    ? '<root>'
    : at.reduce(
        (text, step) => (text === '' || step.startsWith('[') ? text + step : `${text}.${step}`),
        '',
      )

/** Why `a` and `b` cannot stand for each other, to end a message with; none where they can. */
export const whyNotSame = (a: SchemaAST.AST, b: SchemaAST.AST): Option.Option<string> =>
  SameValues.$match(sameValues(a, b), {
    Same: () => Option.none(),
    Differs: ({ at }) => Option.some(`they differ at "${placeText(at)}"`),
    Unknown: ({ at, why }) =>
      Option.some(`whether they are the same cannot be told at "${placeText(at)}": ${why}`),
  })
