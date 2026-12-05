/**
 * An exported object literal of functions, in every package's `src` (rule 29
 * of the MetaKit plan: a namespace is a module, never an object literal).
 * Every bundler tried keeps all the members of an object literal when one is
 * read, so `export const Guards = { attach, declare }` puts `declare` and all
 * it reaches in a page that calls `Guards.attach`. Write the members as named
 * exports of a module and re-export it (`export * as Guards from
 * './guards.js'`); call sites that write `Guards.attach(...)` stay as they are.
 *
 * Found: an `export const X = { ... }` (also through `as`, `satisfies`,
 * parentheses or `Object.freeze(...)`), an `export default { ... }`, and a
 * local `const X = { ... }` exported by name, whose members include a
 * function: a method, an arrow or function expression, a spread, or a name
 * bound in the file to a function (a function declaration, or a `const`
 * holding an arrow or function expression), or a lowercase name imported
 * from another module (functions are written lowercase here; a namespace or
 * constant is not). A literal of data alone is not found.
 *
 * An object that is a value, not a namespace (an implementation of an
 * interface passed around whole, a record of configuration), stays: list it
 * in `allowed` with why. A namespace not converted yet is in `debt`, to be
 * removed as each is converted. An entry of either that no longer matches a
 * finding fails the check too, so neither list outlives what it names.
 *
 * Blind spots: a function reached through a property access (`Core.make`) or
 * an uppercase import counts only through the other members; a literal built
 * by a call (`make({ ... })`) or a class with statics is not read.
 *
 *   node scripts/namespaces-check.mjs   list findings; exit 1 if there are any
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
// The compiler API, which TypeScript 7 no longer ships: 6 is installed beside it.
import ts from 'typescript-6'

/**
 * Objects that are values though they name no type, by `file:Name`, with why
 * each stays one. Empty: every value found so far names its type, which is
 * the fix to prefer (`const now: NowExpr<number> = ...`).
 */
export const allowed = {}

/**
 * Namespaces still written as object literals, by `file:Name`, listed when the
 * check was added (W12 item 41, part (h)): remove each as it becomes a module.
 * Some may prove to be values when read; those name their type instead.
 */
export const debt = [
  'packages/auth/src/server.ts:AuthServer',
  'packages/builder/src/index.ts:Builder',
  'packages/bundle-surface/src/index.ts:BundleSurface',
  'packages/bundle/src/link.ts:Link',
  'packages/cms-drizzle/src/index.ts:CmsServer',
  'packages/cms-drizzle/src/index.ts:Transaction',
  'packages/cms/src/index.ts:Cms',
  'packages/cms/src/kinds.ts:Kinds',
  'packages/composition/src/appearance/index.ts:Appearance',
  'packages/composition/src/block.ts:Block',
  'packages/composition/src/catalog.ts:Catalog',
  'packages/composition/src/condition.ts:when',
  'packages/composition/src/content.ts:Content',
  'packages/composition/src/foldkit/index.ts:Renderer',
  'packages/composition/src/foldkit/index.ts:Stateful',
  'packages/composition/src/index.ts:Composition',
  'packages/composition/src/operation.ts:Op',
  'packages/composition/src/region.ts:Region',
  'packages/composition/src/remote/index.ts:QueryBlock',
  'packages/composition/src/richtext/index.ts:RichTextBlock',
  'packages/composition/src/surface/index.ts:SurfaceBlock',
  'packages/crud/src/display.ts:Display',
  'packages/crud/src/index.ts:Crud',
  'packages/crud/src/sort.ts:Sort',
  'packages/data-grid/src/clipboard.ts:Clipboard',
  'packages/data-grid/src/columnState.ts:ColumnState',
  'packages/data-grid/src/columns.ts:Columns',
  'packages/data-grid/src/crud.ts:GridCrud',
  'packages/data-grid/src/fill.ts:Fill',
  'packages/data-grid/src/focus.ts:GridFocus',
  'packages/data-grid/src/grid.ts:DataGrid',
  'packages/data-grid/src/layout.ts:ColumnLayout',
  'packages/data-grid/src/projection.ts:CellAddress',
  'packages/data-grid/src/projection.ts:GridProjection',
  'packages/data-grid/src/rows.ts:RowModel',
  'packages/data-grid/src/selection.ts:GridSelection',
  'packages/data-grid/src/viewport.ts:GridViewport',
  'packages/data-grid/src/virtual.ts:VirtualGrid',
  'packages/durable/src/codec.ts:Codec',
  'packages/durable/src/node.ts:Journal',
  'packages/durable/src/service.ts:Journal',
  'packages/form-recipes/src/index.ts:FieldRecipes',
  'packages/metadata/src/evidence.ts:Evidence',
  'packages/metadata/src/index.ts:Metadata',
  'packages/metakit/src/toolingDefinitions.ts:Definition',
  'packages/mirror/src/index.ts:Mirror',
  'packages/mirror/src/index.ts:MirrorStore',
  'packages/mixins-builder/src/index.ts:BuilderView',
  'packages/mixins-crud/src/editor.ts:ConfirmView',
  'packages/mixins-crud/src/editor.ts:EditorView',
  'packages/mixins-crud/src/editor.ts:Toolbar',
  'packages/mixins-crud/src/index.ts:DetailView',
  'packages/mixins-crud/src/index.ts:Empty',
  'packages/mixins-crud/src/index.ts:Failure',
  'packages/mixins-crud/src/index.ts:ListView',
  'packages/mixins-crud/src/index.ts:Loading',
  'packages/mixins-crud/src/index.ts:RowListView',
  'packages/mixins-form/src/declared.ts:DeclaredView',
  'packages/mixins-form/src/index.ts:FormView',
  'packages/mixins-ui/src/comboboxView.ts:Multi',
  'packages/mixins-ui/src/listboxView.ts:Multi',
  'packages/mixins/src/app.ts:AppStyle',
  'packages/mixins/src/behavior.ts:Behavior',
  'packages/mixins/src/layers.ts:Layers',
  'packages/mixins/src/layout.ts:Layout',
  'packages/mixins/src/prose.ts:Prose',
  'packages/mixins/src/style.ts:Style',
  'packages/mixins/src/testing.ts:Frames',
  'packages/mixins/src/testing.ts:Inert',
  'packages/mixins/src/theme.ts:Knobs',
  'packages/mixins/src/theme.ts:Theme',
  'packages/mixins/src/theme.ts:Themes',
  'packages/mixins/src/theme/core.ts:Theme',
  'packages/mixins/src/utilities.ts:Utilities',
  'packages/plus/src/testing/playwright.ts:Behaviors',
  'packages/plus/src/testing/workers.ts:Cpu',
  'packages/plus/src/testing/workers.ts:Stack',
  'packages/primitives/src/interaction/bundle-behavior.ts:BundleBehavior',
  'packages/primitives/src/net/sharedHost.ts:SharedHost',
  'packages/primitives/src/state/history.ts:History',
  'packages/remote-domain/src/imported/index.ts:Imported',
  'packages/remote-domain/src/index.ts:DomainRemote',
  'packages/remote-domain/src/lower/index.ts:Lower',
  'packages/remote-domain/src/testing.ts:Fixture',
  'packages/remote-drizzle/src/operators.ts:DrizzleOperators',
  'packages/remote-server/src/index.ts:RemoteServer',
  'packages/remote/src/can.ts:Can',
  'packages/remote/src/edgeCache.ts:EdgeCache',
  'packages/remote/src/entity.ts:Entity',
  'packages/remote/src/law.ts:Law',
  'packages/remote/src/mutationDescriptor.ts:Mutation',
  'packages/remote/src/mutationDescriptor.ts:Refusal',
  'packages/remote/src/optimistic.ts:ConnectionChange',
  'packages/remote/src/persistence.ts:RemotePersistence',
  'packages/remote/src/policy.ts:RemotePolicy',
  'packages/remote/src/remoteData.ts:RemoteData',
  'packages/remote/src/requirement.ts:Requirement',
  'packages/remote/src/scenario.ts:Scenario',
  'packages/remote/src/selection.ts:Selection',
  'packages/remote/src/testing.ts:Respond',
  'packages/remote/src/testing.ts:Trace',
  'packages/remote/src/walk.ts:Walk',
  'packages/richtext/src/document.ts:Node',
  'packages/richtext/src/transaction.ts:Edit',
  'packages/site/src/index.ts:Site',
  'packages/ssr/src/binder.ts:Binder',
  'packages/ssr/src/binding.ts:Binding',
  'packages/ssr/src/client.ts:Resume',
  'packages/ssr/src/client.ts:SSR',
  'packages/ssr/src/index.ts:SSR',
  'packages/surface/src/closure.ts:Closure',
  'packages/surface/src/declared.ts:Declared',
  'packages/surface/src/diagnostics.ts:Diagnostics',
  'packages/surface/src/edgeCache.ts:CacheStore',
  'packages/surface/src/graph.ts:Graph',
  'packages/surface/src/index.ts:Action',
  'packages/surface/src/index.ts:MessageSet',
  'packages/surface/src/index.ts:ModelRef',
  'packages/surface/src/index.ts:Module',
  'packages/surface/src/index.ts:Projection',
  'packages/surface/src/index.ts:Surface',
  'packages/surface/src/writes.ts:Writes',
  'packages/surface/src/writesCheck.ts:WritesCheck',
  'packages/sync/src/entity.ts:EditableEntity',
  'packages/sync/src/index.ts:Sync',
  'packages/sync/src/metakit.ts:SyncDeclared',
  'packages/sync/src/remote.ts:RemoteEdits',
]

const unwrap = node => {
  for (;;) {
    if (
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isParenthesizedExpression(node) ||
      ts.isTypeAssertionExpression(node)
    )
      node = node.expression
    else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.getText() === 'Object.freeze' &&
      node.arguments.length === 1
    )
      node = node.arguments[0]
    else return node
  }
}

const isFunction = node => ts.isArrowFunction(node) || ts.isFunctionExpression(node)

/**
 * Whether a declaration says the object is of a type: `const op: Node.Op = {
 * ... }`, `{ ... } satisfies Transform`, `{ ... } as Policy`. Such an object
 * is a value implementing that type (an operator, a table, a model), passed
 * around whole; a namespace names no type. `as const` names none.
 */
const typed = declaration => {
  if (declaration.type !== undefined) return true
  for (let node = declaration.initializer; node !== undefined;) {
    if (ts.isSatisfiesExpression(node)) return true
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      if (!(ts.isTypeReferenceNode(node.type) && node.type.typeName.getText() === 'const'))
        return true
      node = node.expression
    } else if (ts.isParenthesizedExpression(node)) node = node.expression
    else if (ts.isCallExpression(node) && node.typeArguments !== undefined) return true
    else return false
  }
  return false
}

/**
 * The findings of one file: each exported object literal with a function
 * member, by its exported name and line.
 */
export const namespaceFindings = (text, fileName = 'file.ts') => {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true)
  const functions = new Set()
  const imported = new Set()
  const literals = new Map()
  const exported = []
  const isExported = statement =>
    ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) ===
    true
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined)
      functions.add(statement.name.text)
    if (ts.isImportDeclaration(statement) && statement.importClause !== undefined) {
      const { name, namedBindings } = statement.importClause
      if (name !== undefined) imported.add(name.text)
      if (namedBindings !== undefined && ts.isNamedImports(namedBindings))
        for (const element of namedBindings.elements)
          if (!element.isTypeOnly) imported.add(element.name.text)
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue
        const value = unwrap(declaration.initializer)
        if (isFunction(value)) functions.add(declaration.name.text)
        if (ts.isObjectLiteralExpression(value) && !typed(declaration)) {
          literals.set(declaration.name.text, value)
          if (isExported(statement)) exported.push([declaration.name.text, value])
        }
      }
    }
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const value = unwrap(statement.expression)
      if (ts.isObjectLiteralExpression(value)) exported.push(['default', value])
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        const local = (element.propertyName ?? element.name).text
        if (literals.has(local)) exported.push([element.name.text, literals.get(local)])
      }
    }
  }
  const named = name => functions.has(name) || (imported.has(name) && /^[a-z]/.test(name))
  const holdsFunction = literal =>
    literal.properties.some(
      property =>
        ts.isMethodDeclaration(property) ||
        ts.isSpreadAssignment(property) ||
        (ts.isShorthandPropertyAssignment(property) && named(property.name.text)) ||
        (ts.isPropertyAssignment(property) &&
          (isFunction(unwrap(property.initializer)) ||
            (ts.isIdentifier(unwrap(property.initializer)) &&
              named(unwrap(property.initializer).text)))),
    )
  return exported
    .filter(([, literal]) => holdsFunction(literal))
    .map(([name, literal]) => ({
      name,
      line: source.getLineAndCharacterOfPosition(literal.getStart(source)).line + 1,
    }))
}

const walk = path =>
  statSync(path).isDirectory()
    ? readdirSync(path).flatMap(entry => walk(join(path, entry)))
    : [path]

/**
 * The problems of `found` (`file:Name` to its line) against the lists: a
 * finding in neither, and an entry of either that matches no finding.
 */
export const problemsOf = (found, lists) => {
  const listed = new Set([...Object.keys(lists.allowed), ...lists.debt])
  const problems = []
  for (const [key, line] of found)
    if (!listed.has(key))
      problems.push(
        `${key.replace(/:([^:]+)$/, `:${line}  $1`)}  an exported object literal of functions`,
      )
  for (const key of listed)
    if (!found.has(key))
      problems.push(
        `${key}  listed in scripts/namespaces-check.mjs, but no longer found: remove the entry`,
      )
  return problems
}

/** Every finding under `root`'s `packages/*\/src`, and its problems against the two lists. */
export const check = root => {
  const sources = readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => join(root, 'packages', entry.name, 'src'))
    .filter(existsSync)
  const found = new Map()
  for (const file of sources.flatMap(walk)) {
    if (!/\.(?:ts|tsx)$/.test(file) || file.endsWith('.d.ts')) continue
    const path = relative(root, file).replaceAll('\\', '/')
    for (const { name, line } of namespaceFindings(readFileSync(file, 'utf8'), file))
      found.set(`${path}:${name}`, line)
  }
  return { found, problems: problemsOf(found, { allowed, debt }) }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { problems } = check(fileURLToPath(new URL('..', import.meta.url)))
  for (const problem of problems) console.log(problem)
  if (problems.length > 0) {
    console.error(
      `\n${problems.length} problems. Make the namespace a module of named exports re-exported with \`export * as\`, or list a value in \`allowed\` with why (see scripts/namespaces-check.mjs).`,
    )
    process.exit(1)
  }
}
