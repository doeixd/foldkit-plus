/**
 * The walker behind the type composition census (W12 item 69 phase 1, design
 * §3.4): which published signatures spell a consumed generic by its defaults,
 * with `any` or at its extremes, and which consumed generic declares no
 * variance record. It reads syntax and symbols through the checker's call
 * signatures, never a diagnostic, so its answer is the same under every
 * TypeScript version that has a compiler API.
 *
 * It walks the checker's signatures, not the syntax: a property-access
 * re-export, a function made by a call and a destructured binding are
 * callable exports a declaration walk misses (the design's prototype missed
 * 50), and the self-test holds each of the three.
 */
import ts from 'typescript-6'

export type FindingKind =
  /** A consumed generic spelled with fewer arguments than it has parameters. */
  | 'defaulted'
  /** `any` as an argument of a consumed generic. */
  | 'anyArgument'
  /** `unknown` or `never` as an argument of a consumed generic. */
  | 'extreme'
  /** `any` elsewhere in a published parameter or constraint. */
  | 'any'
  /** `any` in an exported type alias. */
  | 'anyAlias'
  /** A consumed generic that declares no variance record. */
  | 'noRecord'

export interface Finding {
  readonly kind: FindingKind
  /** The published function, or `Interface.method`; for `noRecord` the generic. */
  readonly consumer: string
  /** The parameter (or `<T>` for a type parameter's constraint), with the member path of a descent. */
  readonly parameter: string
  /** The consumed generic named by the finding; empty for `any`. */
  readonly generic: string
}

export const keyOf = (finding: Finding): string =>
  [finding.consumer, finding.parameter, `${finding.kind} ${finding.generic}`.trim()]
    .filter(part => part !== '')
    .join(' :: ')

export interface Entry {
  readonly specifier: string
  readonly file: string
}

export interface CensusInput {
  readonly program: ts.Program
  readonly entries: ReadonlyArray<Entry>
  /** Forward-slash directory prefix of the package's `src`. */
  readonly srcDir: string
  /** Generics the design names as consumed before they declare a record, by name. */
  readonly consumed: ReadonlyArray<string>
}

export interface Census {
  readonly findings: ReadonlyArray<Finding>
  /** Each walked callable's declaration, for the table's row references. */
  readonly consumers: ReadonlyMap<ts.Node, string>
  /** Published consumers per consumed generic, however each spells it. */
  readonly takenBy: ReadonlyMap<string, ReadonlySet<string>>
}

const normal = (file: string): string => file.replace(/\\/g, '/')

/** `@doeixd/metakit/sql` as `/sql`; the root entry as `/`. */
const entryLabel = (entry: Entry): string => entry.specifier.replace(/^[^/]*\/[^/]*/, '') || '/'

/**
 * Whether a declaration of a generic has a `[...TypeId]` member that is an
 * object type or a `Variance<...>`: its variance record. A brand (`: true`) is
 * not one.
 */
const declaresRecord = (declaration: ts.Declaration): boolean => {
  let found = false
  const visit = (node: ts.Node): void => {
    if (found) return
    if (
      ts.isPropertySignature(node) &&
      ts.isComputedPropertyName(node.name) &&
      /TypeId$/.test(node.name.expression.getText()) &&
      node.type !== undefined &&
      (ts.isTypeLiteralNode(node.type) ||
        (ts.isTypeReferenceNode(node.type) && /Variance$/.test(node.type.typeName.getText())))
    ) {
      found = true
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(declaration)
  return found
}

/**
 * An argument at an extreme the generic's own annotation does not make its top:
 * `never` for an `in` parameter and `unknown` for an `out` one are the top, so
 * `Expr<never, unknown>` is deliberate; the same arguments to an unannotated or
 * `in out` parameter are a guess that accepts nothing.
 */
const isExtreme = (
  argument: ts.TypeNode,
  parameter: ts.TypeParameterDeclaration | undefined,
): boolean => {
  const has = (kind: ts.SyntaxKind): boolean =>
    parameter?.modifiers?.some(modifier => modifier.kind === kind) === true
  const isIn = has(ts.SyntaxKind.InKeyword)
  const isOut = has(ts.SyntaxKind.OutKeyword)
  if (argument.kind === ts.SyntaxKind.NeverKeyword) return !(isIn && !isOut)
  if (argument.kind === ts.SyntaxKind.UnknownKeyword) return !(isOut && !isIn)
  return false
}

export const censusOf = ({ program, entries, srcDir, consumed }: CensusInput): Census => {
  const checker = program.getTypeChecker()
  const inSrc = (node: ts.Node): boolean => normal(node.getSourceFile().fileName).startsWith(srcDir)
  const resolve = (symbol: ts.Symbol): ts.Symbol => {
    let s = symbol
    while (s.flags & ts.SymbolFlags.Alias) s = checker.getAliasedSymbol(s)
    return s
  }

  // The registry: a generic is consumed when the design names it or when it declares a record.
  const generics = new Map<string, Array<ts.InterfaceDeclaration | ts.TypeAliasDeclaration>>()
  for (const file of program.getSourceFiles()) {
    if (!normal(file.fileName).startsWith(srcDir)) continue
    for (const statement of file.statements) {
      if (
        (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
        (statement.typeParameters?.length ?? 0) > 0
      ) {
        const list = generics.get(statement.name.text) ?? []
        list.push(statement)
        generics.set(statement.name.text, list)
      }
    }
  }
  const consumedNames = new Set(consumed)
  for (const [name, declarations] of generics)
    if (declarations.some(declaresRecord)) consumedNames.add(name)

  const findings = new Map<string, Finding>()
  const takenBy = new Map<string, Set<string>>()
  const record = (finding: Finding): void => {
    findings.set(keyOf(finding), finding)
  }

  for (const name of consumedNames)
    if (!generics.has(name))
      throw new Error(`consumed generic "${name}" is declared nowhere in src`)
  for (const name of consumedNames) {
    const declarations = generics.get(name)!
    if (!declarations.some(declaresRecord))
      record({ kind: 'noRecord', consumer: name, parameter: '', generic: name })
  }

  /** The `src` declaration a type reference names, if it is one of the generics or a plain shape. */
  const declarationOf = (node: ts.TypeReferenceNode): ts.Declaration | undefined => {
    const symbol = checker.getSymbolAtLocation(node.typeName)
    if (symbol === undefined) return undefined
    return resolve(symbol).declarations?.find(inSrc)
  }

  /**
   * A shape worth descending into one level: an interface, or an alias of an
   * object type, that is not itself a consumed generic. A conditional or
   * mapped alias (an accessor) is read as a reference, never entered: its body
   * is where the generic is deliberately spelled.
   */
  const membersOf = (declaration: ts.Declaration): ReadonlyArray<ts.TypeElement> | undefined => {
    if (ts.isInterfaceDeclaration(declaration)) return declaration.members
    if (ts.isTypeAliasDeclaration(declaration)) {
      const type = declaration.type
      if (ts.isTypeLiteralNode(type)) return type.members
    }
    return undefined
  }

  const visitType = (
    node: ts.TypeNode | undefined,
    consumer: string,
    parameter: string,
    depth: number,
    insideConsumedArgument: boolean,
  ): void => {
    if (node === undefined) return
    if (node.kind === ts.SyntaxKind.AnyKeyword && !insideConsumedArgument) {
      record({ kind: 'any', consumer, parameter, generic: '' })
      return
    }
    if (ts.isTypeReferenceNode(node)) {
      const declaration = declarationOf(node)
      const name =
        declaration !== undefined &&
        (ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration))
          ? declaration.name.text
          : undefined
      if (name !== undefined && consumedNames.has(name)) {
        const taken = takenBy.get(name) ?? new Set<string>()
        taken.add(consumer)
        takenBy.set(name, taken)
        const given = node.typeArguments ?? []
        const total = (declaration as ts.InterfaceDeclaration).typeParameters?.length ?? 0
        if (given.length < total) record({ kind: 'defaulted', consumer, parameter, generic: name })
        if (given.some(argument => argument.kind === ts.SyntaxKind.AnyKeyword))
          record({ kind: 'anyArgument', consumer, parameter, generic: name })
        const parameters = (declaration as ts.InterfaceDeclaration).typeParameters ?? []
        if (given.some((argument, index) => isExtreme(argument, parameters[index])))
          record({ kind: 'extreme', consumer, parameter, generic: name })
        for (const argument of given) visitType(argument, consumer, parameter, depth, true)
        return
      }
      if (declaration !== undefined && depth === 0) {
        const members = membersOf(declaration)
        if (members !== undefined)
          for (const member of members) visitMember(member, consumer, parameter, depth + 1)
      }
    }
    // A member or a parameter of a type literal or a function type is no TypeNode itself.
    const descend = (parent: ts.Node): void =>
      ts.forEachChild(parent, child =>
        ts.isTypeNode(child)
          ? visitType(child, consumer, parameter, depth, insideConsumedArgument)
          : descend(child),
      )
    descend(node)
  }

  const visitSignature = (
    signature: ts.SignatureDeclaration,
    consumer: string,
    prefix: string,
    depth: number,
  ): void => {
    for (const typeParameter of signature.typeParameters ?? [])
      visitType(
        typeParameter.constraint,
        consumer,
        `${prefix}<${typeParameter.name.text}>`,
        depth,
        false,
      )
    for (const parameter of signature.parameters)
      visitType(parameter.type, consumer, `${prefix}${parameter.name.getText()}`, depth, false)
  }

  const visitMember = (
    member: ts.TypeElement,
    consumer: string,
    parameter: string,
    depth: number,
  ): void => {
    const name = member.name?.getText() ?? ''
    if (ts.isPropertySignature(member)) {
      visitType(member.type, consumer, `${parameter}.${name}`, depth, false)
    } else if (ts.isMethodSignature(member)) {
      visitSignature(member, consumer, `${parameter}.${name}:`, depth)
    }
  }

  const consumers = new Map<ts.Node, string>()
  const walkSignatures = (type: ts.Type, name: string): void => {
    for (const signature of type.getCallSignatures()) {
      const declaration = signature.getDeclaration()
      if (declaration === undefined || !inSrc(declaration) || consumers.has(declaration)) continue
      consumers.set(declaration, name)
      visitSignature(declaration, name, '', 0)
    }
  }

  const seenSymbols = new Set<ts.Symbol>()
  const walkExport = (symbol: ts.Symbol, name: string, anchor: ts.Node, depth: number): void => {
    const target = resolve(symbol)
    if (seenSymbols.has(target)) return
    seenSymbols.add(target)
    if (target.flags & ts.SymbolFlags.Module) {
      for (const inner of checker.getExportsOfModule(target))
        walkExport(inner, `${name}.${inner.name}`, anchor, depth)
    }
    if (target.flags & ts.SymbolFlags.Value) {
      const type = checker.getTypeOfSymbolAtLocation(target, anchor)
      walkSignatures(type, name)
      const own = target.valueDeclaration
      if (depth === 0 && own !== undefined && inSrc(own) && type.getCallSignatures().length === 0) {
        // An object of functions declared in src (`export const Sql = { toUpdate }`).
        for (const property of checker.getPropertiesOfType(type)) {
          const propertyType = checker.getTypeOfSymbolAtLocation(property, anchor)
          walkSignatures(propertyType, `${name}.${property.name}`)
        }
      }
    }
    if (target.flags & ts.SymbolFlags.Interface) {
      for (const declaration of target.declarations ?? []) {
        if (!ts.isInterfaceDeclaration(declaration) || !inSrc(declaration)) continue
        if (consumedNames.has(declaration.name.text)) continue
        for (const member of declaration.members) {
          if (ts.isMethodSignature(member)) {
            const consumer = `${name}.${member.name.getText()}`
            if (consumers.has(member)) continue
            consumers.set(member, consumer)
            visitSignature(member, consumer, '', 0)
          } else if (
            ts.isPropertySignature(member) &&
            member.type &&
            ts.isFunctionTypeNode(member.type)
          ) {
            const consumer = `${name}.${member.name.getText()}`
            if (consumers.has(member.type)) continue
            consumers.set(member.type, consumer)
            visitSignature(member.type, consumer, '', 0)
          }
        }
      }
    }
    if (target.flags & ts.SymbolFlags.TypeAlias) {
      for (const declaration of target.declarations ?? []) {
        if (!ts.isTypeAliasDeclaration(declaration) || !inSrc(declaration)) continue
        if (declaration.typeParameters !== undefined && consumedNames.has(declaration.name.text))
          continue
        const text = declaration.type
        const hasAny = (node: ts.Node): boolean =>
          node.kind === ts.SyntaxKind.AnyKeyword || ts.forEachChild(node, hasAny) === true
        if (hasAny(text)) record({ kind: 'anyAlias', consumer: name, parameter: '', generic: '' })
      }
    }
  }

  for (const entry of entries) {
    const file = program.getSourceFile(entry.file)
    if (file === undefined) throw new Error(`entry ${entry.specifier} is not in the program`)
    const module = checker.getSymbolAtLocation(file)
    if (module === undefined) continue
    for (const exported of checker.getExportsOfModule(module))
      walkExport(exported, `${entryLabel(entry)}#${exported.name}`, file, 0)
  }

  return {
    findings: [...findings.values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b))),
    consumers,
    takenBy,
  }
}
