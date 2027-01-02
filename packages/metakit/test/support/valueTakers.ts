/** The published functions that take a caller's value, with what each parameter is, as the checker types them. */
import ts from 'typescript-6'
import { publishedEntries, publishedProgram, srcDirectory } from './typeCensusProgram.js'

/** How far a parameter's type is followed through its constraints and members. */
const DEEPEST = 5

/**
 * What a parameter takes. `value`: a value of the caller's, whose type asks
 * for nothing of this package (`unknown`, an unbounded type parameter, a
 * State or a row read off one, a list of those). `ours`: a thing this package
 * makes (a machine, a term) or an option object, by the type's name.
 */
export interface Param {
  readonly name: string
  readonly kind: 'value' | 'scalar' | 'function' | 'list' | 'ours'
  readonly type: string
  readonly optional: boolean
  readonly rest: boolean
}

/** A published function a parameter of which takes a value, by its first published name, `<entry>#<name>`. */
export interface Taker {
  readonly name: string
  readonly entry: string
  readonly path: ReadonlyArray<string>
  readonly calls: ReadonlyArray<ReadonlyArray<Param>>
}

/** Whether a member is declared in `src`. */
export const inSrc = (symbol: ts.Symbol): boolean =>
  symbol.declarations?.some(at =>
    at.getSourceFile().fileName.replace(/\\/g, '/').startsWith(srcDirectory),
  ) === true

/** What the parameters of a signature are, as `checker` types them. */
export const paramsReader = (checker: ts.TypeChecker) => {
  const { TypeFlags } = ts
  type Kind = Pick<Param, 'kind' | 'type'>
  const text = (type: ts.Type, at: ts.Node): string =>
    checker.typeToString(type, at, ts.TypeFormatFlags.NoTruncation).slice(0, 120)
  const kindOf = (type: ts.Type, at: ts.Node, depth = 0): Kind => {
    if (depth > DEEPEST) return { kind: 'ours', type: 'too deep' }
    const within = (other: ts.Type): Kind => kindOf(other, at, depth + 1)
    const value = (named: string): Kind => ({ kind: 'value', type: named })
    if (type.flags & (TypeFlags.Unknown | TypeFlags.Any)) return value('unknown')
    if (type.flags & TypeFlags.Substitution) return within((type as ts.SubstitutionType).baseType)
    if (type.isUnion()) {
      const kinds = type.types
        .filter(each => !(each.flags & (TypeFlags.Undefined | TypeFlags.Null)))
        .map(within)
      return kinds.find(each => each.kind === 'value') ?? kinds[0] ?? { kind: 'scalar', type: '' }
    }
    // What an operand says of the place it was read from (`Path.StoredAt`) is no part of what it takes.
    if (type.isIntersection() && type.types.some(each => each.symbol?.name === 'StoredAt')) {
      const kinds = type.types.filter(each => each.symbol?.name !== 'StoredAt').map(within)
      return kinds.find(each => each.kind === 'value') ?? kinds[0] ?? { kind: 'scalar', type: '' }
    }
    if (type.flags & TypeFlags.TypeParameter) {
      const constraint = checker.getBaseConstraintOfType(type)
      return constraint === undefined || constraint.flags & TypeFlags.Unknown
        ? value(type.symbol.name)
        : within(constraint)
    }
    if (type.flags & (TypeFlags.IndexedAccess | TypeFlags.Conditional)) return value(text(type, at))
    const alias = type.aliasSymbol?.name
    if (alias !== undefined && ['PartialEnv', 'PartialDispatch', 'NoInfer'].includes(alias))
      return value(alias)
    if (
      type.flags &
      (TypeFlags.StringLike |
        TypeFlags.NumberLike |
        TypeFlags.BooleanLike |
        TypeFlags.BigIntLike |
        TypeFlags.ESSymbolLike)
    )
      return { kind: 'scalar', type: text(type, at) }
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      const [element] = checker.getTypeArguments(type as ts.TypeReference)
      const held = element === undefined ? undefined : within(element)
      return held?.kind === 'value'
        ? value(`list of ${held.type}`)
        : { kind: 'list', type: held?.type ?? '' }
    }
    if (
      alias === undefined &&
      type.getProperties().length === 0 &&
      checker.getIndexInfosOfType(type).some(info => (info.type.flags & TypeFlags.Unknown) !== 0)
    )
      return value('record')
    if (depth < DEEPEST && isData(type, at)) return value(text(type, at))
    if (type.getCallSignatures().length > 0)
      return { kind: 'function', type: alias ?? type.symbol?.name ?? '' }
    return { kind: 'ours', type: alias ?? type.getSymbol()?.name ?? text(type, at) }
  }

  /** A record of a caller's values: each member a value, a scalar or such a record, and at least one a value (`{ id, command }`). */
  const isData = (type: ts.Type, at: ts.Node, depth = 0): boolean => {
    const members = checker.getPropertiesOfType(type)
    if (depth > 2 || members.length === 0 || type.getCallSignatures().length > 0) return false
    const inPlace = depth === 0 && type.aliasSymbol === undefined && type.symbol?.name === '__type'
    const kinds = members.map(each => {
      const own = checker.getTypeOfSymbolAtLocation(each, at)
      // `unknown` without null is `{}`, no value: a node of ours holds such parts. In a type written in place it is the caller's.
      const held = inPlace && own.flags & TypeFlags.Unknown ? own : checker.getNonNullableType(own)
      const { kind } = kindOf(held, at, DEEPEST)
      return kind === 'ours' && isData(held, at, depth + 1) ? 'value' : kind
    })
    return (
      kinds.includes('value') && kinds.every(each => ['value', 'scalar', 'list'].includes(each))
    )
  }

  return (signature: ts.Signature, declared: ts.Node): ReadonlyArray<Param> =>
    signature.parameters.map((parameter): Param => {
      const at = parameter.valueDeclaration
      const own = at !== undefined && ts.isParameter(at) ? at : undefined
      return {
        name: parameter.name,
        ...kindOf(checker.getTypeOfSymbolAtLocation(parameter, declared), declared),
        optional: own?.questionToken !== undefined || own?.initializer !== undefined,
        rest: own?.dotDotDotToken !== undefined,
      }
    })
}

export const valueTakers = (): ReadonlyArray<Taker> => {
  const program = publishedProgram()
  const checker = program.getTypeChecker()
  const paramsOf = paramsReader(checker)
  const met = new Set<ts.Symbol>()
  const takers: Array<Taker> = []
  const visit = (named: ts.Symbol, entry: string, path: ReadonlyArray<string>): void => {
    const symbol = named.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(named) : named
    if (met.has(symbol)) return
    met.add(symbol)
    if (symbol.flags & ts.SymbolFlags.ValueModule) {
      for (const each of checker.getExportsOfModule(symbol))
        visit(each, entry, [...path, each.name])
      return
    }
    const declared = symbol.valueDeclaration
    if (declared === undefined) return
    const type = checker.getTypeOfSymbolAtLocation(symbol, declared)
    const signatures = type.getCallSignatures()
    // An object written as one, of functions (`RewritePolicy.applies`); not what a call makes, such as an operator.
    if (
      signatures.length === 0 &&
      path.length < 3 &&
      ts.isVariableDeclaration(declared) &&
      declared.initializer !== undefined &&
      ts.isObjectLiteralExpression(ts.skipPartiallyEmittedExpressions(declared.initializer))
    )
      for (const each of checker.getPropertiesOfType(type))
        if (inSrc(each)) visit(each, entry, [...path, each.name])
    const calls = signatures.map(signature => paramsOf(signature, declared))
    if (calls.some(call => call.some(each => each.kind === 'value')))
      takers.push({ name: `${entry}#${path.join('.')}`, entry, path, calls })
  }
  for (const { specifier, file } of publishedEntries()) {
    const source = program.getSourceFile(file)
    const module = source === undefined ? undefined : checker.getSymbolAtLocation(source)
    if (module === undefined) throw new Error(`${specifier} is not in the program`)
    const entry = specifier.replace(/^[^/]*\/[^/]*/, '') || '/'
    for (const each of checker.getExportsOfModule(module)) visit(each, entry, [each.name])
  }
  return takers
}
