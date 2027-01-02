/**
 * Whether a mutated file can still run. An edit that breaks its syntax, or
 * uses a name the file neither declares nor imports, throws as the module
 * loads or as the line is reached: the tests then fail whatever they check, so
 * the mutation says nothing of them. One file is parsed and its names bound,
 * no import followed, which is quick enough for every mutation there is.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import ts from 'typescript-6'

const code = /\.(?:[cm]?[jt]s|[jt]sx)$/

/**
 * The functions and classes a page holds, as TypeScript's library declares them.
 * Its variables are left out: `name`, `parent` and `event` are more often a
 * declaration an edit took away.
 */
const lib = dirname(createRequire(import.meta.url).resolve('typescript-6'))
const inPages = new Set(
  [
    ...readFileSync(join(lib, 'lib.dom.d.ts'), 'utf8').matchAll(
      /^declare (?:function (\w+)|var ([A-Z]\w*))/gm,
    ),
  ].map(([, called, constructed]) => called ?? constructed),
)
const isGlobal = name =>
  name in globalThis || inPages.has(name) || name === 'undefined' || name === 'arguments'

const unparsed = ({ parseDiagnostics: [broken] }) =>
  broken && `does not parse: ${ts.flattenDiagnosticMessageText(broken.messageText, ' ')}`

/** Whether `node` reads a value by its name alone: a member, a label, a type and what declares a name do not. */
const readsValue = node => {
  const { parent } = node
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node
  if (ts.isShorthandPropertyAssignment(parent)) return true
  if (ts.isExportSpecifier(parent)) {
    const { isTypeOnly, moduleSpecifier } = parent.parent.parent
    const isValue = !parent.isTypeOnly && !isTypeOnly && moduleSpecifier === undefined
    return isValue && (parent.propertyName ?? parent.name) === node
  }
  if (ts.isJsxOpeningLikeElement(parent) || ts.isJsxClosingElement(parent))
    return !/^[a-z]/.test(node.text)
  if (ts.isMetaProperty(parent) || ts.isLabeledStatement(parent)) return false
  if (ts.isBreakOrContinueStatement(parent) || ts.isImportSpecifier(parent)) return false
  if (ts.isJsxAttribute(parent) || ts.isImportClause(parent)) return false
  // A declaration says its own name, and reads what it starts from.
  if ('name' in parent && parent.name === node) return false
  return parent.propertyName !== node
}

/** Whether `node` stands where a value `name` is held: one imported or declared as a type alone is gone by then. */
const isHeld = node => {
  for (let scope = node; scope !== undefined; scope = scope.parent) {
    // A function or a class written as a value holds its own name.
    const ownName = (ts.isFunctionExpression(scope) || ts.isClassExpression(scope)) && scope.name
    const found =
      scope.locals?.get(node.text) ?? (ownName?.text === node.text ? scope.symbol : undefined)
    if (found === undefined) continue
    const isTypeAlone = found.declarations?.every(
      each =>
        ts.isTypeOnlyImportDeclaration(each) ||
        ts.isInterfaceDeclaration(each) ||
        ts.isTypeAliasDeclaration(each) ||
        ts.isTypeParameterDeclaration(each),
    )
    if (isTypeAlone !== true) return true
  }
  return false
}

/** What stops `text`, held by `file`, from running, each said once: of its names, those `asked` for. */
const faultsOf = (file, text, asked) => {
  const parsed = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext)
  const broken = unparsed(parsed)
  if (broken !== undefined) return new Set([broken])
  ts.bindSourceFile(parsed, { target: ts.ScriptTarget.ESNext })
  const faults = new Set()
  const visit = node => {
    // What an `implements` or an interface extends is a type; what a class extends is a value.
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return
    if (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword) return
    if (ts.isIdentifier(node) && asked.has(node.text) && readsValue(node) && !isHeld(node))
      faults.add(`names ${node.text}, which it neither declares nor imports`)
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  return faults
}

const wordsOf = text => new Set(text.match(/[\p{ID_Start}$_][\p{ID_Continue}$]*/gu))
const strings = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g
const syntax = new Set(
  'true false null void typeof instanceof in of if else return throw new as satisfies await async'.split(
    ' ',
  ),
)
// A declaration, or a line that may be one of an import's or a pattern's names.
const declares = /\b(?:const|let|var|function|class|enum|import|catch)\b|=>|^\s*\w+,?$/m

const opened = text =>
  ['()', '[]', '{}']
    .map(([open, close]) => text.split(open).length - text.split(close).length)
    .join()

/**
 * The names an edit may leave unheld: those it says or takes out, where it
 * brings a name to this place, touches a declaration or leaves a bracket open.
 * Most edits do none of these, and are not worth a parse.
 */
const movedBy = ({ find, replace }) => {
  const was = wordsOf(find.replace(strings, ''))
  const is = wordsOf(replace)
  const brings = [...is].some(word => !was.has(word) && !syntax.has(word) && !isGlobal(word))
  const moves =
    brings || declares.test(find) || declares.test(replace) || opened(find) !== opened(replace)
  return moves ? [...was, ...is] : []
}

/**
 * What stops `file`, whose text is `source`, from running once `edits` are made
 * in it, and did not before: so `document` is held where the file already
 * read it.
 */
export const brokenBy = (file, source, edits) => {
  const asked = new Set(edits.flatMap(movedBy).filter(word => !isGlobal(word)))
  if (!code.test(file) || asked.size === 0) return []
  const edited = edits.reduce(
    (text, { find, replace, all }) =>
      all ? text.split(find).join(replace) : text.replace(find, () => replace),
    source,
  )
  const faults = [...faultsOf(file, edited, asked)]
  if (faults.length === 0) return faults
  const before = faultsOf(file, source, asked)
  return faults.filter(fault => !before.has(fault))
}
