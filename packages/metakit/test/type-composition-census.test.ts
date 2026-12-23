/**
 * The type composition census (W12 item 69 phase 1, design §3.4; plan rule 39).
 *
 * A published function that takes a generic MetaKit declares must take it by
 * its top or its accessors, never by the defaults the generic happens to have
 * today, `any`, or an extreme its annotations do not make its top: the
 * defect that refused every transition `Transition.make` built when
 * `Transition` gained `Supplied` (#871). This reads the published signatures
 * through the TypeScript 6 checker's call signatures (syntax and symbols; no
 * diagnostic) and compares what it finds with `typeCensusWarnings.ts`, the
 * list of the offences still open, each with the step of the design that
 * ends it. The list only falls: a new offence fails, and so does a listed
 * entry that is no longer one.
 *
 * Its self-test runs the same walker over a fixture with one export per kind
 * of signature it is built to catch (including the three callable shapes a
 * declaration walk misses) and one control per shape it must leave alone, so
 * a walker that stops looking fails here before a signature slips past it.
 *
 * Also here: the type composition tables' own references. Every
 * `row(…)` and `made(…)` of a `type-composition-*.test-d.ts` resolves to a
 * published callable; every `OPEN(<key>)` marker names a key of
 * `compositionShapes` and their count only falls; every row of the dogfood
 * triage table's type defects, D1 to D12, appears in a table.
 */
import { globSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript-6'
import { describe, expect, test } from 'vitest'
import { compositionShapes } from './support/compositionShapes.js'
import { censusOf, keyOf, type Census } from './support/typeCensus.js'
import { fixtureConsumed, fixtureFiles, fixtureSrc } from './support/typeCensusFixtures.js'
import {
  publishedEntries,
  publishedProgram,
  srcDirectory,
  virtualProgram,
} from './support/typeCensusProgram.js'
import { warnings } from './support/typeCensusWarnings.js'

/** The generics the design names as consumed, until each declares its variance record (§2). */
const consumed = [
  'Transition',
  'Relation',
  'RelationSource',
  'Fn',
  'Operation',
  'Machine',
  'Migration',
  'MachineMigration',
  'ReversibleMigration',
  'Policy',
  'TransitionContract',
  'Language',
  'FoldSpec',
  'CollectionOp',
  'FilterOp',
  'MapOp',
  'SortOp',
  'GroupOp',
  'DistinctOp',
  'FallbackOp',
  'JoinOp',
  'KeptPipeline',
]

/** How many `OPEN(…)` markers the tables hold; it only falls (rule 43). */
const openCeiling = 1

// Adapter tables exercise the same published signatures as the core tables.
const packages = new URL('../../', import.meta.url)
const tableFiles = globSync('metakit{,-*}/test/type-composition-*.test-d.ts', {
  cwd: fileURLToPath(packages),
}).map(file => fileURLToPath(new URL(file, packages)).replace(/\\/g, '/'))

describe('the census sees what it is built to see', () => {
  const fixture = censusOf({
    program: virtualProgram(fixtureFiles),
    entries: [{ specifier: '@fixture/pkg', file: '/fixture/src/index.ts' }],
    srcDir: fixtureSrc,
    consumed: fixtureConsumed,
  })
  const keys = fixture.findings.map(keyOf)

  test.each([
    ['a default the generic fills in', '/#defaulted :: box :: defaulted Box'],
    ['any as a generic argument', '/#spelledAny :: box :: anyArgument Box'],
    ['an extreme the annotations do not make a top', '/#extreme :: box :: extreme Box'],
    ['any in a published parameter', '/#plainAny :: items :: any'],
    ['any in an exported type alias', '/#WideAlias :: anyAlias'],
    [
      'a type parameter constrained by a defaulted generic',
      '/#constrained :: <X> :: defaulted Box',
    ],
    ['one level into an options interface', '/#viaOptions :: options.box :: defaulted Box'],
    ['an annotated generic at the wrong extreme', '/#unannotatedTop :: rec :: extreme Rec'],
    ['an interface method', '/#Builder.send :: box :: defaulted Box'],
    ['a property-access re-export', '/#viaProperty :: box :: defaulted Box'],
    ['a function made by a call', '/#viaCall :: box :: defaulted Box'],
    ['a destructured binding', '/#viaDestructuring :: box :: defaulted Box'],
    ['a consumed generic with no variance record', 'Box :: noRecord Box'],
  ])('it lists %s', (_what, key) => {
    expect(keys).toContain(key)
  })

  test('it lists nothing else: the top, an accessor, an annotated extreme and a plain parameter pass', () => {
    expect(keys).toHaveLength(13)
  })
})

describe('the published signatures', () => {
  const program = publishedProgram(tableFiles)
  const census: Census = censusOf({
    program,
    entries: publishedEntries(),
    srcDir: srcDirectory,
    consumed,
  })
  const found = new Set(census.findings.map(keyOf))

  test('no published signature is a new offence', () => {
    expect([...found].filter(key => !(key in warnings))).toEqual([])
  })

  test('no listed offence has been fixed without leaving the list', () => {
    expect(Object.keys(warnings).filter(key => !found.has(key))).toEqual([])
  })

  describe('the tables', () => {
    const checker = program.getTypeChecker()
    const references: Array<{
      readonly file: string
      readonly name: string
      readonly resolved: boolean
    }> = []
    for (const file of tableFiles) {
      const source = program.getSourceFile(file)
      if (source === undefined) throw new Error(`${file} is not in the program`)
      const visit = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          (node.expression.text === 'row' || node.expression.text === 'made') &&
          node.arguments[0] !== undefined
        ) {
          const argument = node.arguments[0]
          // The consumers are keyed by call signature declarations, so a row's subject is read by its signatures.
          const resolved = checker
            .getTypeAtLocation(argument)
            .getCallSignatures()
            .some(signature => census.consumers.has(signature.getDeclaration()))
          references.push({ file, name: argument.getText(), resolved })
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }

    test('there are tables, and they hold rows', () => {
      expect(tableFiles.length).toBeGreaterThan(0)
      expect(references.length).toBeGreaterThan(0)
    })

    test('every row and constructor names a published callable', () => {
      expect(references.filter(reference => !reference.resolved).map(r => r.name)).toEqual([])
    })

    // Read through the program, so a mutation of a table reaches it as it reaches the walker.
    const text = tableFiles.map(file => program.getSourceFile(file)!.text).join('\n')

    test('every OPEN marker names a shape, and the markers only fall', () => {
      const markers = [...text.matchAll(/OPEN\((\w+)\)/g)].map(match => match[1]!)
      expect(markers.filter(key => !(key in compositionShapes))).toEqual([])
      expect(markers.length).toBeLessThanOrEqual(openCeiling)
    })

    test('the starting rows D1 to D12 each have a row comment in a table', () => {
      const missing = Array.from({ length: 12 }, (_, index) => `D${index + 1}`).filter(
        row => !new RegExp(`^// .*\\b${row}\\b`, 'm').test(text),
      )
      expect(missing).toEqual([])
    })
  })
})
