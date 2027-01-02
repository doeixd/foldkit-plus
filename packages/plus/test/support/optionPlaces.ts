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

/** The files of every sibling's `src`, and what each holds. */
const sources = (): ReadonlyArray<{ readonly file: string; readonly text: string }> =>
  readdirSync(packages).flatMap(directory => {
    const src = join(packages, directory, 'src')
    if (directory === 'metakit' || directory === 'plus' || !existsSync(src)) return []
    return readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter(path => /\.tsx?$/.test(path))
      .map(path => ({ file: join(src, path), text: readFileSync(join(src, path), 'utf8') }))
  })

const declarationsOf = (file: string, text: string): ReadonlyArray<Declaration> => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, false)
  const at = relative(packages, file).replace(/\\/g, '/').replace('/src/', '/')
  return source.statements.flatMap(statement => {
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
    return named.flatMap(([name, node]) =>
      name === undefined || !ts.isIdentifier(name)
        ? []
        : [{ place: `${at}#${name.text}`, name: name.text, isType, names: namesIn(node) }],
    )
  })
}

/**
 * The functions, each as `<package>/<file>#<name>`. A type of `made` holds one
 * that a function here asked about already, so what takes that type is not followed.
 */
export const optionPlaces = (made: ReadonlySet<string>): ReadonlyArray<string> => {
  // Parsed when it first says one of the names: parsing all of them takes seconds, and few do.
  const unread = new Set(sources())
  const all: Array<Declaration> = []
  const types = new Set(metakitTypes)
  // By declaration, not by place: a type and a value may share a name.
  const found = new Set<Declaration>()
  // One for the overloads of a function.
  const functions = new Set<string>()
  for (let before = -1; before !== found.size;) {
    before = found.size
    for (const source of unread) {
      if (![...types].some(type => source.text.includes(type))) continue
      unread.delete(source)
      all.push(...declarationsOf(source.file, source.text))
    }
    for (const each of all) {
      const { place, name, isType, names } = each
      if (found.has(each) || ![...types].some(type => names.has(type))) continue
      found.add(each)
      if (!isType) functions.add(place)
      else if (!made.has(name)) types.add(name)
    }
  }
  return [...functions].sort()
}
