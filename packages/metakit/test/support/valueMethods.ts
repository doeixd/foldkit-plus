/** The methods a published function's answer holds that take a caller's value, as the checker types them. */
import ts from 'typescript-6'
import { publishedEntries, publishedProgram } from './typeCensusProgram.js'
import { inSrc, paramsReader, type Param } from './valueTakers.js'

/** How far into an answer its members are followed: a step's result, its machine, that machine's arms. */
const DEEPEST = 6

/** A method that takes a value, as `<its type>.<its name>`, and a published function whose answer holds it. */
export interface Method {
  readonly name: string
  readonly from: string
  readonly calls: ReadonlyArray<ReadonlyArray<Param>>
}

/**
 * The methods of what a published function gives back, through the members of
 * its type and what a call of one gives. A type is followed once, so a
 * generic answer met again under other arguments adds nothing. A member
 * written `_…` or `~…` is a type's own mark, one written `#…` is private: neither is called.
 */
export const valueMethods = (): ReadonlyArray<Method> => {
  const program = publishedProgram()
  const checker = program.getTypeChecker()
  const paramsOf = paramsReader(checker)
  const found = new Map<string, Method>()
  const seen = new Set<ts.Type>()
  const walk = (type: ts.Type, from: string, at: ts.Node, depth: number): void => {
    if (depth > DEEPEST || seen.has(type)) return
    seen.add(type)
    const within = (other: ts.Type): void => walk(other, from, at, depth + 1)
    if (type.isUnionOrIntersection()) for (const each of type.types) walk(each, from, at, depth)
    type.aliasTypeArguments?.forEach(within)
    checker.getTypeArguments(type as ts.TypeReference)?.forEach(within)
    const owner = (type.aliasSymbol ?? type.getSymbol())?.name ?? ''
    const add = (name: string, signatures: ReadonlyArray<ts.Signature>): void => {
      const calls = signatures.map(signature => paramsOf(signature, at))
      if (!found.has(name) && calls.some(call => call.some(each => each.kind === 'value')))
        found.set(name, { name, from, calls })
    }
    // An answer that is a function itself: a compiled step, a `Fn`.
    if (depth === 0) add(`${from}()`, type.getCallSignatures())
    for (const signature of type.getCallSignatures()) within(signature.getReturnType())
    for (const member of type.getProperties()) {
      if (!inSrc(member) || /^[_~#]/.test(member.name)) continue
      const held = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(member, at))
      add(`${owner}.${member.name}`, held.getCallSignatures())
      within(held)
    }
  }
  const visit = (named: ts.Symbol, path: string, depth: number): void => {
    const symbol = named.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(named) : named
    if (symbol.flags & ts.SymbolFlags.ValueModule) {
      if (depth < 3)
        for (const each of checker.getExportsOfModule(symbol))
          visit(each, `${path}.${each.name}`, depth + 1)
      return
    }
    const at = symbol.valueDeclaration
    if (at === undefined) return
    for (const signature of checker.getTypeOfSymbolAtLocation(symbol, at).getCallSignatures())
      walk(signature.getReturnType(), path, at, 0)
  }
  for (const { specifier, file } of publishedEntries()) {
    const source = program.getSourceFile(file)
    const module = source === undefined ? undefined : checker.getSymbolAtLocation(source)
    if (module === undefined) throw new Error(`${specifier} is not in the program`)
    const entry = specifier.replace(/^[^/]*\/[^/]*/, '') || '/'
    for (const each of checker.getExportsOfModule(module)) visit(each, `${entry}#${each.name}`, 0)
  }
  return [...found.values()].sort((a, b) => (a.name < b.name ? -1 : 1))
}
