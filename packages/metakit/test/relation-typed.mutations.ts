/**
 * Mutations proving `relation-typed.test.ts` catches regressions in two-ended
 * `Relation.define`, Symbol slot isolation, `Node.key`, `Relation.inverse`,
 * `Relation.over`, and `#745` stored-SQL cache isolation:
 *   `pnpm mutate packages/metakit/test/relation-typed.mutations.ts`
 */
const tests = ['packages/metakit/test/relation-typed.test.ts']

export default [
  {
    name: 'Relation.define skips scalar kind compatibility check',
    edits: [
      {
        file: '../src/relationCheck.ts',
        find: '    if (byKind !== undefined && keyKind !== undefined && byKind !== keyKind) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Relation.define skips Id brand entity compatibility check',
    edits: [
      {
        file: '../src/relationCheck.ts',
        find: '      if (Option.isSome(byId) && Option.isSome(keyId) && byId.value !== keyId.value)',
        replace: '      if (false)',
      },
    ],
    tests,
  },
  {
    name: 'Relation.withRows keys typed relations by string name instead of Symbol slot',
    edits: [
      {
        file: '../src/foldMade.ts',
        find: '[relation.slot]: { rows, whole }',
        replace: '[relatedSegment(relation.name)]: { rows, whole }',
      },
    ],
    tests,
  },
  {
    name: 'Relation.inverse does not memoize involution',
    edits: [
      {
        file: '../src/relation.ts',
        find: '    const cached = inverses.get(relation)\n    if (cached !== undefined) return cached as Relation<From, To>',
        replace:
          '    const cached = undefined\n    if (cached !== undefined) return cached as Relation<From, To>',
      },
    ],
    tests,
  },
  {
    name: 'Relation.over matches null parent keys to null foreign keys',
    edits: [
      {
        file: '../src/relation.ts',
        find: '    return call(andOp, keyPresent, keyEqual)',
        replace: '    return keyEqual',
      },
    ],
    tests,
  },
  {
    name: 'Relation.over treats unrelated rows as failing every',
    edits: [
      {
        file: '../src/relation.ts',
        find: "        otherwise: Node.Lit({ value: fold.id === 'every' }),",
        replace: '        otherwise: Node.Lit({ value: false }),',
      },
    ],
    tests,
  },
  {
    name: 'Relation.over drops null-strictness guard on null parent row',
    edits: [
      {
        file: '../src/relation.ts',
        find: '  return Node.If({\n    cond: Node.Call({ op: isNullOp, args: [of] }),\n    then: Node.Lit({ value: null }),\n    otherwise: rowsNode,\n  })',
        replace: '  return rowsNode',
      },
    ],
    tests,
  },
  {
    name: 'Node.key names a relation by its name and collides same-name relations',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: '"rel#${identityOf(relation)}"',
        replace: '"rel#${relation.name}"',
      },
    ],
    tests,
  },
  {
    name: 'a relation is found by a symbol its name gives',
    edits: [
      {
        file: '../src/relationSlots.ts',
        find: 'const slot = freshSymbol(name)',
        replace: 'const slot = Symbol.for(name)',
      },
    ],
    tests,
  },
  {
    name: 'SqlStored keys relations by relation.name instead of RelationId (#745)',
    edits: [
      {
        file: '../src/sqlStoredCompile.ts',
        find: '          isTypedRelation(relation)\n            ? Effect.map(relationFingerprint(relation), id => [id, relationTable] as const)\n            : Effect.succeed([relation.name, relationTable] as const),',
        replace: '          Effect.succeed([relation.name, relationTable] as const),',
      },
    ],
    tests,
  },
]
