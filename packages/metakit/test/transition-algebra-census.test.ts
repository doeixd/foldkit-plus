/**
 * The closed Transition obligation algebra census (`census:transition-algebra`;
 * row 298, W12 item 80 (a)).
 *
 * A `Transition` carries obligations: the checks of its input, supplied
 * values and state, and what each write must find. One module makes and
 * seals them (`transitionRecorded.ts`), and one changes a transition that
 * exists (`transitionPreserve.ts`). This reads the package's source through
 * TypeScript's checker, so an object is judged by its type and not by how it
 * is spelled, and lists every place that
 *
 * 1. writes, spreads or `Object.assign`s an object that is a transition's
 *    parts, its `keeps`, or its recorded admission;
 * 2. names a function that builds a transition or seals an obligation, under
 *    any alias: an import, a member of a namespace, a re-export.
 *
 * Each place is in a table below by its declaration, with what it is for. The
 * tables are compared exactly, so a new place fails, also a second one in the
 * same declaration, and so does an entry whose place is gone or moved.
 */
import { readdirSync } from 'node:fs'
import ts from 'typescript-6'
import { beforeAll, describe, expect, test } from 'vitest'
import { publishedProgram, srcDirectory } from './support/typeCensusProgram.js'

const VIEW = 'a view handed to a reader of its terms (transitionParts), never assembled or stepped'
const FRESH = 'a new transition from live Schemas'
const LOADED = 'the producer of a definition the page trusts'

/** The entries of one file that are there for one reason. */
const of = (
  file: string,
  why: string,
  places: ReadonlyArray<string>,
): Readonly<Record<string, string>> =>
  Object.fromEntries(places.map(place => [`${file}#${place}`, why]))

/** Where an object that carries obligations is built or copied: `file#declaration how what`, and why it may be. */
const BUILT: Readonly<Record<string, string>> = {
  'graph/resume.ts#holding spreads transition':
    'to move to rebindStateSchema: gives a projected state Schema to assemble, which keeps the sealed admission',
  'historyRecord.ts#computePins spreads transition': VIEW,
  'historyRecord.ts#resolveRequiredForeign spreads transition': VIEW,
  'historyRunner.ts#runner spreads transition': VIEW,
  'historyWitness.ts#checkIdentity spreads transition': VIEW,
  'transitionHash.ts#transitionExecutable spreads transition': VIEW,
  'hostJs.ts#buildTransition writes transition': FRESH,
  'transitionContract.ts#makeContract writes transition': FRESH,
  'transitionMake.ts#make writes transition': FRESH,
  'transitionOpaque.ts#opaque writes transition': FRESH,
  'interpreterLoad.ts#keepsOf writes admission': LOADED,
  'interpreterLoad.ts#keepsOf writes keeps': LOADED,
  'interpreterLoad.ts#load writes transition': LOADED,
  'machineEach.ts#liftEachTransition writes transition': 'the parts assemblePlacedEach places',
  'machinePhases.ts#phasesWith assigns transition': 'adds phaseEdges to an arm, over no obligation',
  'machineTypes.ts#withStateSchema assigns transition':
    'adds phaseEdges to an arm, over no obligation',
  'mutantTransition.ts#mutantsOfTransition writes transition':
    'a mutant of the terms, built from a source checked first',
  'transitionLift.ts#lift writes transition': 'the parts liftTransitionParts lifts',
  'transitionAssemble.ts#liveParts writes keeps': 'the producer from live Schemas',
  'transitionAssemble.ts#liveParts writes transition': 'the producer from live Schemas',
  ...of('transitionPreserve.ts', 'the transform algebra', [
    'assemblePlacedEach writes admission',
    'assemblePlacedEach writes transition',
    'changed writes transition',
    'keepsWith writes keeps',
    'liftTransitionParts writes keeps',
    'liftTransitionParts writes transition (2)',
    'rebindStateSchema writes transition',
    'recordedUnder writes admission',
  ]),
  'transitionReassemble.ts#assemble spreads transition (2)':
    'what the live Schemas give, each record composed with the sealed one of its place',
  ...of('transitionRecorded.ts', 'where an obligation is sealed', [
    'keepsNone writes keeps',
    'produced assigns transition (2)',
    'produced writes transition',
    'sealKeeps writes keeps',
    'sealRecorded writes admission',
  ]),
}

/** Where a function that builds a transition or seals an obligation is named: `file#declaration function`, and why. */
const NAMED: Readonly<Record<string, string>> = {
  'graph/resume.ts#holding assemble': 'to move to rebindStateSchema',
  ...of('hostJs.ts', FRESH, ['import assemble', 'buildTransition assemble']),
  ...of('transitionContract.ts', FRESH, ['import assemble', 'makeContract assemble']),
  ...of('transitionMake.ts', FRESH, ['import ofSchemas', 'make ofSchemas']),
  ...of('transitionOpaque.ts', FRESH, ['import ofSchemas', 'opaque ofSchemas']),
  ...of('interpreterLoad.ts', LOADED, ['import produced', 'load produced']),
  ...of('mutantTransition.ts', 'a mutant keeps the sealed obligations of its original', [
    'import produced',
    'mutantsOfTransition produced',
  ]),
  'transition.ts#export assemble': 'the published constructor, which refuses an unsealed admission',
  ...of('transitionAssemble.ts', 'the producer from live Schemas', [
    'import produced',
    'ofSchemas produced',
  ]),
  ...of('transitionReassemble.ts', 'composes the admission a transition carried', [
    'import liveParts',
    'import produced',
    'assemble liveParts',
    'assemble produced',
  ]),
  ...of('transitionPreserve.ts', 'the transform algebra', [
    'import assemble',
    'import produced',
    'import sealRecorded',
    'import sealWrite',
    'assemblePlacedEach assemble',
    'assemblePlacedEach sealRecorded',
    'changed produced',
    'liftTransitionParts assemble',
    'liftTransitionParts produced',
    'liftTransitionParts sealRecorded',
    'liftTransitionParts sealWrite',
    'rebindStateSchema assemble',
  ]),
}

/** The functions that make a transition or an obligation, by the module that declares them. */
const MAKERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  'transitionRecorded.ts': ['produced', 'sealRecorded', 'sealWrite'],
  'transitionAssemble.ts': ['ofSchemas', 'liveParts'],
  'transitionReassemble.ts': ['assemble'],
}
const makerNames = new Set(Object.values(MAKERS).flat())

const relative = (file: ts.SourceFile): string | undefined =>
  file.fileName.startsWith(srcDirectory) ? file.fileName.slice(srcDirectory.length) : undefined

/** The outermost declaration `node` is in, or `import` or `export` for one of those statements. */
const declarationOf = (node: ts.Node): string => {
  let name = 'module'
  for (let at = node; !ts.isSourceFile(at); at = at.parent) {
    if (ts.isImportDeclaration(at)) return 'import'
    if (ts.isExportDeclaration(at)) return 'export'
    if ((ts.isVariableDeclaration(at) || ts.isFunctionDeclaration(at)) && at.name !== undefined)
      name = at.name.getText()
  }
  return name
}

const scan = (): {
  readonly built: ReadonlyArray<string>
  readonly named: ReadonlyArray<string>
} => {
  const files = readdirSync(srcDirectory, { recursive: true, encoding: 'utf8' })
    .map(file => srcDirectory + file.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))
  const program = publishedProgram(files)
  const checker = program.getTypeChecker()

  /** Whether `type` has a property `name`, whose type (shown) says `part` where one is given. */
  const has = (type: ts.Type, name: string, part = ''): boolean => {
    const property = checker.getPropertyOfType(type, name)
    if (property === undefined) return false
    return (
      part === '' ||
      checker
        .typeToString(checker.getTypeOfSymbol(property), undefined, ts.TypeFormatFlags.NoTruncation)
        .includes(part)
    )
  }
  const carried = (node: ts.Expression): string | undefined => {
    const type = checker.getApparentType(checker.getTypeAtLocation(node))
    if (has(type, 'when') && has(type, 'writes') && has(type, 'carried')) return 'transition'
    if (has(type, 'owners') && has(type, 'recorded') && has(type, 'written')) return 'keeps'
    if (
      has(type, 'input') &&
      has(type, 'supplied') &&
      (has(type, 'input', 'accepts') || has(type, 'state', 'owners'))
    )
      return 'admission'
    return undefined
  }

  const built = new Map<string, number>()
  const named = new Set<string>()
  for (const source of program.getSourceFiles()) {
    const file = relative(source)
    // A file that names none of these holds no such object: its types are not asked for.
    if (file === undefined || !/Transition|keeps|recorded/i.test(source.text)) continue
    const note = (how: string, node: ts.Expression): void => {
      const what = carried(node)
      if (what === undefined) return
      const place = `${file}#${declarationOf(node)} ${how} ${what}`
      built.set(place, (built.get(place) ?? 0) + 1)
    }
    const visit = (node: ts.Node): void => {
      if (ts.isSpreadAssignment(node)) note('spreads', node.expression)
      if (ts.isObjectLiteralExpression(node) && !node.properties.some(ts.isSpreadAssignment))
        note('writes', node)
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'assign'
      )
        node.arguments.forEach(argument => note('assigns', argument))
      if ((ts.isIdentifier(node) || ts.isStringLiteral(node)) && makerNames.has(node.text)) {
        let symbol = checker.getSymbolAtLocation(node)
        if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0)
          symbol = checker.getAliasedSymbol(symbol)
        const home = symbol?.valueDeclaration?.getSourceFile()
        const module = home === undefined ? undefined : relative(home)
        if (
          symbol !== undefined &&
          module !== undefined &&
          module !== file &&
          MAKERS[module]?.includes(symbol.name) === true
        )
          named.add(`${file}#${declarationOf(node)} ${symbol.name}`)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return {
    built: [...built].map(([place, count]) => (count === 1 ? place : `${place} (${count})`)).sort(),
    named: [...named].sort(),
  }
}

describe('the closed transition algebra', () => {
  let found: ReturnType<typeof scan>
  beforeAll(() => {
    found = scan()
  }, 180_000)

  test('an object that carries obligations is built only where the table says, and why', () => {
    expect(found.built).toEqual(Object.keys(BUILT).sort())
  })

  test('a function that builds a transition or seals an obligation is named only where the table says, and why', () => {
    expect(found.named).toEqual(Object.keys(NAMED).sort())
  })
})
