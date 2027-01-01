/**
 * The seam map (`docs/seams.md`) is checked against `src`.
 *
 * What it checks:
 * - each row fills every column, and each cell is made of the four kinds the
 *   page defines (consumes, refuses, own copy, does not meet);
 * - a *consumes* cell's reader imports the named export, as the import graph
 *   resolves it (named and namespace imports, through re-exports), never by
 *   searching text;
 * - a *refuses* cell's reader names the refusal (an identifier or a string);
 * - an *own copy* cell names an issue, and its modules still hold a copy the
 *   row's detectors find, unless the cell is in flight or checked by review;
 * - the specification step (`test/spec/`), whose copies are by design, imports
 *   only Effect, itself and the types of `@doeixd/metakit`;
 * - each row's detectors find no answer in `src` outside the row's kernel,
 *   its own copies and its listed other answers.
 *
 * What it cannot check: an answer that matches none of a row's detectors (the
 * detectors are a short explicit list per row, below), whether an issue is
 * still open (no network in a test), and whether a reader uses the export it
 * imports for every case of the question. Those are read by review, and a
 * cell whose whole claim is of that kind says "checked by review".
 */
import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import ts from 'typescript-6'
import { beforeAll, describe, expect, it } from 'vitest'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)
const specDir = new URL('test/spec/', packageDir)

const readSources = (dir = srcDir): Map<string, string> =>
  new Map(
    readdirSync(dir, { recursive: true, encoding: 'utf8' }).flatMap(path => {
      const file = path.replaceAll('\\', '/')
      if (!file.endsWith('.ts') || file.endsWith('.d.ts')) return []
      return [[file, readFileSync(new URL(file, dir), 'utf8')] as const]
    }),
  )

const texts = readSources()
const specTexts = readSources(specDir)
const doc = readFileSync(new URL('docs/seams.md', packageDir), 'utf8')

const sources = new Map(
  [...texts].map(
    ([file, text]) =>
      [file, ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)] as const,
  ),
)

// --- The import graph: what each module's value imports resolve to. ---

const resolveSpecifier = (importer: string, specifier: string): string | undefined => {
  if (!specifier.startsWith('.')) return undefined
  const target = posix.join(posix.dirname(importer), specifier).replace(/\.js$/, '.ts')
  return [target, `${target}.ts`, posix.join(target, 'index.ts')].find(each => sources.has(each))
}

const specifierOf = (node: ts.ImportDeclaration | ts.ExportDeclaration): string | undefined =>
  node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
    ? node.moduleSpecifier.text
    : undefined

/** The module and name a value import binds `local` to in `module` (`import { a as local } from './m.js'`). */
const importedAs = (
  module: string,
  local: string,
): { readonly from: string; readonly name: string } | undefined => {
  for (const statement of sources.get(module)?.statements ?? []) {
    if (!ts.isImportDeclaration(statement)) continue
    const specifier = specifierOf(statement)
    const from = specifier === undefined ? undefined : resolveSpecifier(module, specifier)
    const bindings = statement.importClause?.namedBindings
    if (from === undefined || !bindings || !ts.isNamedImports(bindings)) continue
    for (const element of bindings.elements)
      if (element.name.text === local)
        return { from, name: (element.propertyName ?? element.name).text }
  }
  return undefined
}

/** The module and name that define `name` as `module` exports it, following re-exports. */
const origin = (module: string, name: string, seen = new Set<string>()): string | undefined => {
  const key = `${module}#${name}`
  if (seen.has(key)) return undefined
  seen.add(key)
  const source = sources.get(module)
  if (!source) return undefined
  const stars: Array<string> = []
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const specifier = specifierOf(statement)
      const target = specifier === undefined ? undefined : resolveSpecifier(module, specifier)
      const clause = statement.exportClause
      if (clause === undefined) {
        if (target !== undefined) stars.push(target)
        continue
      }
      if (!ts.isNamedExports(clause)) continue
      for (const element of clause.elements) {
        if (element.name.text !== name) continue
        const local = (element.propertyName ?? element.name).text
        if (target !== undefined) return origin(target, local, seen)
        const imported = importedAs(module, local)
        if (imported !== undefined) return origin(imported.from, imported.name, seen)
        return local === name ? key : origin(module, local, seen)
      }
      continue
    }
    const exported = ts.canHaveModifiers(statement)
      ? ts.getModifiers(statement)?.some(each => each.kind === ts.SyntaxKind.ExportKeyword)
      : false
    if (!exported) continue
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) return key
      }
    } else if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return key
    }
  }
  for (const star of stars) {
    const found = origin(star, name, seen)
    if (found !== undefined) return found
  }
  return undefined
}

/** Every `module#name` a module's value imports reach: named imports, and namespace members it reads. */
const consumed = (module: string): ReadonlySet<string> => {
  const source = sources.get(module)
  const out = new Set<string>()
  if (!source) return out
  const namespaces = new Map<string, string>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const specifier = specifierOf(statement)
    const target = specifier === undefined ? undefined : resolveSpecifier(module, specifier)
    const clause = statement.importClause
    if (target === undefined || clause === undefined || clause.isTypeOnly) continue
    const bindings = clause.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) namespaces.set(bindings.name.text, target)
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if (element.isTypeOnly) continue
        const found = origin(target, (element.propertyName ?? element.name).text)
        if (found !== undefined) out.add(found)
      }
    }
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaces.has(node.expression.text)
    ) {
      const found = origin(namespaces.get(node.expression.text)!, node.name.text)
      if (found !== undefined) out.add(found)
    }
    ts.forEachChild(node, visit)
  }
  if (namespaces.size > 0) visit(source)
  return out
}

/** Whether `module` names `name` as an identifier or a string. */
const names = (module: string, name: string): boolean => {
  let found = false
  const visit = (node: ts.Node): void => {
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === name) found = true
    if (!found) ts.forEachChild(node, visit)
  }
  const source = sources.get(module)
  if (source) visit(source)
  return found
}

// --- The specification step: the one reader that must not consume a kernel. ---

/** Every module `source` loads or names, and whether only for its types. */
const importsOf = (
  source: ts.SourceFile,
): ReadonlyArray<{ readonly specifier: string; readonly isType: boolean }> => {
  const out: Array<{ readonly specifier: string; readonly isType: boolean }> = []
  const visit = (node: ts.Node): void => {
    const specifier =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? specifierOf(node) : undefined
    if (specifier !== undefined)
      out.push({
        specifier,
        isType: ts.isImportDeclaration(node)
          ? node.importClause?.isTypeOnly === true
          : ts.isExportDeclaration(node) && node.isTypeOnly,
      })
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    )
      out.push({ specifier: node.arguments[0]?.getText(source) ?? '', isType: false })
    if (ts.isImportEqualsDeclaration(node))
      out.push({ specifier: node.moduleReference.getText(source), isType: false })
    ts.forEachChild(node, visit)
  }
  visit(source)
  return out
}

/** The imports of a specification module that could bring it an answer of the kernel's. */
const kernelImports = (source: ts.SourceFile): ReadonlyArray<string> =>
  importsOf(source).flatMap(({ specifier, isType }) =>
    specifier === 'effect' ||
    /^\.\/[\w-]+\.js$/.test(specifier) ||
    (isType && specifier === '@doeixd/metakit')
      ? []
      : [specifier],
  )

// --- The detectors: per row, the shapes of an answer to the row's question. ---

type Detector = { readonly what: string; readonly finds: (source: ts.SourceFile) => boolean }

const some = (source: ts.Node, test: (node: ts.Node) => boolean): boolean => {
  let found = false
  const visit = (node: ts.Node): void => {
    if (test(node)) found = true
    if (!found) ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const isComparison = (node: ts.Node): boolean =>
  ts.isBinaryExpression(node.parent) &&
  [
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
  ].includes(node.parent.operatorToken.kind)

/** The string literals among `node`'s own members: an array's elements, a union's literal types, a conditional's branches. */
const literalsOf = (node: ts.Node): ReadonlyArray<string> => {
  if (ts.isArrayLiteralExpression(node))
    return node.elements.flatMap(each => (ts.isStringLiteral(each) ? [each.text] : []))
  if (ts.isUnionTypeNode(node))
    return node.types.flatMap(each =>
      ts.isLiteralTypeNode(each) && ts.isStringLiteral(each.literal) ? [each.literal.text] : [],
    )
  if (ts.isConditionalExpression(node)) {
    const out: Array<string> = []
    let at: ts.Expression = node
    while (ts.isConditionalExpression(at)) {
      if (ts.isStringLiteral(at.whenTrue)) out.push(at.whenTrue.text)
      at = at.whenFalse
    }
    if (ts.isStringLiteral(at)) out.push(at.text)
    return out
  }
  return []
}

const holdsThree = (node: ts.Node, among: ReadonlySet<string>): boolean =>
  new Set(literalsOf(node).filter(each => among.has(each))).size >= 3

const absenceForms = new Set(['none', 'null', 'undefined', 'omit', 'omitted'])
const stageNames = new Set([
  'Input',
  'Supplied',
  'State',
  'Guard',
  'WriteValues',
  'EmitValues',
  'Writes',
  'Written',
  'Variant',
  'Hold',
  'InsideOption',
  'MissingParent',
  'Mutate',
])

/** A union given to `Extract` or `Exclude` narrows a type it is checked against: no list of its own. */
const narrowsAType = (node: ts.Node): boolean =>
  ts.isTypeReferenceNode(node.parent) &&
  ts.isIdentifier(node.parent.typeName) &&
  ['Extract', 'Exclude'].includes(node.parent.typeName.text)

/** The readers whose answers are claimed over a domain of values: where a second domain check would live. */
const answeringReaders = (file: string): boolean =>
  file.startsWith('abstract/') ||
  file.startsWith('prove/') ||
  file.startsWith('pairs') ||
  file.startsWith('temporal') ||
  file.startsWith('tooling') ||
  ['prove.ts', 'ops/judge.ts', 'ops/residualize.ts', 'residualJudge.ts'].includes(file)

const calls = (node: ts.Node, name: string): boolean =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name

/** Whether `source`'s text holds `pattern`: a cheap test before a detector walks the tree. */
const mentions = (source: ts.SourceFile, pattern: RegExp): boolean => pattern.test(source.text)

/** A `Path(…)` or `Node.Path(…)` call given an object literal: a path node built by hand. */
const pathLiteral = (node: ts.Node): ts.ObjectLiteralExpression | undefined => {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) return undefined
  const [arg] = node.arguments
  const callee = node.expression
  const isPath =
    (ts.isIdentifier(callee) && callee.text === 'Path') ||
    (ts.isPropertyAccessExpression(callee) &&
      callee.name.text === 'Path' &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === 'Node')
  return isPath && arg !== undefined && ts.isObjectLiteralExpression(arg) ? arg : undefined
}

const propertyNamed = (
  literal: ts.ObjectLiteralExpression,
  name: string,
): ts.ObjectLiteralElementLike | undefined =>
  literal.properties.find(
    each =>
      (ts.isPropertyAssignment(each) || ts.isShorthandPropertyAssignment(each)) &&
      ts.isIdentifier(each.name) &&
      each.name.text === name,
  )

/** The object literal a spread `...name` reads, where `name` is a constant of this file holding one. */
const spreadLiteral = (
  source: ts.SourceFile,
  spread: ts.Expression,
): ts.ObjectLiteralExpression | undefined => {
  if (!ts.isIdentifier(spread)) return undefined
  let out: ts.ObjectLiteralExpression | undefined
  some(source, node => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === spread.text &&
      node.initializer !== undefined &&
      ts.isObjectLiteralExpression(node.initializer)
    )
      out = node.initializer
    return out !== undefined
  })
  return out
}

/**
 * How a hand-built path stands to its read forms: it carries them (a `forms` property, or a
 * spread that names them), copies another path whole (`...path`), or neither.
 */
const formsOfLiteral = (
  source: ts.SourceFile,
  literal: ts.ObjectLiteralExpression,
): 'carried' | 'copied' | 'none' => {
  if (propertyNamed(literal, 'forms') !== undefined) return 'carried'
  let copied = false
  for (const each of literal.properties) {
    if (!ts.isSpreadAssignment(each)) continue
    if (
      ts.isCallExpression(each.expression) &&
      each.expression.expression.getText(source) === 'Node.placedRead'
    )
      return 'carried'
    const local = spreadLiteral(source, each.expression)
    if (/\bforms\b|Forms\b/.test((local ?? each.expression).getText(source))) return 'carried'
    if (
      local === undefined &&
      (ts.isIdentifier(each.expression) || ts.isPropertyAccessExpression(each.expression))
    )
      copied = true
  }
  return copied ? 'copied' : 'none'
}

/** Whether `node` is inside the function a rewriter gives for a path: a `Path:` arm, or `rewriteReads`'s first argument. */
const inPathArm = (node: ts.Node): boolean => {
  for (let at = node.parent; at !== undefined; at = at.parent) {
    if (!ts.isArrowFunction(at) && !ts.isFunctionExpression(at)) continue
    const holder = at.parent
    return (
      (ts.isPropertyAssignment(holder) &&
        ts.isIdentifier(holder.name) &&
        holder.name.text === 'Path') ||
      (ts.isCallExpression(holder) &&
        /\brewriteReads$/.test(holder.expression.getText()) &&
        holder.arguments[0] === at)
    )
  }
  return false
}

/** A function, declared or written as a value. */
const isFunction = (node: ts.Node): node is ts.SignatureDeclaration =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)

/** Whether `fn`, less the functions it names, compares a field's name with a key and reads `indexSignatures` but for its length. */
const stepsToKey = (fn: ts.Node): boolean => {
  let byName = false
  let signatures = false
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node)) {
      byName ||=
        node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        node.left.name.text === 'name' &&
        ts.isIdentifier(node.right)
    } else if (ts.isCallExpression(node)) {
      byName ||= node.expression.getText() === 'propertyOf'
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === 'indexSignatures') {
      signatures ||= !(
        ts.isPropertyAccessExpression(node.parent) && node.parent.name.text === 'length'
      )
    }
    ts.forEachChild(node, child => {
      if (!isFunction(child) || ts.isCallExpression(node)) visit(child)
    })
  }
  ts.forEachChild(fn, visit)
  return byName && signatures
}

/** Whether `fn` asks one question of `SchemaAST` (`isObjects`, …) of two of its own parameters: two Schemas walked side by side. */
const walksTwoSchemas = (fn: ts.SignatureDeclaration): boolean => {
  const parameters = new Set(
    fn.parameters.flatMap(each => (ts.isIdentifier(each.name) ? [each.name.text] : [])),
  )
  if (parameters.size < 2) return false
  const asked = new Map<string, string>()
  return some(fn, node => {
    if (
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression) ||
      node.expression.expression.getText() !== 'SchemaAST' ||
      !/^is[A-Z]/.test(node.expression.name.text)
    )
      return false
    const [arg] = node.arguments
    if (arg === undefined || !ts.isIdentifier(arg) || !parameters.has(arg.text)) return false
    const question = node.expression.name.text
    const before = asked.get(question)
    asked.set(question, arg.text)
    return before !== undefined && before !== arg.text
  })
}

/** Whether `node` holds a call of `callee`, as written (`name` or `Namespace.name`). */
const callsWithin = (node: ts.Node, callee: string): boolean => {
  let found = false
  const visit = (at: ts.Node): void => {
    if (ts.isCallExpression(at) && at.expression.getText() === callee) found = true
    if (!found) ts.forEachChild(at, visit)
  }
  visit(node)
  return found
}

/**
 * The names among `node`'s own members, as a list of variants spells them: `literalsOf`'s, the
 * `_tag`s of a union of object types, the keys of a type literal (a `Data.TaggedEnum`'s map), and
 * the tags of an array of tagged constructors (`[Schema.TaggedStruct('Invalid', …), …]`).
 */
const variantsOf = (node: ts.Node): ReadonlyArray<string> => {
  if (ts.isUnionTypeNode(node))
    return [
      ...literalsOf(node),
      ...node.types.flatMap(each => {
        if (!ts.isTypeLiteralNode(each)) return []
        const tag = each.members.find(
          member =>
            ts.isPropertySignature(member) &&
            ts.isIdentifier(member.name) &&
            member.name.text === '_tag',
        )
        return tag !== undefined &&
          ts.isPropertySignature(tag) &&
          tag.type !== undefined &&
          ts.isLiteralTypeNode(tag.type) &&
          ts.isStringLiteral(tag.type.literal)
          ? [tag.type.literal.text]
          : []
      }),
    ]
  if (ts.isTypeLiteralNode(node))
    return node.members.flatMap(member =>
      member.name !== undefined && ts.isIdentifier(member.name) ? [member.name.text] : [],
    )
  if (ts.isArrayLiteralExpression(node))
    return [
      ...literalsOf(node),
      ...node.elements.flatMap(each =>
        ts.isCallExpression(each) &&
        each.arguments[0] !== undefined &&
        ts.isStringLiteral(each.arguments[0])
          ? [each.arguments[0].text]
          : [],
      ),
    ]
  return literalsOf(node)
}

const namesThree = (node: ts.Node, among: ReadonlySet<string>): boolean =>
  new Set(variantsOf(node).filter(each => among.has(each))).size >= 3

/** The reasons a step refuses for that no stage list names. */
const stepReasons = new Set([
  'UnknownMessage',
  'GuardRefused',
  'Evaluation',
  'Unwritable',
  'Invalid',
  'Unreadable',
  'Unavailable',
  'Unobservable',
])
const evaluationReasons = new Set([
  'unsafe-integer',
  'non-finite',
  'ill-typed',
  'unmatched',
  'unportable',
  'unsupported',
  'failed',
  'duplicate-key',
  'ambiguous',
])

/** A string literal, or a comparison of `_tag` with one: `x._tag === 'Invalid'`, `Why.$is('Invalid')`. */
const testsTag = (node: ts.Node, tag: string): boolean =>
  (ts.isBinaryExpression(node) &&
    [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(
      node.operatorToken.kind,
    ) &&
    [node.left, node.right].some(side => ts.isStringLiteral(side) && side.text === tag) &&
    [node.left, node.right].some(
      side => ts.isPropertyAccessExpression(side) && side.name.text === '_tag',
    )) ||
  (ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === '$is' &&
    node.arguments.some(arg => ts.isStringLiteral(arg) && arg.text === tag))

const NUL = '\u0000'
const surrogateEnds = new Set(['\uD800', '\uDBFF', '\uDC00', '\uDFFF'])

/** A text compared against `among` by a call (`includes`, `indexOf`) or by `===`. */
const textTest = (node: ts.Node, among: (text: string) => boolean): boolean =>
  (ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ['includes', 'indexOf'].includes(node.expression.name.text) &&
    node.arguments.some(arg => ts.isStringLiteral(arg) && among(arg.text))) ||
  (ts.isBinaryExpression(node) &&
    [
      ts.SyntaxKind.EqualsEqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsEqualsToken,
      ts.SyntaxKind.GreaterThanEqualsToken,
      ts.SyntaxKind.LessThanEqualsToken,
    ].includes(node.operatorToken.kind) &&
    [node.left, node.right].some(side => ts.isStringLiteral(side) && among(side.text)))

/** Text that stands where a secret was: the marker's id, or a printed placeholder. */
const isMarkerText = (text: string): boolean =>
  text === 'metakit/Redacted' || /^[<[]redacted[>\]]$/i.test(text)

/**
 * A `isEffectRedacted(…)` test whose branch returns a replacement: the marker, a marker made
 * on the spot, or a placeholder text. A branch that returns what the secret holds, or a
 * boolean, reads the secret and replaces nothing.
 */
const replacesSecret = (node: ts.Node): boolean => {
  if (
    !ts.isIfStatement(node) ||
    !ts.isCallExpression(node.expression) ||
    node.expression.expression.getText() !== 'isEffectRedacted'
  )
    return false
  const branch = node.thenStatement
  const returned = (ts.isBlock(branch) ? branch.statements : [branch]).flatMap(each =>
    ts.isReturnStatement(each) && each.expression !== undefined ? [each.expression] : [],
  )
  return returned.some(
    each =>
      /^(REDACTED_MARKER|marker\(\)|hidden)$/.test(each.getText()) ||
      some(
        each.getSourceFile(),
        inner =>
          inner.pos >= each.pos &&
          inner.end <= each.end &&
          ts.isStringLiteralLike(inner) &&
          isMarkerText(inner.text),
      ),
  )
}

/** The names a module compares by identity under: `Object.is`, and `platform.ts`'s captured `same` as it is imported. */
const identityNames = (source: ts.SourceFile): ReadonlySet<string> => {
  const out = new Set(['Object.is'])
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const specifier = specifierOf(statement)
    const bindings = statement.importClause?.namedBindings
    if (!specifier?.endsWith('/platform.js') || !bindings || !ts.isNamedImports(bindings)) continue
    for (const element of bindings.elements)
      if ((element.propertyName ?? element.name).text === 'same') out.add(element.name.text)
  }
  return out
}

const detectors: Readonly<Record<string, ReadonlyArray<Detector>>> = {
  'Absence and the hold of a written null': [
    {
      what: "a null-write policy produced ('whereAbsent' outside a comparison)",
      finds: source =>
        some(
          source,
          node =>
            (ts.isStringLiteral(node) && node.text === 'whereAbsent' && !isComparison(node)) ||
            (ts.isLiteralTypeNode(node) &&
              ts.isStringLiteral(node.literal) &&
              node.literal.text === 'whereAbsent'),
        ),
    },
    {
      what: 'a marker for a key left out (a Symbol whose description names absence, declared or inline)',
      finds: source =>
        some(
          source,
          node =>
            ts.isCallExpression(node) &&
            /^Symbol(\.for)?$/.test(node.expression.getText(source)) &&
            node.arguments.some(
              arg => ts.isStringLiteral(arg) && /absent|left ?out|omit/i.test(arg.text),
            ),
        ),
    },
    {
      what: 'a choice among three or more absence forms (none, null, undefined, omit)',
      finds: source => some(source, node => holdsThree(node, absenceForms)),
    },
  ],
  "A step's stages and their order": [
    {
      what: 'three or more stage names listed together (an array, a union or a conditional)',
      finds: source => some(source, node => holdsThree(node, stageNames) && !narrowsAType(node)),
    },
  ],
  'The domain of an answer (`covers`)': [
    {
      what: 'in a reader that answers over a domain: Schema.is of a whole Schema, or the domain check built from its parts',
      finds: source =>
        answeringReaders(source.fileName) &&
        some(
          source,
          node =>
            (ts.isCallExpression(node) &&
              node.expression.getText(source) === 'Schema.is' &&
              node.arguments.length === 1 &&
              !ts.isCallExpression(node.arguments[0]!)) ||
            calls(node, 'holdsOnlyDeclared') ||
            calls(node, 'checkOfType'),
        ),
    },
  ],
  'Equality of two values': [
    {
      what: "Effect's equality asked or given (`Equal.equals`, `Equal.equivalence`, an `[Equal.symbol]` method)",
      finds: source =>
        some(
          source,
          node =>
            ts.isPropertyAccessExpression(node) &&
            /^Equal\.(equals|equivalence|symbol)$/.test(node.getText(source)),
        ),
    },
    {
      what: 'a two-parameter function that compares its own two parameters by identity (`Object.is(a, b)`, or the captured `same`/`objectIs` of `platform.ts`)',
      finds: source => {
        const identity = identityNames(source)
        return some(source, node => {
          if (
            !(
              ts.isArrowFunction(node) ||
              ts.isFunctionExpression(node) ||
              ts.isFunctionDeclaration(node)
            ) ||
            node.body === undefined ||
            node.parameters.length !== 2
          )
            return false
          const params = node.parameters.map(each =>
            ts.isIdentifier(each.name) ? each.name.text : '',
          )
          return some(
            node.body,
            call =>
              ts.isCallExpression(call) &&
              identity.has(call.expression.getText(source)) &&
              call.arguments.length === 2 &&
              call.arguments.every(arg => ts.isIdentifier(arg) && params.includes(arg.text)) &&
              call.arguments[0]!.getText(source) !== call.arguments[1]!.getText(source),
          )
        })
      },
    },
  ],
  "A value's read forms": [
    {
      what: "a path rebuilt from another without its read forms (in a rewriter's `Path` arm, or a copy of a path given new segments)",
      finds: source =>
        mentions(source, /\bPath\(\{/) &&
        some(source, node => {
          const literal = pathLiteral(node)
          if (literal === undefined) return false
          const forms = formsOfLiteral(source, literal)
          return forms === 'copied'
            ? propertyNamed(literal, 'segments') !== undefined
            : forms === 'none' && inPathArm(node)
        }),
    },
    {
      what: 'a path built with a Schema and no read forms',
      finds: source =>
        mentions(source, /\bPath\(\{/) &&
        some(source, node => {
          const literal = pathLiteral(node)
          if (literal === undefined || formsOfLiteral(source, literal) !== 'none') return false
          const ast = propertyNamed(literal, 'ast')
          return (
            ast !== undefined &&
            !(ts.isPropertyAssignment(ast) && ast.initializer.getText(source) === 'Option.none()')
          )
        }),
    },
    {
      what: 'a rule for which known value a partly known term leaves as the read it came from (`asksHeld` beside a fold of related rows)',
      finds: source =>
        mentions(source, /asksHeld/) &&
        some(
          source,
          node =>
            isFunction(node) &&
            callsWithin(node, 'asksHeld') &&
            callsWithin(node, "Node.RowsOver.$is('Related')"),
        ),
    },
    {
      what: 'an operator module that reads storage by its runtime shape (a `readHeld` or `readable` call in a module that defines a `Node.Op`)',
      finds: source =>
        mentions(source, /\bNode\.Op</) &&
        mentions(source, /\b(readHeld|readable)\(/) &&
        some(source, node => calls(node, 'readHeld') || calls(node, 'readable')),
    },
  ],
  'Refusal and its order': [
    {
      what: 'three or more of the reasons a step refuses for, named together',
      finds: source =>
        mentions(source, /Unwritable|Unreadable|Unavailable|GuardRefused|Evaluation/) &&
        some(source, node => namesThree(node, stepReasons)),
    },
    {
      what: 'three or more of the reasons evaluation refuses for, named together',
      finds: source =>
        mentions(source, /'(unsafe-integer|non-finite|ill-typed|unmatched)'/) &&
        some(source, node => namesThree(node, evaluationReasons) && !narrowsAType(node)),
    },
    {
      what: 'a refusal class of its own (a class named `Refusal` or `Refused`)',
      finds: source =>
        mentions(source, /class Refus/) &&
        some(
          source,
          node =>
            ts.isClassDeclaration(node) &&
            (node.name?.text === 'Refusal' || node.name?.text === 'Refused'),
        ),
    },
    {
      what: 'which refused operand a call passes on, written out (`args.find(isRefusal)`)',
      finds: source =>
        mentions(source, /isRefusal/) &&
        some(
          source,
          node =>
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === 'find' &&
            node.arguments.length === 1 &&
            /\bisRefusal$/.test(node.arguments[0]!.getText(source)),
        ),
    },
    {
      what: "whether a refusal counts against the transition, by its tag (`_tag === 'Invalid'`, `$is('Invalid')`)",
      finds: source =>
        mentions(source, /'Invalid'/) && some(source, node => testsTag(node, 'Invalid')),
    },
  ],
  'Numeric and text portability': [
    {
      what: 'a test of text for a NUL character',
      finds: source =>
        mentions(source, /\\u0000|\\x00|\\0|\0/) &&
        some(source, node => textTest(node, text => text === NUL)),
    },
    {
      what: 'a test for a lone surrogate (a surrogate range in a pattern or a comparison, or `isWellFormed`)',
      finds: source =>
        mentions(source, /\\uD[89A-F]|isWellFormed/i) &&
        some(
          source,
          node =>
            (ts.isRegularExpressionLiteral(node) && /\\uD[89A-F]00/i.test(node.text)) ||
            textTest(node, text => surrogateEnds.has(text)) ||
            (ts.isCallExpression(node) &&
              ts.isPropertyAccessExpression(node.expression) &&
              node.expression.name.text === 'isWellFormed'),
        ),
    },
  ],
  'Key identity': [
    {
      what: 'a canonical key text written by hand (a recursive function named for a key that writes JSON)',
      finds: source =>
        mentions(source, /JSON\.stringify|asJson/) &&
        some(source, node => {
          const [name, fn] = ts.isVariableDeclaration(node)
            ? [node.name, node.initializer]
            : ts.isFunctionDeclaration(node)
              ? [node.name, node]
              : [undefined, undefined]
          return (
            name !== undefined &&
            ts.isIdentifier(name) &&
            /key/i.test(name.text) &&
            fn !== undefined &&
            isFunction(fn) &&
            callsWithin(fn, name.text) &&
            (callsWithin(fn, 'asJson') || callsWithin(fn, 'JSON.stringify'))
          )
        }),
    },
    {
      what: "a refusal of two rows holding one key, made here ('duplicate-key' as a refusal's reason)",
      finds: source =>
        mentions(source, /'duplicate-key'/) &&
        some(
          source,
          node =>
            ts.isStringLiteral(node) &&
            node.text === 'duplicate-key' &&
            ((ts.isPropertyAssignment(node.parent) &&
              ts.isIdentifier(node.parent.name) &&
              node.parent.name.text === 'reason') ||
              (ts.isNewExpression(node.parent) && node.parent.arguments?.[0] === node)),
        ),
    },
  ],
  'Redaction and printing': [
    {
      what: "a redaction marker written by hand ('metakit/Redacted', '<redacted>' or '[Redacted]' in code)",
      finds: source =>
        mentions(source, /metakit\/Redacted|redacted[>\]]/i) &&
        some(source, node => ts.isStringLiteralLike(node) && isMarkerText(node.text)),
    },
    {
      what: 'a runtime secret replaced on the spot (`if (isEffectRedacted(v)) return …`)',
      finds: source => mentions(source, /isEffectRedacted/) && some(source, replacesSecret),
    },
    {
      what: 'the marker recognised by its `_id` (`value._id === REDACTED_ID`)',
      finds: source =>
        mentions(source, /\._id\b/) &&
        some(
          source,
          node =>
            ts.isBinaryExpression(node) &&
            node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
            [node.left, node.right].some(
              side => ts.isPropertyAccessExpression(side) && side.name.text === '_id',
            ) &&
            [node.left, node.right].some(
              side =>
                (ts.isIdentifier(side) && /REDACTED_ID$/.test(side.text)) ||
                (ts.isStringLiteral(side) && side.text === 'metakit/Redacted'),
            ),
        ),
    },
  ],
  'What a Schema declares at a place': [
    {
      what: 'a single walk looking up both a field and an element by position',
      finds: source =>
        mentions(source, /propertySignatures|declaredAt/) &&
        mentions(source, /\.elements|\.rest/) &&
        some(
          source,
          fn =>
            isFunction(fn) &&
            some(
              fn,
              node =>
                (ts.isPropertyAccessExpression(node) && node.name.text === 'propertySignatures') ||
                (ts.isCallExpression(node) &&
                  ts.isIdentifier(node.expression) &&
                  node.expression.text === 'declaredAt'),
            ) &&
            some(
              fn,
              node =>
                ts.isElementAccessExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                /^(elements|rest)$/.test(node.expression.name.text),
            ),
        ),
    },
    {
      what: 'a loop that searches named fields itself',
      finds: source =>
        mentions(source, /propertySignatures/) &&
        some(
          source,
          loop =>
            (ts.isForOfStatement(loop) || ts.isForStatement(loop)) &&
            some(
              loop.statement,
              node =>
                ts.isPropertyAccessExpression(node) &&
                node.name.text === 'find' &&
                ts.isPropertyAccessExpression(node.expression) &&
                node.expression.name.text === 'propertySignatures',
            ),
        ),
    },
    {
      what: 'a place declaration assembled from a type, a form and reachability',
      finds: source =>
        mentions(source, /mayMiss/) &&
        some(
          source,
          node =>
            ts.isObjectLiteralExpression(node) &&
            ['raw', 'form', 'mayMiss'].every(key => propertyNamed(node, key) !== undefined),
        ),
    },
  ],
  'Which index signature a key falls under': [
    {
      what: 'one signature taken whatever the key (`ast.indexSignatures[0]`, `.at(…)`, `.find(…)`, `const [first] = …`)',
      finds: source =>
        mentions(source, /indexSignatures/) &&
        some(source, node => {
          if (!ts.isPropertyAccessExpression(node) || node.name.text !== 'indexSignatures') {
            return false
          }
          const { parent } = node
          return (
            (ts.isElementAccessExpression(parent) &&
              ts.isNumericLiteral(parent.argumentExpression)) ||
            (ts.isPropertyAccessExpression(parent) && /^(at|find)$/.test(parent.name.text)) ||
            (ts.isVariableDeclaration(parent) && ts.isArrayBindingPattern(parent.name))
          )
        }),
    },
    {
      what: "Effect's own choice of a signature's keys, asked again",
      finds: source =>
        mentions(source, /getIndexSignatureKeys/) &&
        some(source, node => ts.isIdentifier(node) && node.text === 'getIndexSignatureKeys'),
    },
    {
      what: 'a function that looks a key up among the declared fields and reads the signatures itself',
      finds: source =>
        mentions(source, /indexSignatures/) &&
        some(source, node => isFunction(node) && stepsToKey(node)),
    },
  ],
  'Whether two Schemas admit the same values': [
    {
      what: 'a function that asks one `SchemaAST` question of two of its parameters',
      finds: source =>
        mentions(source, /SchemaAST\.is/) &&
        some(source, node => isFunction(node) && walksTwoSchemas(node)),
    },
  ],
  'What a transition owes beyond its Schemas': [
    {
      what: "a recorded part of a transition's admission read off it (`transition.keeps.recorded.state`)",
      finds: source =>
        mentions(source, /\.recorded\./) &&
        some(
          source,
          node =>
            ts.isPropertyAccessExpression(node) &&
            /^(input|supplied|state)$/.test(node.name.text) &&
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === 'recorded' &&
            ts.isPropertyAccessExpression(node.expression.expression) &&
            node.expression.expression.name.text === 'keeps',
        ),
    },
  ],
}

// --- The page: the table, and a section per row. ---

const columns = [
  'Reference step and evaluation',
  'Compiled step (`Compile.transition`, `Compile.machine`)',
  'Loaded bundle (`/loadables`)',
  'Residualize',
  'Judge',
  'Abstract checker',
  'Z3 prover',
  'SQLite',
  'Postgres',
  'Drizzle',
  'Artifact decoder',
  'History codec',
  'Printers',
  'Specification step (`test/spec/`)',
] as const
const specColumn = columns[13]

type Clause =
  | {
      readonly kind: 'consumes'
      readonly name: string
      readonly from: string
      readonly reader: string
    }
  | { readonly kind: 'refuses'; readonly name: string; readonly reader: string }
  | {
      readonly kind: 'own copy'
      readonly modules: ReadonlyArray<string>
      readonly issue: number | undefined
      readonly exempt: boolean
    }
  /** The specification step's: a second answer kept to check the first (row 294 C). */
  | { readonly kind: 'copy by design' }
  | { readonly kind: 'does not meet' }
  | { readonly kind: 'unread'; readonly text: string }

const inFlight = '(rows 288/289/291 in flight)'
const reviewed = '(checked by review)'
const modulesIn = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(/`([\w/.]+\.ts)`/g)].map(match => match[1]!)

const clauseOf = (text: string): Clause => {
  const consumes = /^\*consumes\* `(\w+)` \(`([\w/.]+\.ts)`\) in `([\w/.]+\.ts)`/.exec(text)
  if (consumes)
    return { kind: 'consumes', name: consumes[1]!, from: consumes[2]!, reader: consumes[3]! }
  const refuses = /^\*refuses\* `(\w+)` in `([\w/.]+\.ts)`/.exec(text)
  if (refuses) return { kind: 'refuses', name: refuses[1]!, reader: refuses[2]! }
  if (text === '*own copy* in `test/spec/`, by design') return { kind: 'copy by design' }
  const copy = /^\*own copy\* in (.+?)(?:, #(\d+))?(?: \(.*\))?$/.exec(text)
  if (copy) {
    return {
      kind: 'own copy',
      modules: modulesIn(copy[1]!),
      issue: copy[2] === undefined ? undefined : Number(copy[2]),
      exempt: text.includes(inFlight) || text.includes(reviewed),
    }
  }
  if (/^\*does not meet\*: \S/.test(text)) return { kind: 'does not meet' }
  return { kind: 'unread', text }
}

const cellsOf = (line: string): ReadonlyArray<string> =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())

interface Row {
  readonly concept: string
  readonly cells: ReadonlyArray<{
    readonly column: string
    readonly clauses: ReadonlyArray<Clause>
  }>
}

const parseTable = (
  page: string,
): { readonly header: ReadonlyArray<string>; readonly rows: ReadonlyArray<Row> } => {
  const lines = page.split('\n')
  const start = lines.findIndex(line => line.startsWith('| Concept |'))
  const header = cellsOf(lines[start]!).slice(1)
  const rows: Array<Row> = []
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith('|')) break
    const [concept, ...cells] = cellsOf(line)
    rows.push({
      concept: concept!,
      cells: cells.map((cell, at) => ({
        column: header[at] ?? '(no column)',
        clauses: cell === '' ? [] : cell.split('<br>').map(each => clauseOf(each.trim())),
      })),
    })
  }
  return { header, rows }
}

interface Section {
  readonly kernel: ReadonlyArray<string>
  readonly others: ReadonlyArray<string>
}

const sectionOf = (page: string, concept: string): Section | undefined => {
  const lines = page.split('\n')
  const start = lines.indexOf(`### ${concept}`)
  if (start < 0) return undefined
  const end = lines.findIndex((line, at) => at > start && line.startsWith('#'))
  const body = lines.slice(start + 1, end < 0 ? undefined : end)
  const kernelLine = body.find(line => line.startsWith('**Kernel:**')) ?? ''
  const othersAt = body.findIndex(line => line.startsWith('**Other answers:**'))
  const others: Array<string> = []
  for (const line of body.slice(othersAt + 1)) {
    if (line.startsWith('**')) break
    const entry = /^- `([\w/.]+\.ts)`: \S/.exec(line)
    if (entry) others.push(entry[1]!)
  }
  return { kernel: modulesIn(kernelLine), others }
}

const foundBy = new Map<string, ReadonlyArray<string>>()

/** The modules a row's detectors find an answer in, walked once per row. */
const found = (concept: string): ReadonlyArray<string> => {
  const known = foundBy.get(concept)
  if (known !== undefined) return known
  const hits = [...sources]
    .filter(([, source]) => (detectors[concept] ?? []).some(detector => detector.finds(source)))
    .map(([file]) => file)
    .sort()
  foundBy.set(concept, hits)
  return hits
}

const { header, rows } = parseTable(doc)

describe('the seam map', () => {
  // Every row's detectors walk every module once, here, so no single test pays for the walk.
  beforeAll(() => {
    for (const concept of Object.keys(detectors)) found(concept)
  }, 120_000)

  it('has the columns of row 292 and a filled cell of known kinds in each', () => {
    expect(header).toEqual(columns)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(
        row.cells.map(cell => cell.column),
        row.concept,
      ).toEqual(columns)
      const empty = row.cells.filter(cell => cell.clauses.length === 0).map(cell => cell.column)
      expect(empty, `${row.concept}: empty cells`).toEqual([])
      const unread = row.cells.flatMap(cell =>
        cell.clauses.flatMap(each =>
          each.kind === 'unread' ? [`${cell.column}: ${each.text}`] : [],
        ),
      )
      expect(unread, `${row.concept}: clauses of no known kind`).toEqual([])
    }
  })

  it('has a section with a kernel, and detectors, for every row', () => {
    for (const row of rows) {
      expect(sectionOf(doc, row.concept)?.kernel.length ?? 0, row.concept).toBeGreaterThan(0)
      expect(detectors[row.concept]?.length ?? 0, row.concept).toBeGreaterThan(0)
    }
  })

  it('reads every consumes cell from the import graph: the reader imports the named export', () => {
    const missing = rows.flatMap(row =>
      row.cells.flatMap(cell =>
        cell.clauses.flatMap(each =>
          each.kind === 'consumes' && !consumed(each.reader).has(`${each.from}#${each.name}`)
            ? [
                `${row.concept} / ${cell.column}: ${each.reader} does not import ${each.name} from ${each.from}`,
              ]
            : [],
        ),
      ),
    )
    expect(missing).toEqual([])
  })

  it('finds the refusal each refuses cell names in its reader', () => {
    const missing = rows.flatMap(row =>
      row.cells.flatMap(cell =>
        cell.clauses.flatMap(each =>
          each.kind === 'refuses' && !names(each.reader, each.name)
            ? [`${row.concept} / ${cell.column}: ${each.reader} never names ${each.name}`]
            : [],
        ),
      ),
    )
    expect(missing).toEqual([])
  })

  it('gives every own copy an issue, and finds each copy not in flight where the cell says it is', () => {
    const problems = rows.flatMap(row => {
      const hits = new Set(found(row.concept))
      return row.cells.flatMap(cell =>
        cell.clauses.flatMap(each => {
          if (each.kind !== 'own copy') return []
          const at = `${row.concept} / ${cell.column}`
          const out: Array<string> = []
          if (each.issue === undefined) out.push(`${at}: names no issue`)
          if (each.modules.length === 0) out.push(`${at}: names no module`)
          if (!each.exempt)
            for (const module of each.modules)
              if (!hits.has(module)) out.push(`${at}: ${module} holds no copy the detectors find`)
          return out
        }),
      )
    })
    expect(problems).toEqual([])
  })

  it('keeps a copy by design only in the specification step, which imports no kernel module', () => {
    const elsewhere = rows.flatMap(row =>
      row.cells.flatMap(cell => {
        const isCopy = cell.clauses.some(each => each.kind === 'copy by design')
        const isAllowed =
          cell.column === specColumn
            ? isCopy || cell.clauses.every(each => each.kind === 'does not meet')
            : !isCopy
        return isAllowed ? [] : [`${row.concept} / ${cell.column}`]
      }),
    )
    expect(elsewhere).toEqual([])
    expect([...specTexts.keys()].sort()).toEqual([
      'classes.ts',
      'evaluate.ts',
      'held.ts',
      'setOrder.ts',
      'step.ts',
      'values.ts',
    ])
    const imported = [...specTexts].flatMap(([file, text]) =>
      kernelImports(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)).map(
        specifier => `${file} imports ${specifier}`,
      ),
    )
    expect(imported).toEqual([])
  })

  it.each<readonly [text: string, refused: ReadonlyArray<string>]>([
    ["import { Option } from 'effect'", []],
    ["import { readAt } from './held.js'", []],
    ["import type { Node } from '@doeixd/metakit'", []],
    ["import { Node } from '@doeixd/metakit'", ['@doeixd/metakit']],
    ["import { type Node, Expr } from '@doeixd/metakit'", ['@doeixd/metakit']],
    ["import { same } from '../../src/nodeText.js'", ['../../src/nodeText.js']],
    ["import type { Why } from '../../src/transitionStep.js'", ['../../src/transitionStep.js']],
    ["export { same } from '../../src/nodeText.js'", ['../../src/nodeText.js']],
    ["import { compare } from '../support/smallAgreement.js'", ['../support/smallAgreement.js']],
    ["const kernel = await import('../../src/absence.js')", ["'../../src/absence.js'"]],
  ])('can fail: of the specification, %s gives %j', (text, refused) => {
    expect(
      kernelImports(ts.createSourceFile('spec.ts', text, ts.ScriptTarget.Latest, true)),
    ).toEqual(refused)
  })

  it.each(Object.keys(detectors))(
    'finds no answer to "%s" in src that its row does not list',
    concept => {
      const row = rows.find(each => each.concept === concept)
      const section = sectionOf(doc, concept)
      expect(row, concept).toBeDefined()
      expect(section, concept).toBeDefined()
      const listed = new Set([
        ...section!.kernel,
        ...section!.others,
        ...row!.cells.flatMap(cell =>
          cell.clauses.flatMap(each => (each.kind === 'own copy' ? each.modules : [])),
        ),
      ])
      const hits = found(concept)
      expect(
        hits.filter(file => !listed.has(file)),
        'answers the row does not list',
      ).toEqual([])
      expect(
        section!.others.filter(file => !hits.includes(file)),
        'other answers the detectors no longer find',
      ).toEqual([])
    },
  )

  it('can fail: each detector finds the shape it is for, and not its consumer', () => {
    const parse = (text: string) =>
      ts.createSourceFile('plain.ts', text, ts.ScriptTarget.Latest, true)
    const [policy, marker, forms] = detectors['Absence and the hold of a written null']!
    expect(policy!.finds(parse("let w: P = 'refused'; if (x) w = 'whereAbsent'"))).toBe(true)
    expect(policy!.finds(parse("const fits = info.nullWrite === 'whereAbsent'"))).toBe(false)
    expect(marker!.finds(parse("const GONE = Symbol.for('metakit/Absent')"))).toBe(true)
    expect(marker!.finds(parse("if (v === Symbol.for('metakit/Absent')) return 'absent'"))).toBe(
      true,
    )
    expect(marker!.finds(parse("const KEY = Symbol('metakit/Key')"))).toBe(false)
    expect(forms!.finds(parse("const as = a ? 'none' : b ? 'null' : 'omitted'"))).toBe(true)
    expect(forms!.finds(parse("const as = a ? 'none' : 'null'"))).toBe(false)
    const [stages] = detectors["A step's stages and their order"]!
    expect(stages!.finds(parse("const s = ['Input', 'Supplied', 'State'] as const"))).toBe(true)
    expect(
      stages!.finds(parse("type C = Extract<StepStage, 'Input' | 'Supplied' | 'State'>")),
    ).toBe(false)
    const [domain] = detectors['The domain of an answer (`covers`)']!
    const inProver = (text: string) =>
      ts.createSourceFile('prove/x.ts', text, ts.ScriptTarget.Latest, true)
    expect(domain!.finds(inProver('const ok = Schema.is(stateSchema)(value)'))).toBe(true)
    expect(domain!.finds(inProver('const ok = Schema.is(Schema.make(ast))(value)'))).toBe(false)
    expect(domain!.finds(parse('const ok = Schema.is(stateSchema)(value)'))).toBe(false)
    const inPairs = ts.createSourceFile(
      'pairs.ts',
      'const ok = Schema.is(codec)',
      ts.ScriptTarget.Latest,
      true,
    )
    expect(domain!.finds(inPairs)).toBe(true)
    for (const reader of ['temporalShrink.ts', 'toolingVerifyWitness.ts']) {
      const planted = 'const ok = Schema.is(machine.stateSchema)(state)'
      const inReader = ts.createSourceFile(reader, planted, ts.ScriptTarget.Latest, true)
      expect(domain!.finds(inReader)).toBe(true)
    }
    const [effectEquality, handRolled] = detectors['Equality of two values']!
    expect(effectEquality!.finds(parse('const same = (a, b) => Equal.equals(a, b)'))).toBe(true)
    expect(effectEquality!.finds(parse('const ok = Option.isSome(x)'))).toBe(false)
    expect(
      handRolled!.finds(parse('const sameRow = (a, b) => Object.is(a, b) || deep(a, b)')),
    ).toBe(true)
    expect(
      handRolled!.finds(
        parse("import { same as is } from './platform.js'\nconst eq = (l, r) => is(l, r)"),
      ),
    ).toBe(true)
    expect(handRolled!.finds(parse('const negZero = (a, b) => Object.is(a, -0)'))).toBe(false)
    expect(
      handRolled!.finds(
        parse("import { same } from './nodeText.js'\nconst eq = (l, r) => same(l, r)"),
      ),
    ).toBe(false)
  })

  // Each later row's detectors, by their index in the row: the shape each is for, and a near miss.
  const forms = "A value's read forms"
  const refusal = 'Refusal and its order'
  const portable = 'Numeric and text portability'
  const keys = 'Key identity'
  const redaction = 'Redaction and printing'
  const signature = 'Which index signature a key falls under'
  const place = 'What a Schema declares at a place'
  it.each<readonly [concept: string, detector: number, finds: boolean, text: string]>([
    [
      place,
      0,
      true,
      'const get = (s,k) => s.propertySignatures.find(p => p.name === k)?.type ?? s.elements[Number(k)] ?? s.rest[0]',
    ],
    [place, 0, true, 'function at(s,k){ return declaredAt(s,k)[0] ?? s.elements[+k] }'],
    [place, 0, false, 'const field = s => s.propertySignatures[0]; const item = s => s.rest[0]'],
    [
      place,
      1,
      true,
      'for(const k of segments) s = s.propertySignatures.find(p => p.name === k).type',
    ],
    [place, 1, false, 'for(const k of segments) s = resolvePlace(s,[k]).raw'],
    [place, 2, true, 'const guessed = { raw, form: formOf(raw), mayMiss: false }'],
    [place, 2, false, 'const {raw, form, mayMiss} = resolvePlace(s, segments)'],
    [
      'What a transition owes beyond its Schemas',
      0,
      true,
      'const owes = Option.isSome(transition.keeps.recorded.state)',
    ],
    [
      'What a transition owes beyond its Schemas',
      0,
      false,
      "const owes = owedBeyond(transition, ['state'])",
    ],
    [signature, 0, true, 'const type = ast.indexSignatures[0]!.type'],
    [signature, 0, true, 'const [index] = ast.indexSignatures'],
    [signature, 0, true, 'const type = ast.indexSignatures.find(takes)?.type'],
    [signature, 0, false, 'const types = ast.indexSignatures.map(({ type }) => type)'],
    [signature, 1, true, 'const keys = SchemaAST.getIndexSignatureKeys(record, parameter)'],
    [signature, 1, false, 'const keys = indexKeys(record, parameter)'],
    [
      signature,
      2,
      true,
      'const at = (ast, key) => ast.propertySignatures.find(p => p.name === key) ?? ast.indexSignatures.map(f)',
    ],
    [
      signature,
      2,
      false,
      'const at = (ast, key) => ast.propertySignatures.find(p => p.name === key) ?? signaturesOf(ast, key)',
    ],
    [signature, 2, false, 'const all = ast => ast.indexSignatures.map(s => s.type)'],
    [forms, 0, true, 'const f = { Path: p => Node.Path({ segments: p.segments, ast: p.ast }) }'],
    [forms, 0, true, 'const f = { Path: p => Node.Path({ ...p, segments: [] }) }'],
    [
      forms,
      0,
      false,
      'const f = { Path: p => Node.Path({ ...Node.placedRead(prefix, p), segments: [] }) }',
    ],
    [
      forms,
      0,
      true,
      'const f = { Path: p => Node.Path({ ...other.placedRead(prefix, p), segments: [] }) }',
    ],
    [forms, 0, false, 'const f = { Path: p => Node.Path({ segments: [], forms: p.forms }) }'],
    [forms, 0, false, 'const parts = { forms }\nconst f = { Path: p => Node.Path({ ...parts }) }'],
    [forms, 1, true, 'const p = Node.Path({ segments: [], ast: Option.some(ast) })'],
    [forms, 1, false, 'const p = Node.Path({ segments: [], ast: Option.none() })'],
    [
      forms,
      2,
      true,
      "const waits = at => asksHeld(at.op, 0) || Node.RowsOver.$is('Related')(at.over)",
    ],
    [forms, 2, false, 'const waits = at => asksHeld(at.op, 0)'],
    [forms, 3, true, "export const op: Node.Op<'x.y'> = { evaluate: ([v]) => readHeld(v) }"],
    [forms, 3, true, "export const op: Node.Op<'x.y'> = { evaluate: ([v]) => readable(v) }"],
    [forms, 3, false, 'export const read = (v: unknown) => readHeld(v)'],
    [forms, 3, false, "export const op: Node.Op<'x.y'> = { evaluate: ([v]) => v }"],
    [refusal, 0, true, "type W = {_tag: 'Invalid'} | {_tag: 'Evaluation'} | {_tag: 'Unavailable'}"],
    [refusal, 0, true, 'type W = { Invalid: {}; Evaluation: {}; GuardRefused: {} }'],
    [refusal, 0, true, "const W = [T('Invalid', {}), T('Evaluation', {}), T('Unavailable', {})]"],
    [refusal, 0, false, "type W = { _tag: 'Invalid' } | { _tag: 'Evaluation' }"],
    [refusal, 1, true, "const R = S.Literals(['unsafe-integer', 'non-finite', 'failed'])"],
    [refusal, 1, false, "type R = Extract<Reason, 'unsafe-integer' | 'non-finite' | 'failed'>"],
    [refusal, 2, true, 'class Refusal { constructor(readonly reason: string) {} }'],
    [refusal, 2, false, 'class Refuser {}'],
    [refusal, 3, true, 'const first = args.find(Node.isRefusal)'],
    [refusal, 3, false, 'const first = args.find(isNull)'],
    [refusal, 4, true, "const blame = why._tag === 'Invalid'"],
    [refusal, 4, true, "const blame = Why.$is('Invalid')(why)"],
    [refusal, 4, false, "const blame = why._tag === 'Guard'"],
    [portable, 0, true, "const bad = text.includes('\\u0000')"],
    [portable, 0, true, "const bad = text[at] === '\\u0000'"],
    [portable, 0, false, "const key = parts.join('\\u0000')"],
    [portable, 1, true, 'const LONE = /[\\uD800-\\uDBFF](?![\\uDC00-\\uDFFF])/'],
    [portable, 1, true, "const high = unit >= '\\uD800' && unit <= '\\uDBFF'"],
    [portable, 1, true, 'const ok = Str.isWellFormed(text)'],
    [portable, 1, false, 'const ok = Node.wellFormed(text)'],
    [keys, 0, true, 'const textKey = v => v.map ? v.map(e => textKey(e)) : JSON.stringify(v)'],
    [keys, 0, false, 'const show = v => v.map ? v.map(e => show(e)) : JSON.stringify(v)'],
    [keys, 0, false, 'const keyName = v => JSON.stringify(v)'],
    [keys, 1, true, "throw new Refusal({ reason: 'duplicate-key', at, detail })"],
    [keys, 1, true, "throw new Refusal('duplicate-key', at, detail)"],
    [keys, 1, false, "const seen = refusal.reason === 'duplicate-key'"],
    [redaction, 0, true, "const message = '[Redacted]'"],
    [redaction, 0, true, "const M = { _id: 'metakit/Redacted' }"],
    [redaction, 0, false, "const message = 'redacted fields are kept'"],
    [redaction, 1, true, 'function f(v) { if (isEffectRedacted(v)) return REDACTED_MARKER }'],
    [redaction, 1, true, "function f(v) { if (isEffectRedacted(v)) { return '<redacted>' } }"],
    [redaction, 1, false, 'function f(v) { if (isEffectRedacted(v)) return true }'],
    [redaction, 2, true, 'const is = v => v._id === WIRE_REDACTED_ID'],
    [redaction, 2, false, "const is = v => v._id === 'Option'"],
  ])('can fail: %s, detector %i, finds %s in %s', (concept, detector, finds, text) => {
    const source = ts.createSourceFile('plain.ts', text, ts.ScriptTarget.Latest, true)
    expect(detectors[concept]![detector]!.finds(source)).toBe(finds)
  })
})
