/**
 * Which terms ask whether a read can tell `Some(null)` from `None`.
 * `pnpm mutate packages/metakit/test/collapsed-absence.mutations.ts`
 */
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/collapsed-absence.test.ts'],
})

export default [
  mutation(
    'an Option of a nullable value is read as any other',
    'collapsedAbsence',
    'if (isNullableOption)',
    'if (false)',
  ),
  mutation(
    'an Option of an Option is read as any other',
    'collapsedAbsence',
    'if (isNestedOption)',
    'if (false)',
  ),
  mutation(
    'a term of a record reads each field without asking',
    'ops/rec',
    'if (declared !== undefined) refuseCollapsed(declared.type, name, caller)',
    '',
  ),
  mutation(
    'a comparison asks only of the value itself',
    'collapsedWithin',
    'parts.push(...partsOf(part))',
    '',
  ),
  mutation(
    'a comparison of two values does not ask',
    'ops/compared',
    'if (Option.isSome(place)) refuseCollapsedWithin(place.value, at)',
    'void place',
  ),
  mutation(
    'a comparison with null asks of what is inside',
    'ops/compared',
    'if (left !== null && right !== null)',
    'if (true)',
  ),
  mutation(
    'membership does not ask',
    'ops/eq',
    'if (Option.isSome(place)) refuseCollapsedWithin(place.value, at)',
    '',
  ),
  mutation(
    'a distinct does not ask',
    'keptMake',
    "if (Option.isSome(place)) refuseCollapsedWithin(place.value, 'Kept.distinct')",
    '',
  ),
  {
    ...mutation(
      'a migration keeps only which form a null has',
      'migrationCarried',
      ' && Option.isNone(collapsedIn(ast)))',
      ')',
    ),
    tests: ['packages/metakit/test/migration-carried-values.test.ts'],
    survives:
      'a value read carries how it was held, so a place that is not marked is stored alike; whether the mark can go is asked after this change',
  },
  mutation(
    'a write asks nothing of the value it passes on',
    'ops/writtenBeside',
    'if (Option.isSome(place)) refusePassedApart(place.value, node, value, at)',
    '',
  ),
  mutation(
    'a migration asks nothing of the value it passes on',
    'migrationMake',
    "refuseStoredApart(toAst, transformNode, transform, 'Migration.make')",
    '',
  ),
  mutation('a branch is not followed', 'ops/passedOn', 'inside(node.then)', ''),
  mutation('the other branch is not followed', 'ops/passedOn', 'inside(node.otherwise)', ''),
  mutation(
    'a record a term made is not known',
    'ops/passedOn',
    '  const from = astOfNode(node, known)\n  if (Option.isSome(from)) refuse',
    '  const from = astOfNode(node, () => undefined)\n  if (Option.isSome(from)) refuse',
  ),
  mutation(
    'a place that says nothing of a part loses nothing',
    'ops/lostApart',
    'if (goes.some(saysNothing))',
    'if (false)',
  ),
  mutation(
    'a place that holds nothing one way is refused',
    'ops/lostApart',
    'return heldTwoWays(to) === undefined ? Option.none() : Option.some({ at: [], why })',
    'return Option.some({ at: [], why })',
  ),
  {
    ...mutation(
      'a place read alike is refused',
      'ops/passedOn',
      '  if (alike && movesAsHeld(inOption(from), place)) return\n  const lost = lostAt(from, place, alike ? undeclaredTwoWays : heldTwoWays)\n',
      '  const lost = lostAt(from, place, heldTwoWays)\n',
    ),
    tests: ['packages/metakit/test/passed-on-parts.test.ts'],
  },
  mutation(
    'the refusal names no way that keeps the value',
    'ops/passedOn',
    ', or, where this place only declares fewer fields, pass the value through a function that takes it by the Schema of this place',
    ', or give a Rec.pick of the other fields',
  ),
  mutation(
    'a member of another tag is asked too',
    'ops/lostApart',
    '.filter(into => !tagsDiffer(member, into))',
    '',
  ),
  mutation(
    'a tag that may be left out tells two members apart',
    'variantTags',
    'if (SchemaAST.isOptional(ast)) return Option.none()',
    '',
  ),
]
