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
 * 3. copies an object with its prototype or its property descriptors, where the
 *    object's type is open (`object`, a type parameter, a record) and so may be a
 *    transition the first list cannot see.
 *
 * Each place is in a table below by its declaration, with what it is for. The
 * tables are compared exactly, so a new place fails, also a second one in the
 * same declaration, and so does an entry whose place is gone or moved.
 */
import { readdirSync } from 'node:fs'
import ts from 'typescript-6'
import { beforeAll, describe, expect, test } from 'vitest'
import { publishedProgram, srcDirectory } from './support/typeCensusProgram.js'
import type { MadeKind } from '../src/made.js'

const VIEW = 'a view handed to a reader of its terms (transitionParts), never assembled or stepped'
const FRESH = 'a new transition from live Schemas'
const LOADED = 'the producer of a definition the page trusts'
const HELD = 'a value held or sent, which is no definition'
const NOTED =
  'a copy with a note beside its parts, which the type of a note keeps from being one of them'

/** The entries of one file that are there for one reason. */
const of = (
  file: string,
  why: string,
  places: ReadonlyArray<string>,
): Readonly<Record<string, string>> =>
  Object.fromEntries(places.map(place => [`${file}#${place}`, why]))

/** Where an object that carries obligations is built or copied: `file#declaration how what`, and why it may be. */
const BUILT: Readonly<Record<string, string>> = {
  'historyRecord.ts#foreignNamesOf spreads transition': VIEW,
  'transitionHash.ts#transitionExecutable spreads transition': VIEW,
  'hostJs.ts#buildTransition writes transition': FRESH,
  'transitionContract.ts#makeContract writes transition': FRESH,
  'transitionMake.ts#make writes transition': FRESH,
  'transitionOpaque.ts#opaque writes transition': FRESH,
  'interpreterLoad.ts#load writes transition': LOADED,
  'loadedStages.ts#keepsOf writes admission': LOADED,
  'loadedStages.ts#keepsOf writes keeps': LOADED,
  'machineEach.ts#liftEachTransition writes transition': 'the parts assemblePlacedEach places',
  'transitionLift.ts#lift writes transition': 'the parts liftTransitionParts lifts',
  'transitionMade.ts#PARTS writes transition':
    'the names of the parts, by which a note is told from one',
  'transitionAssemble.ts#liveParts writes keeps': 'the producer from live Schemas',
  'transitionAssemble.ts#liveParts writes transition': 'the producer from live Schemas',
  ...of('transitionPreserve.ts', 'the transform algebra', [
    'assemblePlacedEach writes admission',
    'assemblePlacedEach writes transition',
    'keepsWith writes keeps',
    'liftTransitionParts writes keeps',
    'liftTransitionParts writes transition (2)',
    'rebindStateSchema writes transition',
    'recordedUnder writes admission',
    'remade writes transition',
  ]),
  'transitionReassemble.ts#assemble spreads transition':
    'what the live Schemas give, each record composed with the sealed one of its place',
  'transitionReassemble.ts#assemble writes transition':
    'the parts it was given, each read once by its name, for liveParts',
  'transitionReassemble.ts#beyondLive writes admission':
    'the sealed parts the live Schemas do not say, sealed again',
  ...of('transitionRecorded.ts', 'where an obligation is sealed', [
    'produced assigns transition (2)',
    'produced writes keeps',
    'produced writes transition',
    'sealRecorded writes admission',
  ]),
}

/** Where a function that builds a transition or seals an obligation is named: `file#declaration function`, and why. */
const NAMED: Readonly<Record<string, string>> = {
  ...of('hostJs.ts', FRESH, ['import assemble', 'buildTransition assemble']),
  ...of('transitionContract.ts', FRESH, ['import assemble', 'makeContract assemble']),
  ...of('transitionMake.ts', FRESH, ['import ofSchemas', 'make ofSchemas']),
  ...of('transitionOpaque.ts', FRESH, ['import ofSchemas', 'opaque ofSchemas']),
  ...of('interpreterLoad.ts', LOADED, ['import produced', 'load produced']),
  ...of('mutantTransition.ts', 'a mutant keeps the sealed obligations of its original', [
    'import remade',
    'mutantsOfTransition remade',
  ]),
  ...of('mutantMachine.ts', NOTED, ['import notedAs', 'mutantsOfMachine notedAs']),
  ...of('machinePhases.ts', NOTED, ['import noted', 'phasesWith noted']),
  ...of('machineTypes.ts', NOTED, [
    'import noted',
    'import notedAs',
    'armOf noted',
    'asAnswer noted',
    'asInternal noted',
    'placed noted',
    'withStateSchema notedAs',
  ]),
  'transitionMade.ts#madeLike made transition': NOTED,
  'transitionEmit.ts#bindDestination made emit-destination': 'binds the record to its final terms',
  ...of('transitionDestination.ts', 'the owned destination of a declared emit', [
    'import bindDestination',
    'emitDestination bindDestination',
  ]),
  ...of('transitionContract.ts', 'matches a declared tag to its owned Schema', [
    'import emitDestination',
    'declaredEmits emitDestination',
  ]),
  ...of('transitionRecorded.ts', 'freezes and records what it sealed', [
    'import bindDestination',
    'produced bindDestination',
    'produced made transition',
    'sealRecorded made admission',
    'sealStage made stage',
    'sealValue made admission-value',
  ]),
  ...of('carriedCopy.ts', 'a carried reader is a note beside the parts', [
    'import noted',
    'again noted',
  ]),
  ...of(
    'passes/frontDefinition.ts',
    'a front rewrites the terms and keeps the sealed obligations',
    ['import notedAs', 'import remade', 'transition notedAs', 'transition remade'],
  ),
  'transition.ts#export assemble': 'the published constructor, which refuses an unsealed admission',
  ...of('transitionAssemble.ts', 'the producer from live Schemas', [
    'import produced',
    'ofSchemas produced',
  ]),
  ...of('transitionReassemble.ts', 'composes the admission a transition carried', [
    'import liveParts',
    'import produced',
    'import sealRecorded',
    'beyondLive sealRecorded',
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
    'remade produced',
    'liftTransitionParts assemble',
    'liftTransitionParts produced',
    'liftTransitionParts sealRecorded',
    'liftTransitionParts sealWrite',
    'rebindStateSchema assemble',
  ]),
}

/** Where an object of an open type is copied with its prototype or its descriptors: `file#declaration`, and what it is a copy of. */
const COPIED: Readonly<Record<string, string>> = {
  'historyBudget.ts#snapshotPayloadOnce': HELD,
  'historyEntryEncode.ts#withoutContent': HELD,
  'loweredPlaces.ts#putOwned': HELD,
  'observedOwn.ts#ownWrites': HELD,
  'sqlParameters.ts#copied': HELD,
  'journalRedactNormalize.ts#normalizeRecordFields': HELD,
  'copiedWith.ts#merge': 'the one copy of any value; a transition stays one by `madeLike`',
  'carriedCopy.ts#pathWith': 'a path, which is read through a proxy',
  'loweredOption.ts#someLike': 'an Option, which holds a value read and no transition',
}

/** The functions that make a transition or an obligation, by the module that declares them. */
const MAKERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  'transitionEmit.ts': ['bindDestination'],
  'transitionDestination.ts': ['emitDestination'],
  'transitionMade.ts': ['noted', 'notedAs', 'madeLike'],
  'transitionRecorded.ts': ['produced', 'sealRecorded', 'sealWrite'],
  'transitionAssemble.ts': ['ofSchemas', 'liveParts'],
  'transitionPreserve.ts': ['remade'],
  'transitionReassemble.ts': ['assemble'],
}
const makerNames = new Set(Object.values(MAKERS).flat())

/** What `made.ts` records that is no transition nor a part of one. */
const OTHER_KINDS: ReadonlySet<string> = new Set([
  'term',
  'path',
  'node',
  'opaque-result',
  'binder',
  'op',
  'fold',
  'row-term',
  'kept-read',
  'change-plans',
  'schema-row',
  'reduction',
  'relation',
  'implementation',
  'binding',
  'table',
  'policy',
  'machine',
  'lifted',
  'states',
  'for-range',
  'for-fields',
  'for-table',
  'ref',
  'ref-table',
  'carried',
] satisfies Array<MadeKind>)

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
  readonly copied: ReadonlyArray<string>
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

  /** The module of ours that declares what `node` names, and its name there. */
  const homeOf = (node: ts.Node): string | undefined => {
    let symbol = checker.getSymbolAtLocation(node)
    if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0)
      symbol = checker.getAliasedSymbol(symbol)
    const home = symbol?.valueDeclaration?.getSourceFile()
    return home === undefined ? undefined : `${relative(home)}#${symbol!.name}`
  }

  const built = new Map<string, number>()
  const named = new Set<string>()
  const copied = new Set<string>()
  /** The prototype or descriptors a call reads of an object whose type says too little to tell what it is. */
  const copiesOpen = (node: ts.CallExpression): boolean => {
    const { expression: called, arguments: given } = node
    const name = ts.isPropertyAccessExpression(called) ? called.name.text : called.getText()
    const from = given[0]
    if (
      from === undefined ||
      !/^(protoOf|prototypeOf|getPrototypeOf|getOwnPropertyDescriptors)$/.test(name)
    )
      return false
    const parent = node.parent
    const makes =
      name === 'getOwnPropertyDescriptors' ||
      (ts.isCallExpression(parent) && /(^|\.)create$/.test(parent.expression.getText()))
    const type = checker.getTypeAtLocation(from)
    const open =
      ts.TypeFlags.TypeParameter |
      ts.TypeFlags.NonPrimitive |
      ts.TypeFlags.Unknown |
      ts.TypeFlags.Any
    return makes && ((type.flags & open) !== 0 || type.getStringIndexType() !== undefined)
  }
  for (const source of program.getSourceFiles()) {
    const file = relative(source)
    if (file === undefined) continue
    // A file that names none of these holds no such object: its types are not asked for.
    if (
      !/made\.js|Transition|keeps|recorded|protoOf|prototypeOf|getPrototypeOf|PropertyDescriptors/i.test(
        source.text,
      )
    )
      continue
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
        const [module, name] = homeOf(node)?.split('#') ?? []
        if (
          module !== undefined &&
          name !== undefined &&
          module !== file &&
          MAKERS[module]?.includes(name) === true
        )
          named.add(`${file}#${declarationOf(node)} ${name}`)
      }
      // `made` records any kind of thing: each place that records a transition or a part of one is named with the kind.
      if (ts.isCallExpression(node) && homeOf(node.expression) === 'made.ts#made') {
        const kind = node.arguments[0]
        const said = kind !== undefined && ts.isStringLiteral(kind) ? kind.text : 'an unnamed kind'
        if (!OTHER_KINDS.has(said)) named.add(`${file}#${declarationOf(node)} made ${said}`)
      }
      if (ts.isCallExpression(node) && copiesOpen(node))
        copied.add(`${file}#${declarationOf(node)}`)
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return {
    built: [...built].map(([place, count]) => (count === 1 ? place : `${place} (${count})`)).sort(),
    named: [...named].sort(),
    copied: [...copied].sort(),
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

  test('an object of an open type is copied only where the table says, and why', () => {
    expect(found.copied).toEqual(Object.keys(COPIED).sort())
  })

  test('a function that builds a transition or seals an obligation is named only where the table says, and why', () => {
    expect(found.named).toEqual(Object.keys(NAMED).sort())
  })
})
