/**
 * Mutation spec for the type composition census (W12 item 69 phase 1).
 * `pnpm mutate packages/metakit/test/type-composition.mutations.ts`.
 *
 * Each walker mutation switches off one kind of finding or one way of
 * reaching a signature, and the self-test's fixture, which holds one export
 * per kind and per reach, goes red. The others plant an offence in the real
 * package: a defaulted spelling in `Sql.toUpdate` (read by the census's
 * TypeScript host, the one place `pnpm mutate` reaches a type), a listed
 * offence that was fixed, a row of a table that names nothing, an `OPEN`
 * marker with no shape, a row of the triage table with no row.
 */
const tests = ['packages/metakit/test/type-composition-census.test.ts']
const walker = './support/typeCensus.ts'

const walkerMutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: walker, find, replace }],
  tests,
})

export default [
  walkerMutation(
    'a walker that stops reporting a defaulted spelling is caught',
    'if (given.length < total)',
    'if (given.length < 0)',
  ),
  walkerMutation(
    'a walker that stops reporting any as a generic argument is caught',
    'given.some(argument => argument.kind === ts.SyntaxKind.AnyKeyword)',
    'false',
  ),
  walkerMutation(
    'a walker that stops reporting an extreme is caught',
    'if (given.some((argument, index) => isExtreme(argument, parameters[index])))',
    'if (false)',
  ),
  walkerMutation(
    'a walker that treats every extreme as a top is caught',
    'if (argument.kind === ts.SyntaxKind.NeverKeyword) return !(isIn && !isOut)',
    'if (argument.kind === ts.SyntaxKind.NeverKeyword) return true',
  ),
  walkerMutation(
    'a walker that stops reporting any in a parameter is caught',
    'if (node.kind === ts.SyntaxKind.AnyKeyword && !insideConsumedArgument) {',
    'if (false) {',
  ),
  walkerMutation(
    'a walker that stops reporting any in an exported alias is caught',
    'if (hasAny(text)) record(',
    'if (false) record(',
  ),
  walkerMutation(
    'a walker that stops reporting a generic with no variance record is caught',
    'if (!declarations.some(declaresRecord))',
    'if (false)',
  ),
  walkerMutation(
    'a walker that does not descend into an options interface is caught',
    'if (declaration !== undefined && depth === 0) {',
    'if (false) {',
  ),
  walkerMutation(
    'a walker that skips interface methods is caught',
    'if (target.flags & ts.SymbolFlags.Interface) {',
    'if (false) {',
  ),
  walkerMutation(
    'a walker that reads only declarations, as the prototype did, misses the three reaches and is caught',
    'walkSignatures(type, name)\n',
    'const own0 = target.valueDeclaration\n      if (own0 !== undefined && (ts.isFunctionDeclaration(own0) || (ts.isVariableDeclaration(own0) && own0.initializer !== undefined && ts.isArrowFunction(own0.initializer)))) walkSignatures(type, name)\n',
  ),
  {
    name: 'a defaulted Transition spelling planted in Sql.toUpdate is caught',
    edits: [
      {
        file: '../src/sql.ts',
        find: '  given: Transition<State, Input, Emit, Supplied, InputServices>,\n  input: NoInfer<Input>,\n  ...[options]: SuppliedOptionsArgs<\n    Supplied,\n    {\n      /** Default `postgres`; it also types what the statement binds (`SqlParam`). */',
        replace:
          '  given: Transition<State, Input, Emit>,\n  input: NoInfer<Input>,\n  ...[options]: SuppliedOptionsArgs<\n    Supplied,\n    {\n      /** Default `postgres`; it also types what the statement binds (`SqlParam`). */',
      },
    ],
    tests,
  },
  {
    name: 'a listed offence that is no longer one is caught',
    edits: [
      {
        file: './type-composition-census.test.ts',
        find: 'const found = new Set(census.findings.map(keyOf))',
        replace:
          'const found = new Set(census.findings.map(keyOf))\n  found.delete(Object.keys(warnings)[0]!)',
      },
    ],
    tests,
  },
  {
    name: 'an offence missing from the list is caught',
    edits: [
      {
        file: './support/typeCensusWarnings.ts',
        find: "  '/#Transition.can :: transition :: defaulted Transition': 'step4',\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a row that names no published callable is caught',
    edits: [
      {
        file: '../../metakit-drizzle/test/type-composition-transition.test-d.ts',
        find: 'row(Sql.toWhere, () => {',
        replace: 'row(Math.max, () => {',
      },
    ],
    tests,
  },
  {
    name: 'an OPEN marker that names no shape is caught',
    edits: [
      {
        file: './type-composition-census.test.ts',
        find: 'const markers = [...text.matchAll(',
        replace: "const markers = [...(text + ' OPEN(notAShape)').matchAll(",
      },
    ],
    tests,
  },
  {
    name: 'a row of the triage table with no row comment is caught',
    edits: [{ file: './type-composition-operation.test-d.ts', find: '// D5:', replace: '// X5:' }],
    tests,
  },
]
