/**
 * Every read of an annotation in a source, by its shape: a property or an
 * index of an `annotations`, a key asked of one by a function that reads own
 * keys, a pattern that takes one apart, and the same of a variable, a
 * parameter or a function's argument that holds one. A use that is none of
 * these and does not only pass the record on is told as `unread`, so a new
 * shape is a failure and no silence. One it does not see: a record passed to a
 * method (`helpers.read(annotations)`) counts as passed on, since only a
 * function called by its own name is followed.
 */
import ts from 'typescript-6'

/** The annotations `schemaFreeze.ts` freezes whole (its `READ`): what an answer is given from. */
export const FROZEN = [
  'representation',
  '~sentinels',
  'metakit/domain',
  'metakit/expr',
  'metakit/keyed',
  'metakit/set',
] as const

/** Those of `FROZEN` only Effect's own parser reads. */
export const READ_BY_EFFECT: ReadonlyArray<string> = ['~sentinels']

/** The annotations that are read and may be of any kind, each with why a change of it after the making alters no answer. */
export const FREE: Readonly<Record<string, string>> = {
  identifier:
    'a name, compared by identity or used where it is text; the record that holds it is frozen',
  title: 'text of a refusal or a listing',
  description: 'text of a listing',
  expected: 'text of a refusal',
  message: 'text of a refusal',
  examples: 'values a listing shows and a test draws',
  toCodec:
    'a function, which the frozen record keeps; what it closes over is its own, as a filter’s is',
  toCodecJson: 'a function, as `toCodec`',
  '~constructor': 'a function, as `toCodec`',
}

/** The uses that ask of no one key, each with why a change of what it reads alters no answer already given. */
export const WHOLE: Readonly<Record<string, string>> = {
  'memberName.ts SchemaAST.resolveIdentifier': 'the name a refusal gives a member of a union',
  'memberName.ts SchemaAST.resolveTitle': 'as `resolveIdentifier`, where it has none',
  'checkSame.ts SchemaAST.resolve':
    'every annotation of one node is compared with the same of another, for a filter that may read any: two found the same by equal annotations that are two objects may part when the program changes one later and its filter reads it, and such a filter answers by state outside itself (item 80)',
}

/** Functions that read one own key: the record, then the key. */
const READERS = new Set([
  'ownValue',
  'priorAt',
  'ownField',
  'ownData',
  'hasOwn',
  'descriptorOf',
  'get',
  'has',
])
/** Functions that give every key of a record, which names none. */
const ALL_KEYS = new Set(['keys', 'entries', 'values', 'ownKeys', 'getOwnPropertyNames'])

export interface AnnotationReads {
  /** Each key read, with the files that read it. */
  readonly keys: ReadonlyMap<string, ReadonlySet<string>>
  /** Uses this cannot tell the key of. */
  readonly unread: ReadonlyArray<string>
}

const bare = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isSatisfiesExpression(node)
    ? bare(node.expression)
    : node

const calledName = (call: ts.CallExpression): string | undefined => {
  const callee = bare(call.expression)
  return ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : undefined
}

export const annotationReads = (sources: ReadonlyMap<string, string>): AnnotationReads => {
  const host: ts.CompilerHost = {
    ...ts.createCompilerHost({}),
    getSourceFile: (name, target) => {
      const text = sources.get(name)
      return text === undefined ? undefined : ts.createSourceFile(name, text, target, true)
    },
    fileExists: name => sources.has(name),
    readFile: name => sources.get(name),
  }
  const program = ts.createProgram(
    [...sources.keys()],
    { noLib: true, noResolve: true, types: [], target: ts.ScriptTarget.ESNext },
    host,
  )
  const checker = program.getTypeChecker()
  const files = [...sources.keys()].map(name => program.getSourceFile(name)!)

  const symbolOf = (node: ts.Node) => checker.getSymbolAtLocation(node)
  const constants = new Map<string, string>()
  const functions = new Map<string, Array<ts.SignatureDeclaration>>()
  /** The functions of ours a call may run: the file's own of that name, or else those another file has where it is imported. */
  const madeAs = (file: ts.SourceFile, call: ts.CallExpression) => {
    const callee = bare(call.expression)
    if (!ts.isIdentifier(callee)) return []
    const all = functions.get(callee.text) ?? []
    const own = all.filter(made => made.getSourceFile() === file)
    const declared = symbolOf(callee)?.declarations ?? []
    return own.length > 0 ? own : declared.some(ts.isImportSpecifier) ? all : []
  }
  const each = (visit: (node: ts.Node, file: ts.SourceFile) => void) => {
    for (const file of files) {
      const walk = (node: ts.Node): void => {
        visit(node, file)
        ts.forEachChild(node, walk)
      }
      walk(file)
    }
  }
  const named = (name: string, made: ts.SignatureDeclaration) =>
    functions.set(name, [...(functions.get(name) ?? []), made])
  each(node => {
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) named(node.name.text, node)
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return
    const value = node.initializer === undefined ? undefined : bare(node.initializer)
    if (value === undefined) return
    if (ts.isStringLiteralLike(value)) constants.set(node.name.text, value.text)
    if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) named(node.name.text, value)
  })

  /** Variables and parameters that hold an annotations record. */
  const held = new Set<ts.Symbol>()
  const names = new Set<string>() // the names of `held`, so the checker is asked of no other
  /** Functions that give an annotations record back. */
  const givers = new Set<ts.Node>()
  /** Functions that read, of their argument at `record`, the key of their argument at `key`. */
  const readers = new Map<ts.Node, { readonly record: number; readonly key: number }>()
  /** Functions that read, of the annotations of what they are given, the key of their argument at the place here. */
  const askers = new Map<ts.Node, number>()
  const keysOf = (node: ts.Expression): ReadonlyArray<string> | undefined => {
    const key = bare(node)
    if (ts.isStringLiteralLike(key)) return [key.text]
    if (!ts.isIdentifier(key)) return undefined
    const declared = symbolOf(key)?.valueDeclaration
    if (declared !== undefined && ts.isParameter(declared)) {
      const type = declared.type
      const members = type === undefined ? [] : ts.isUnionTypeNode(type) ? type.types : [type]
      const texts = members.flatMap(member =>
        ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)
          ? [member.literal.text]
          : [],
      )
      return texts.length > 0 && texts.length === members.length ? texts : undefined
    }
    const constant = constants.get(key.text)
    return constant === undefined ? undefined : [constant]
  }
  const isRecord = (node: ts.Expression): boolean => {
    const value = bare(node)
    if (ts.isPropertyAccessExpression(value)) return value.name.text === 'annotations'
    if (ts.isElementAccessExpression(value))
      return keysOf(value.argumentExpression)?.includes('annotations') === true
    if (ts.isIdentifier(value)) {
      const symbol = names.has(value.text) ? symbolOf(value) : undefined
      return symbol !== undefined && held.has(symbol)
    }
    if (!ts.isCallExpression(value)) return false
    if (READERS.has(calledName(value) ?? '')) {
      const key = value.arguments[1]
      return key !== undefined && keysOf(key)?.includes('annotations') === true
    }
    return givers.size > 0 && madeAs(value.getSourceFile(), value).some(made => givers.has(made))
  }

  const keys = new Map<string, Set<string>>()
  const unread = new Set<string>()
  let grown = true
  const hold = (name: ts.Node) => {
    const symbol = symbolOf(name)
    if (symbol === undefined || held.has(symbol)) return
    held.add(symbol)
    names.add(symbol.name)
    grown = true
  }
  const read = (file: ts.SourceFile, node: ts.Node, key: ts.Expression) => {
    const found = keysOf(key)
    if (found !== undefined) {
      for (const each of found) keys.set(each, (keys.get(each) ?? new Set()).add(file.fileName))
      return
    }
    const declared = ts.isIdentifier(bare(key)) ? symbolOf(bare(key))?.valueDeclaration : undefined
    const from = declared !== undefined && ts.isParameter(declared) ? declared.parent : undefined
    const record = from?.parameters.findIndex(parameter => {
      const symbol = symbolOf(parameter.name)
      return symbol !== undefined && held.has(symbol)
    })
    if (from !== undefined && record !== undefined && record >= 0) {
      if (!readers.has(from)) grown = true
      readers.set(from, { record, key: from.parameters.findIndex(each => each === declared) })
      return
    }
    if (from !== undefined) {
      if (!askers.has(from)) grown = true
      askers.set(
        from,
        from.parameters.findIndex(each => each === declared),
      )
      return
    }
    tell(file, node)
  }
  const tell = (file: ts.SourceFile, node: ts.Node) => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
    unread.add(`${file.fileName}:${line + 1} ${node.getText(file).split('\n')[0]}`)
  }

  const useOf = (file: ts.SourceFile, record: ts.Expression): void => {
    let at: ts.Node = record
    while (
      ts.isParenthesizedExpression(at.parent) ||
      ts.isAsExpression(at.parent) ||
      ts.isNonNullExpression(at.parent) ||
      ts.isSatisfiesExpression(at.parent)
    )
      at = at.parent
    const use = at.parent
    if (ts.isPropertyAccessExpression(use)) {
      const key = use.name.text
      keys.set(key, (keys.get(key) ?? new Set()).add(file.fileName))
      return
    }
    if (ts.isElementAccessExpression(use)) return read(file, use, use.argumentExpression)
    if (ts.isBinaryExpression(use)) {
      const operator = use.operatorToken.kind
      if (operator === ts.SyntaxKind.InKeyword && use.right === at) return read(file, use, use.left)
      const plain = [
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.AmpersandAmpersandToken,
      ]
      return plain.includes(operator) ? undefined : tell(file, use)
    }
    if (ts.isVariableDeclaration(use)) {
      if (ts.isIdentifier(use.name)) return hold(use.name)
      if (!ts.isObjectBindingPattern(use.name)) return tell(file, use)
      for (const part of use.name.elements) {
        if (part.dotDotDotToken !== undefined) hold(part.name)
        else {
          const key = part.propertyName ?? part.name
          if (ts.isIdentifier(key) || ts.isStringLiteral(key))
            keys.set(key.text, (keys.get(key.text) ?? new Set()).add(file.fileName))
          else tell(file, part)
        }
      }
      return
    }
    if (ts.isCallExpression(use) && use.expression !== at) {
      const name = calledName(use) ?? ''
      const index = use.arguments.findIndex(argument => argument === at)
      if (READERS.has(name) && index === 0) {
        const key = use.arguments[1]
        return key === undefined ? tell(file, use) : read(file, use, key)
      }
      if (ALL_KEYS.has(name)) return tell(file, use)
      for (const made of madeAs(file, use)) {
        const reader = readers.get(made)
        const key = reader?.record === index ? use.arguments[reader.key] : undefined
        if (key !== undefined) read(file, use, key)
        const parameter = made.parameters[index]
        if (parameter !== undefined && ts.isIdentifier(parameter.name)) hold(parameter.name)
      }
      return
    }
    const from = ts.isReturnStatement(use) ? ts.findAncestor(use, ts.isFunctionLike) : use
    if (from !== undefined && (ts.isReturnStatement(use) || ts.isArrowFunction(use))) {
      if (!givers.has(from)) grown = true
      givers.add(from)
      return
    }
    // The record passed on whole, or asked only whether it is there.
    if (
      ts.isSpreadAssignment(use) ||
      ts.isPropertyAssignment(use) ||
      ts.isNewExpression(use) ||
      ts.isTypeOfExpression(use) ||
      ts.isPrefixUnaryExpression(use) ||
      ts.isIfStatement(use) ||
      (ts.isConditionalExpression(use) && use.condition === at)
    )
      return
    tell(file, use)
  }

  while (grown) {
    grown = false
    each((node, file) => {
      // `({ annotations }) =>` takes the record by its name.
      if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) {
        const key = node.propertyName ?? node.name
        if (ts.isIdentifier(key) && key.text === 'annotations') hold(node.name)
      }
      if (askers.size > 0 && ts.isCallExpression(node))
        for (const made of madeAs(file, node)) {
          const key = node.arguments[askers.get(made) ?? -1]
          if (key !== undefined) read(file, node, key)
        }
      // Effect's own readers of an annotation are used nowhere: each would name its key out of sight.
      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        /^Schema(AST)?$/.test(node.expression.text) &&
        /^resolve/.test(node.name.text)
      )
        tell(file, node)
      if (!ts.isExpression(node) || bare(node) !== node || !isRecord(node)) return
      if (ts.isIdentifier(node)) {
        const parent = node.parent
        const declares =
          (ts.isVariableDeclaration(parent) ||
            ts.isParameter(parent) ||
            ts.isBindingElement(parent)) &&
          parent.name === node
        if (declares || ts.isShorthandPropertyAssignment(parent)) return
        if (ts.isPropertyAccessExpression(parent) && parent.name === node) return
      }
      useOf(file, node)
    })
  }
  return { keys, unread: [...unread].sort() }
}
