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
import { describe, expect, it } from 'vitest'

const packageDir = new URL('../', import.meta.url)
const srcDir = new URL('src/', packageDir)

const readSources = (): Map<string, string> =>
  new Map(
    readdirSync(srcDir, { recursive: true, encoding: 'utf8' }).flatMap(path => {
      const file = path.replaceAll('\\', '/')
      if (!file.endsWith('.ts') || file.endsWith('.d.ts')) return []
      return [[file, readFileSync(new URL(file, srcDir), 'utf8')] as const]
    }),
  )

const texts = readSources()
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

// --- The detectors: per row, the shapes of an answer to the row's question. ---

type Detector = { readonly what: string; readonly finds: (source: ts.SourceFile) => boolean }

const some = (source: ts.SourceFile, test: (node: ts.Node) => boolean): boolean => {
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
  ['prove.ts', 'ops/judge.ts', 'ops/residualize.ts', 'residualJudge.ts'].includes(file)

const calls = (node: ts.Node, name: string): boolean =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name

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
      what: 'a marker for a key left out (a Symbol whose description names absence)',
      finds: source =>
        some(
          source,
          node =>
            ts.isVariableDeclaration(node) &&
            node.initializer !== undefined &&
            ts.isCallExpression(node.initializer) &&
            /^Symbol(\.for)?$/.test(node.initializer.expression.getText(source)) &&
            node.initializer.arguments.some(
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
] as const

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

const found = (concept: string): ReadonlyArray<string> =>
  [...sources]
    .filter(([, source]) => (detectors[concept] ?? []).some(detector => detector.finds(source)))
    .map(([file]) => file)
    .sort()

const { header, rows } = parseTable(doc)

describe('the seam map', () => {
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
  })
})
