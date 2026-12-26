/** The published functions that take a type, for a test that calls each with a value it must refuse. */
import ts from 'typescript-6'
import type { Entry } from './typeCensus.js'
import { publishedEntries, publishedProgram, srcDirectory } from './typeCensusProgram.js'

/** How far a parameter's type is followed: a list of records of entries that hold the type is within it. */
const DEEPEST = 6

/** What the search asks: the type's names in `src`, and a type every value of it has. */
export interface Taken {
  readonly named: ReadonlyArray<string>
  /** An alias or an interface of no type parameter, as `<file under src>#<name>`. */
  readonly every: string
  /** The entries searched, for those of a package built on this one; default every one of MetaKit's. */
  readonly entries?: ReadonlyArray<Entry>
}

/** The functions found, each as `<entry>#<name>`. */
export interface Takers {
  /** Those a parameter of which is, holds or is given a value of the type. */
  readonly takes: ReadonlyArray<string>
  /** Those a parameter of which takes any value or any object, so its type says nothing of what it reads. */
  readonly anything: ReadonlyArray<string>
}

/**
 * The published functions that take a type. The checker reads the parameters'
 * types, so a type is found through an alias, a type parameter's constraint,
 * a list, a tuple, a record, the members of a shape and what a loader given
 * gives. A shape of another name is found by asking the checker whether
 * a value of the type may be given for it. The methods of a published
 * interface are asked as functions are. It names too many rather than too
 * few: one whose parameter only speaks of the type is among them.
 */
export const publishedTakers = ({
  named: types,
  every,
  entries = publishedEntries(),
}: Taken): Takers => {
  const program = publishedProgram(entries.map(({ file }) => file))
  const checker = program.getTypeChecker()
  const [from, alias] = every.split('#')
  const declared = program
    .getSourceFile(`${srcDirectory}${from}`)
    ?.statements.find(
      each =>
        (ts.isTypeAliasDeclaration(each) || ts.isInterfaceDeclaration(each)) &&
        each.name.text === alias,
    )
  if (declared === undefined) throw new Error(`no type ${every}`)
  const sample = checker.getTypeAtLocation(declared)

  /** Whether `type` asks nothing of the value it is given: no member, call or kind. */
  const asksNothing = (type: ts.Type): boolean =>
    (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive)) !== 0 ||
    ((type.flags & ts.TypeFlags.Object) !== 0 &&
      type.getCallSignatures().length + type.getConstructSignatures().length === 0 &&
      checker.getPropertiesOfType(type).length === 0 &&
      checker.getIndexInfosOfType(type).every(info => asksNothing(info.type)))
  /** `type` as a caller must meet it: a type parameter, or a member read off one, by its constraint. */
  const bound = (type: ts.Type): ts.Type | undefined =>
    type.flags & ts.TypeFlags.Instantiable ? checker.getBaseConstraintOfType(type) : type
  const isAnything = (type: ts.Type): boolean => {
    const met = bound(type)
    return met === undefined || asksNothing(met)
  }
  /** Whether `type` cannot do without a member of the type's values, other than the tag many types have. */
  const asksForAPart = (type: ts.Type): boolean =>
    checker
      .getPropertiesOfType(type)
      .some(
        each =>
          each.name !== '_tag' &&
          (each.flags & ts.SymbolFlags.Optional) === 0 &&
          sample.getProperty(each.name) !== undefined,
      )
  /** Whether a value of the type may be given for `type`, which asks something of it. */
  const admits = (type: ts.Type): boolean => {
    const met = bound(type)
    return (
      met !== undefined &&
      !met.isUnion() &&
      asksForAPart(met) &&
      checker.isTypeAssignableTo(sample, met)
    )
  }
  const inSrc = (node: ts.Node): boolean =>
    node.getSourceFile().fileName.replace(/\\/g, '/').startsWith(srcDirectory)
  const isNamed = (symbol: ts.Symbol | undefined): boolean =>
    symbol !== undefined && types.includes(symbol.name) && symbol.declarations?.some(inSrc) === true

  /**
   * Whether `type` is one of them or holds one. `seen` has how far in each type
   * was met: one met again nearer is followed again, since more of it is within reach.
   */
  const holds = (type: ts.Type, seen: Map<ts.Type, number>, depth: number): boolean => {
    if ((seen.get(type) ?? Infinity) <= depth || depth > DEEPEST) return false
    seen.set(type, depth)
    const within = (other: ts.Type | undefined, further = 1): boolean =>
      other !== undefined && holds(other, seen, depth + further)
    if (isNamed(type.aliasSymbol) || isNamed(type.getSymbol()) || admits(type)) return true
    if (type.aliasTypeArguments?.some(each => within(each)) === true) return true
    if (type.flags & ts.TypeFlags.TypeParameter) {
      const declared = type.getSymbol()?.declarations?.find(ts.isTypeParameterDeclaration)
      return (
        (declared?.constraint !== undefined &&
          within(checker.getTypeFromTypeNode(declared.constraint))) ||
        within(checker.getBaseConstraintOfType(type))
      )
    }
    // A member of a union is no further in than the union.
    if (type.isUnionOrIntersection()) return type.types.some(each => within(each, 0))
    if (checker.getTypeArguments(type as ts.TypeReference)?.some(each => within(each)) === true)
      return true
    if (checker.getIndexInfosOfType(type).some(info => within(info.type))) return true
    return (
      (type.flags & ts.TypeFlags.Object) !== 0 &&
      type.getCallSignatures().length === 0 &&
      checker
        .getPropertiesOfType(type)
        .some(
          each =>
            each.declarations?.some(inSrc) === true && within(checker.getTypeOfSymbol(each), 2),
        )
    )
  }

  const found = new Set<string>()
  const anything = new Set<string>()
  /** Whether a call of `type` is given one, or a function that gives one. */
  const takes = (type: ts.Type, at: ts.Node): boolean =>
    type.getCallSignatures().some(call =>
      call.getParameters().some(each => {
        const given = checker.getTypeOfSymbolAtLocation(each, at)
        // A parameter typed `F & Checked<F>` takes an `F`.
        const parts = given.isIntersection() ? given.types : []
        const loaded = given.getCallSignatures().map(loader => loader.getReturnType())
        return [given, ...parts, ...loaded].some(one => holds(one, new Map(), 0))
      }),
    )

  const met = new Set<ts.Symbol>()
  const walk = (named: ts.Symbol, name: string, at: ts.Node, depth: number): void => {
    const symbol = named.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(named) : named
    if (met.has(symbol)) return
    met.add(symbol)
    if (symbol.flags & ts.SymbolFlags.Module)
      for (const inner of checker.getExportsOfModule(symbol))
        walk(inner, `${name}.${inner.name}`, at, depth)
    if (symbol.flags & ts.SymbolFlags.Interface && !isNamed(symbol))
      for (const each of checker.getPropertiesOfType(checker.getDeclaredTypeOfSymbol(symbol)))
        if (each.declarations?.some(inSrc) === true && takes(checker.getTypeOfSymbol(each), at))
          // A member keyed by a symbol is named `__@<symbol>@<id>`, whose id is the program's own.
          found.add(`${name}.${each.name.replace(/^__@(.*)@\d+$/, '[$1]')}`)
    if (!(symbol.flags & ts.SymbolFlags.Value)) return
    const type = checker.getTypeOfSymbolAtLocation(symbol, at)
    const calls = type.getCallSignatures()
    if (takes(type, at)) found.add(name)
    if (
      calls.some(call =>
        call.getParameters().some(each => isAnything(checker.getTypeOfSymbolAtLocation(each, at))),
      )
    )
      anything.add(name)
    // An object of functions (`Front.transition`).
    if (depth < 3 && calls.length === 0)
      for (const each of checker.getPropertiesOfType(type))
        if (each.declarations?.some(inSrc) === true)
          walk(each, `${name}.${each.name}`, at, depth + 1)
  }
  for (const entry of entries) {
    const file = program.getSourceFile(entry.file)
    const module = file === undefined ? undefined : checker.getSymbolAtLocation(file)
    if (file === undefined || module === undefined)
      throw new Error(`${entry.specifier} is not in the program`)
    const label = entry.specifier.replace(/^[^/]*\/[^/]*/, '') || '/'
    for (const each of checker.getExportsOfModule(module))
      walk(each, `${label}#${each.name}`, file, 0)
  }
  if (found.size === 0) throw new Error(`no published function takes ${types.join(' or ')}`)
  return { takes: [...found].sort(), anything: [...anything].sort() }
}
