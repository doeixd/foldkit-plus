/**
 * Each function of a sibling package whose declaration names a caller's table of
 * implementations or rewrite policy of MetaKit's, read from the source: by
 * MetaKit's type, or by a type of the siblings that holds one.
 *
 * Read by name, not by the checker, whose program over every package takes
 * minutes. A type reached without its name (`Parameters<typeof make>[0]`, a
 * member of an inferred type) is not found.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript-6'

/** MetaKit's types that are or hold one. */
const metakitTypes = [
  'ForeignImplementations',
  'ForeignRewritePolicy',
  'OperationImplementations',
  'ReaderOptions',
]

const packages = join(import.meta.dirname, '../../..')

interface Declaration {
  readonly place: string
  readonly name: string
  readonly isType: boolean
  readonly names: ReadonlySet<string>
}

const namesIn = (node: ts.Node, into = new Set<string>()): Set<string> => {
  if (ts.isIdentifier(node)) into.add(node.text)
  ts.forEachChild(node, child => void namesIn(child, into))
  return into
}

const declarations = function* (): Generator<Declaration> {
  for (const directory of readdirSync(packages)) {
    const src = join(packages, directory, 'src')
    if (directory === 'metakit' || directory === 'plus' || !existsSync(src)) continue
    for (const path of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(path)) continue
      const file = join(src, path)
      const text = readFileSync(file, 'utf8')
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, false)
      for (const statement of source.statements) {
        const isType = ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
        const named: ReadonlyArray<readonly [ts.Node | undefined, ts.Node]> =
          isType || ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)
            ? [[statement.name, statement]]
            : ts.isVariableStatement(statement)
              ? statement.declarationList.declarations
                  // A map that holds tables is no function that takes one.
                  .filter(
                    each => each.initializer === undefined || !ts.isNewExpression(each.initializer),
                  )
                  .map(each => [each.name, each] as const)
              : []
        for (const [name, node] of named) {
          if (name === undefined || !ts.isIdentifier(name)) continue
          const at = relative(packages, file).replace(/\\/g, '/').replace('/src/', '/')
          yield { place: `${at}#${name.text}`, name: name.text, isType, names: namesIn(node) }
        }
      }
    }
  }
}

/**
 * The functions, each as `<package>/<file>#<name>`. A type of `made` holds one
 * that a function here asked about already, so what takes that type is not followed.
 */
export const optionPlaces = (made: ReadonlySet<string>): ReadonlyArray<string> => {
  const all = [...declarations()]
  const types = new Set(metakitTypes)
  const found = new Set<string>()
  const functions = new Array<string>()
  for (let before = -1; before !== found.size;) {
    before = found.size
    for (const { place, name, isType, names } of all) {
      if (found.has(place) || ![...names].some(each => types.has(each))) continue
      found.add(place)
      if (!isType) functions.push(place)
      else if (!made.has(name)) types.add(name)
    }
  }
  return functions.sort()
}
