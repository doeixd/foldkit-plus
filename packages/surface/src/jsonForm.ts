/**
 * The JSON form of a declared Schema. What a mutation's or a query's codecs, or
 * a synced document's Message and shared state, encode to is kept and sent as
 * text, so the form is settled once, where the declaration is made, and every
 * reader uses that codec. The Schema as it stands may encode to what JSON does
 * not write (a Set is `{}`).
 */
import { Option, Schema, SchemaAST, SchemaGetter, SchemaTransformation } from 'effect'

/** A declaration names a Schema that no JSON carries: found where it is made, before anything is sent. */
export class NoJsonFormError extends Error {
  readonly _tag = 'NoJsonFormError'
  constructor(where: string, faults: ReadonlyArray<string>) {
    super(`[foldkit] ${where} has no JSON form: ${faults.join('; ')}.`)
    this.name = 'NoJsonFormError'
  }
}

const isAbsent = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isUndefined(ast) || SchemaAST.isVoid(ast)

/** A union's members, those of the unions inside it included. */
const membersOf = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  SchemaAST.isUnion(ast) ? ast.types.flatMap(membersOf) : [ast]

const hasForm = (ast: SchemaAST.Declaration): boolean =>
  typeof ast.annotations?.['toCodecJson'] === 'function' ||
  typeof ast.annotations?.['toCodec'] === 'function'

/** Why JSON cannot carry what `ast`, an encoded side, holds: one line for each place. */
const faultsOf = (root: SchemaAST.AST): ReadonlyArray<string> => {
  const out: string[] = []
  const seen = { rows: new Set<SchemaAST.AST>(), kept: new Set<SchemaAST.AST>() }
  const fault = (path: string, why: string) => out.push(path === '' ? why : `"${path}": ${why}`)
  // `omits`: a key that may be left out, so its `undefined` is written as no key. Inside
  // a declaration (an Option, a Map), `kept`, Effect writes the parts and leaves none out.
  const walk = (ast: SchemaAST.AST, path: string, kept: boolean, omits = false): void => {
    const met = kept ? seen.kept : seen.rows
    if (met.has(ast)) return
    met.add(ast)
    const under = (key: string) => (path === '' ? key : `${path}.${key}`)
    if (SchemaAST.isUnknown(ast) || SchemaAST.isAny(ast) || SchemaAST.isObjectKeyword(ast)) {
      return void fault(
        path,
        'it may hold anything; use Schema.Json, or the Schema of what it holds',
      )
    }
    if (SchemaAST.isDeclaration(ast)) {
      if (!hasForm(ast)) {
        fault(
          path,
          'its Schema does not say how JSON writes it; give it a `toCodecJson` annotation',
        )
      }
      for (const parameter of ast.typeParameters) walk(SchemaAST.toEncoded(parameter), path, true)
    } else if (SchemaAST.isObjects(ast)) {
      for (const { name, type } of ast.propertySignatures) {
        if (typeof name === 'symbol') fault(under(String(name)), 'a key that is a symbol')
        else walk(type, under(String(name)), kept, !kept && SchemaAST.isOptional(type))
      }
      for (const { type } of ast.indexSignatures) walk(type, `${path}[]`, kept)
    } else if (SchemaAST.isArrays(ast)) {
      for (const type of [...ast.elements, ...ast.rest]) walk(type, `${path}[]`, kept)
    } else if (SchemaAST.isUnion(ast)) {
      const members = membersOf(ast)
      if (!omits && members.some(isAbsent) && members.some(SchemaAST.isNull)) {
        fault(
          path,
          'it may be `undefined` or `null`, which JSON writes alike; keep one of them, or leave the key out with Schema.optionalKey',
        )
      }
      for (const member of members) walk(member, path, kept)
    } else if (SchemaAST.isSuspend(ast)) {
      walk(ast.thunk(), path, kept)
    }
  }
  walk(root, '', false)
  return out
}

/** The declared values `runtimeJson` writes, by the id their Schema says it represents. */
const rowKinds: ReadonlySet<unknown> = new Set(
  ['Json', 'MutableJson', 'Date', 'Uint8Array', 'Option', 'ReadonlyMap', 'ReadonlySet'].map(
    kind => `effect/schema/${kind}`,
  ),
)

/** A secret may be a row's to write. No wire, cache or page takes one, so a read of it fails by its name. */
const SECRET = 'effect/schema/Redacted'

const representationOf = (ast: SchemaAST.Declaration): unknown => {
  const said = ast.annotations?.['representation']
  return typeof said === 'object' && said !== null && 'id' in said ? said.id : undefined
}

/**
 * Refuses an Entity's field whose stored form no wire carries (an instance of
 * a class, a `URL`), where the domain is made: a server would find it only
 * once it answers with a row. A field that may hold anything is let be.
 */
export const assertRowForm = (where: string, schema: Schema.Constraint): void => {
  const met = new Set<SchemaAST.AST>()
  const walk = (ast: SchemaAST.AST): boolean => {
    if (met.has(ast)) return true
    met.add(ast)
    if (SchemaAST.isDeclaration(ast)) {
      const kind = representationOf(ast)
      return (
        kind === SECRET ||
        (rowKinds.has(kind) && ast.typeParameters.every(each => walk(SchemaAST.toEncoded(each))))
      )
    }
    if (SchemaAST.isObjects(ast))
      return [...ast.propertySignatures, ...ast.indexSignatures].every(({ type }) => walk(type))
    if (SchemaAST.isArrays(ast)) return [...ast.elements, ...ast.rest].every(walk)
    if (SchemaAST.isUnion(ast)) return ast.types.every(walk)
    return SchemaAST.isSuspend(ast) ? walk(ast.thunk()) : true
  }
  if (!walk(SchemaAST.toEncoded(schema.ast)))
    throw new NoJsonFormError(where, [
      'rows store an instance of a class, which no answer can carry; give the field a Schema that encodes it to text, a number, a Date or bytes',
    ])
}

/** `ast` without its `undefined`; none where it holds nothing else, or never held one. */
const present = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (!SchemaAST.isUnion(ast) || !membersOf(ast).some(isAbsent)) return Option.none()
  const types = ast.types.flatMap(member =>
    isAbsent(member)
      ? []
      : [SchemaAST.isUnion(member) ? Option.getOrElse(present(member), () => member) : member],
  )
  return types.length === 0
    ? Option.none()
    : Option.some(
        new SchemaAST.Union(
          types,
          ast.options,
          ast.annotations,
          ast.checks,
          undefined,
          ast.context,
        ),
      )
}

const omitsAbsent = new SchemaTransformation.Transformation<unknown, unknown>(
  SchemaGetter.passthrough(),
  SchemaGetter.transformOptional(Option.filter(value => value !== undefined)),
)

const omitted = new WeakMap<SchemaAST.AST, SchemaAST.AST>()

/**
 * An encoded side whose keys that may be left out are left out when they hold
 * `undefined`. JSON has no `undefined`, and Effect's form of it is `null`: in
 * an update, "leave this field" would arrive as "clear it".
 */
const omitting = (ast: SchemaAST.AST): SchemaAST.AST => {
  const known = omitted.get(ast)
  if (known !== undefined) return known
  const made = omittingOnce(ast)
  omitted.set(ast, made)
  return made
}

const same = (before: ReadonlyArray<unknown>, after: ReadonlyArray<unknown>): boolean =>
  before.every((each, index) => each === after[index])

const omittingOnce = (ast: SchemaAST.AST): SchemaAST.AST => {
  if (SchemaAST.isObjects(ast)) {
    const keys = ast.propertySignatures.map(({ type }) => {
      const held = omitting(type)
      const written = SchemaAST.isOptional(type) ? present(held) : Option.none()
      return Option.match(written, {
        onNone: () => held,
        onSome: to =>
          Schema.make<Schema.Top>(to).pipe(
            Schema.decodeTo(Schema.make<Schema.Top>(held), omitsAbsent),
          ).ast,
      })
    })
    const rows = ast.indexSignatures.map(({ type }) => omitting(type))
    const held = [...ast.propertySignatures, ...ast.indexSignatures].map(({ type }) => type)
    if (same(held, [...keys, ...rows])) return ast
    return new SchemaAST.Objects(
      ast.propertySignatures.map(
        ({ name }, index) => new SchemaAST.PropertySignature(name, keys[index]!),
      ),
      ast.indexSignatures.map(
        ({ parameter }, index) => new SchemaAST.IndexSignature(parameter, rows[index]!),
      ),
      ast.annotations,
      ast.checks,
      undefined,
      ast.context,
    )
  }
  if (SchemaAST.isArrays(ast)) {
    const elements = ast.elements.map(omitting)
    const rest = ast.rest.map(omitting)
    if (same([...ast.elements, ...ast.rest], [...elements, ...rest])) return ast
    return new SchemaAST.Arrays(
      ast.isMutable,
      elements,
      rest,
      ast.annotations,
      ast.checks,
      undefined,
      ast.context,
    )
  }
  if (SchemaAST.isUnion(ast)) {
    const types = ast.types.map(omitting)
    if (same(ast.types, types)) return ast
    return new SchemaAST.Union(
      types,
      ast.options,
      ast.annotations,
      ast.checks,
      undefined,
      ast.context,
    )
  }
  if (SchemaAST.isSuspend(ast)) {
    return new SchemaAST.Suspend(
      () => omitting(ast.thunk()),
      ast.annotations,
      ast.checks,
      undefined,
      ast.context,
    )
  }
  return ast
}

/**
 * What `value` holds that `JSON.stringify` would write as something else, or
 * not at all, if it holds any: for a value about to be made text whose Schema
 * was not given a JSON form. A key holding `undefined` is left out, as JSON
 * reads it.
 */
export const lostInJson = (value: unknown): Option.Option<string> => lostWithin(value, new Set())

const lostWithin = (value: unknown, within: Set<unknown>): Option.Option<string> => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean')
    return Option.none()
  if (typeof value === 'number')
    return Number.isFinite(value) ? Option.none() : Option.some(String(value))
  if (typeof value !== 'object') return Option.some(`a ${typeof value}`)
  if (within.has(value)) return Option.some('a value that holds itself')
  const tag = Object.prototype.toString.call(value).slice(8, -1)
  if (tag !== (Array.isArray(value) ? 'Array' : 'Object')) return Option.some(`a ${tag}`)
  if (typeof (value as { readonly toJSON?: unknown }).toJSON === 'function')
    return Option.some('an object with its own toJSON')
  // By index, so a hole in a list is met: JSON writes one as `null`.
  const held = Array.isArray(value)
    ? Array.from(value)
    : Object.values(value).filter(each => each !== undefined)
  within.add(value)
  for (const each of held) {
    const lost = lostWithin(each, within)
    if (Option.isSome(lost)) return lost
  }
  // Only what holds this one counts: the same object twice side by side is not a cycle.
  within.delete(value)
  return Option.none()
}

/**
 * `schema` encoded as JSON: the same decoded type, over its own encoding.
 * `where` names the declaration in the error thrown when JSON cannot carry it.
 * One whose encoding is JSON already is given back as it is.
 */
export const jsonForm = <T>(
  where: string,
  schema: Schema.Codec<T, any>,
): Schema.Codec<T, Schema.Json> => {
  const encoded = SchemaAST.toEncoded(schema.ast)
  const faults = faultsOf(encoded)
  if (faults.length > 0) throw new NoJsonFormError(where, faults)
  const wire = Schema.toCodecJson(Schema.make<Schema.Codec<unknown, unknown>>(omitting(encoded)))
  if (wire.ast === encoded) return schema as unknown as Schema.Codec<T, Schema.Json>
  return wire.pipe(Schema.decodeTo(schema)) as unknown as Schema.Codec<T, Schema.Json>
}
