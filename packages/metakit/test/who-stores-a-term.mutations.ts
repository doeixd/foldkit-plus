/**
 * Who stores a value a term makes.
 * `pnpm mutate packages/metakit/test/who-stores-a-term.mutations.ts`
 */
const of = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'who-stores-a-term',
) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})
export default [
  of(
    'an upcast does not ask what it gives',
    'migrationMachine.ts',
    'refuseStoredApart(',
    'void [refuseStoredApart] as never; ((..._: ReadonlyArray<unknown>) => {})(',
  ),
  of(
    'an element set by its index is not asked',
    'transitionLists.ts',
    'if (Option.isSome(listNode.ast))',
    'if (false as boolean && Option.isSome(listNode.ast))',
  ),
  of(
    'the row of a last map is not asked',
    'keptMake.ts',
    "ast => refuseMadeApart(ast, node, built, 'Kept.map')",
    '() => refuseMadeApart',
  ),
  of(
    'the row a stage gives the next is not asked',
    'keptMakePipeline.ts',
    "if (term !== undefined) refuseMadeApart(inputAst(into), term.node, undefined, 'Kept.pipe')",
    'void [refuseMadeApart, inputAst, term]',
  ),
  of(
    'the row of a distinct is not asked',
    'keptMakePipeline.ts',
    '({ project }) => project',
    '() => undefined',
  ),
  of(
    'a value picked out of a list is not asked',
    'ops/pickedFrom.ts',
    'return [[listAt(place), from]]',
    'return []',
  ),
  of(
    'a value written into a list is not asked',
    'ops/pickedFrom.ts',
    ': [[place, from], ...elementPlaces(place, by).map(to => [to, value] as const)]',
    ': [[place, from]]',
  ),
  of(
    'a tuple set at an index computed is not asked',
    'ops/pickedFrom.ts',
    'return at === undefined && SchemaAST.isArrays(member)',
    'return (false as boolean) && SchemaAST.isArrays(member)',
  ),
  of(
    'the value a fold gives is not asked',
    'ops/pickedFrom.ts',
    'onSome: value => [place, value] as const,',
    'onSome: () => [listAt(place), source] as const,',
  ),
  of(
    'a field read alone is asked as a part of its record',
    'ops/pickedFrom.ts',
    'onSome: value => [[place, value]],',
    'onSome: () => [[recordAt(name, place), from]],',
  ),
  of(
    'a node made again loses what made it',
    'nodeWalks.ts',
    'if (maker !== undefined) noteMade(next, maker)',
    'void [maker, noteMade]',
  ),
  of(
    'an operation is not asked at its call',
    'operationDefine.ts',
    'storedAsk()?.(',
    'void storedAsk; ((..._: ReadonlyArray<unknown>) => {})(',
    'calls-asked-later',
  ),
  of(
    'a step does not ask the calls it takes',
    'transitionEntries.ts',
    '  refuseCallsApart(node)\n',
    '  void refuseCallsApart\n',
    'calls-asked-later',
  ),
  of(
    'a function does not ask the calls it takes',
    'fnBuild.ts',
    '  for (const node of nodes) refuseCallsApart(node)\n',
    '  void refuseCallsApart\n',
    'calls-asked-later',
  ),
  of(
    'a kept view does not ask the calls it takes',
    'keptMakeFolds.ts',
    '  refuseCallsApart(node)\n',
    '  void refuseCallsApart\n',
    'calls-asked-later',
  ),
  of(
    'a migration does not ask the calls it takes',
    'migrationMake.ts',
    '    refuseCallsApart(node)\n',
    '    void [refuseCallsApart, node]\n',
    'calls-asked-later',
  ),
  of(
    'a keyed list a map gives is the list it reads as',
    'ops/termAst.ts',
    'members.some(member => heldAs(member) !== member)',
    '(false as boolean)',
    'what-leaves-a-term',
  ),
  of(
    'an operation whose argument declares nothing is given what a term reads',
    'placeReading.ts',
    "(destination !== 'reader' || declaresNothing(target))",
    "destination !== 'reader'",
    'what-leaves-a-term',
  ),
  of(
    'a plain term given for another forgets the Schema it was made by',
    'nodePaths.ts',
    'if (maker !== undefined && madeBy(moved) === undefined) noteMade(moved, maker)',
    '',
  ),
]
