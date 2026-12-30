/** Row 296. Every use of logical equality needs a reason its inputs are reads. */
import ts from 'typescript-6'
import { expect, it } from 'vitest'
import { publishedProgram, srcDirectory } from './support/typeCensusProgram.js'

// A namespace can be destructured without an import binding for the comparator.
const symbolOf = (node: ts.Identifier | ts.StringLiteral, checker: ts.TypeChecker) => {
  const parent = node.parent
  if (ts.isShorthandPropertyAssignment(parent))
    return checker.getShorthandAssignmentValueSymbol(parent)
  if (ts.isBindingElement(parent))
    return checker.getTypeAtLocation(parent.parent).getProperty(node.text)
  if (ts.isStringLiteral(node) && ts.isElementAccessExpression(parent))
    return checker.getTypeAtLocation(parent.expression).getProperty(node.text)
  return checker.getSymbolAtLocation(node)
}

const callers = () => {
  const program = publishedProgram(ts.sys.readDirectory(srcDirectory, ['.ts'], ['**/*.d.ts']))
  const checker = program.getTypeChecker()
  const targets = new Map<ts.Symbol, string>()
  for (const [file, name] of [
    ['nodeText.ts', 'same'],
    ['loweredBase.ts', 'same'],
    ['ops/sameAnswer.ts', 'sameAnswer'],
    ['ops/sameAnswer.ts', 'sameLawAnswer'],
  ] as const) {
    const source = program.getSourceFile(srcDirectory + file)!
    const symbol = checker
      .getExportsOfModule(checker.getSymbolAtLocation(source)!)
      .find(s => s.name === name)
    if (!symbol) throw new Error(`Missing ${name} in ${file}`)
    targets.set(symbol, file === 'loweredBase.ts' ? 'lowered' : name)
  }

  const uses: Record<string, number> = {}
  const names = new Set([...targets.keys()].map(symbol => symbol.name))
  // Include aliases exported through a barrel, including namespace access.
  for (const source of program.getSourceFiles()) {
    if (!source.fileName.startsWith(srcDirectory)) continue
    const module = checker.getSymbolAtLocation(source)
    if (!module) continue
    for (const symbol of checker.getExportsOfModule(module)) {
      if (symbol.flags & ts.SymbolFlags.Alias && targets.has(checker.getAliasedSymbol(symbol)))
        names.add(symbol.name)
    }
  }
  for (const source of program.getSourceFiles()) {
    if (!source.fileName.startsWith(srcDirectory) || source.isDeclarationFile) continue
    const file = source.fileName.slice(srcDirectory.length)
    const local = new Set(names)
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue
      const bindings = statement.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const binding of bindings.elements) {
          if (binding.propertyName && names.has(binding.propertyName.text))
            local.add(binding.name.text)
        }
      }
    }
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node))
        return
      if (
        ts.isIdentifier(node) ||
        (ts.isStringLiteral(node) && ts.isElementAccessExpression(node.parent))
      ) {
        if (!local.has(node.text)) return
        const parent = node.parent
        if (ts.isBindingElement(parent) && (parent.propertyName ?? parent.name) !== node) return
        // Both implementations inject their kernel into the same read and write choices.
        if (
          (file === 'storeChoice.ts' || file === 'placeChoice.ts') &&
          node.text === 'same' &&
          (ts.isBindingElement(parent) || ts.isParameter(parent))
        ) {
          const parameter = checker.getSymbolAtLocation(parent.name)
          if (ts.isIdentifier(parent.name)) local.add(parent.name.text)
          if (parameter) targets.set(parameter, 'injected')
          return
        }
        if (ts.isVariableDeclaration(parent) && parent.name === node) return
        const symbol = symbolOf(node, checker)
        if (!symbol) return
        const target = targets.get(
          symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol,
        )
        if (!target) return
        const key = `${target} in ${file}`
        uses[key] = (uses[key] ?? 0) + 1
        return
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return uses
}

it('accounts for every use of the kernel, its mirror and the referee', () => {
  expect(callers()).toEqual({
    // Read alternatives and candidate writes compared after reading them back.
    'injected in placeChoice.ts': 1,
    'injected in storeChoice.ts': 7,
    'same in placeGuided.ts': 1,
    'same in writeHoldsChoice.ts': 1,
    'lowered in loweredChoice.ts': 1,
    'lowered in loweredPlaced.ts': 1,
    'lowered in placeGuide.ts': 1,
    // Whole literal alternatives, child reset, comparison snapshots and operation arguments.
    'same in literalWhole.ts': 1,
    'same in machineMake.ts': 1,
    'same in nodeText.ts': 1,
    'same in ops/enteredAs.ts': 1,
    'same in ops/eq.ts': 4,
    'lowered in loweredOps.ts': 4,
    'same in ops/traits.ts': 1,
    // Referee recursion and agreement with evaluation, residuals and decoded SQL.
    'same in ops/sameAnswer.ts': 1,
    'sameAnswer in ops/sameAnswer.ts': 1,
    'sameAnswer in conformance.ts': 5,
    'sameAnswer in conformanceLowerings.ts': 1,
    // Expressions, ensures and emitted answers. Never a raw state or observed write.
    'sameAnswer in hostBatch.ts': 2,
    'sameAnswer in mutantEquivalence.ts': 2,
    'sameAnswer in mutantOutcome.ts': 1,
    'sameAnswer in mutantReport.ts': 1,
    'sameAnswer in operationChecks.ts': 3,
    'sameAnswer in syntax.ts': 1,
    'sameAnswer in temporalDiagnoseFacts.ts': 8,
    // Law equations may compare refusals from different places.
    'sameLawAnswer in foldChecks.ts': 6,
    'sameLawAnswer in ops/lawEquations.ts': 2,
    'sameLawAnswer in propertyChecks.ts': 8,
  })
}, 60000)
