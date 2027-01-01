/** Schema-level field declaration and compatibility checks for `Relation.define`. */
import { Option, SchemaAST } from 'effect'
import { domainOfAst } from './domain/annotation.js'
import * as Path from './path.js'
import { membersDroppingChecks } from './absenceShape.js'

const memberKind = (m: SchemaAST.AST): string | undefined => {
  if (SchemaAST.isString(m)) return 'string'
  if (SchemaAST.isNumber(m)) return 'number'
  if (SchemaAST.isBoolean(m)) return 'boolean'
  if (SchemaAST.isLiteral(m)) return typeof m.literal
  if (SchemaAST.isObjects(m)) return 'object'
  return SchemaAST.isArrays(m) ? 'array' : undefined
}

const scalarKind = (ms: ReadonlyArray<SchemaAST.AST>): string | undefined => {
  if (ms.length === 0) return undefined
  const first = memberKind(ms[0]!)
  return first !== undefined && ms.every(m => memberKind(m) === first) ? first : undefined
}

const idEntityOf = (ms: ReadonlyArray<SchemaAST.AST>): Option.Option<string> => {
  let entity: string | undefined
  for (const m of ms) {
    const d = domainOfAst(m)
    if (Option.isNone(d) || d.value.kind !== 'id') return Option.none()
    if (entity === undefined) entity = d.value.entity
    else if (entity !== d.value.entity) return Option.none()
  }
  return entity === undefined ? Option.none() : Option.some(entity)
}

export const fieldAst = (
  ast: Option.Option<SchemaAST.AST>,
  name: string,
): Option.Option<SchemaAST.AST> =>
  Option.flatMap(ast, cur => {
    const c: unknown = Reflect.get(Path.accessor([], Option.some(cur)), name)
    return Path.isPath(c) ? Path.astOf(c) : Option.none()
  })

export const assertDeclared = (
  ast: SchemaAST.AST,
  fields: ReadonlyArray<string>,
  side: 'from' | 'to',
  at: string,
): void => {
  const declared = Path.declaredFields(Option.some(ast))
  if (Option.isNone(declared)) return
  for (const f of fields)
    if (!declared.value.has(f))
      throw new Error(`[metakit] ${at}: ${side} Schema has no field "${f}".`)
}

export const assertCompatibleFields = (
  fromAst: SchemaAST.AST,
  toAst: SchemaAST.AST,
  by: ReadonlyArray<string>,
  key: ReadonlyArray<string>,
  at: string,
): void => {
  for (let i = 0; i < by.length; i++) {
    const byName = by[i]!,
      keyName = key[i]!
    const bAst = fieldAst(Option.some(fromAst), byName),
      kAst = fieldAst(Option.some(toAst), keyName)
    if (Option.isNone(bAst) || Option.isNone(kAst)) continue
    const bMs = membersDroppingChecks(bAst.value),
      kMs = membersDroppingChecks(kAst.value)
    const byKind = scalarKind(bMs),
      keyKind = scalarKind(kMs)
    if (byKind !== undefined && keyKind !== undefined && byKind !== keyKind) {
      throw new Error(
        `[metakit] ${at}: by field "${byName}" (${byKind}) does not match key field "${keyName}" (${keyKind}).`,
      )
    }
    const byId = idEntityOf(bMs),
      keyId = idEntityOf(kMs)
    if (Option.isSome(byId) || Option.isSome(keyId)) {
      if (Option.isSome(byId) && Option.isSome(keyId) && byId.value !== keyId.value)
        throw new Error(
          `[metakit] ${at}: by field "${byName}" (Id "${byId.value}") does not match key field "${keyName}" (Id "${keyId.value}").`,
        )
      if (Option.isSome(byId) !== Option.isSome(keyId))
        throw new Error(
          `[metakit] ${at}: by field "${byName}" and key field "${keyName}" do not share the same Id brand.`,
        )
    }
  }
}
