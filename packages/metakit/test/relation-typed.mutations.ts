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
        file: '../src/relation.ts',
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
        file: '../src/relation.ts',
        find: '      if (Option.isSome(byId) && Option.isSome(keyId) && byId.value !== keyId.value) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Relation.withRows keys typed relations by string name instead of Symbol slot',
    edits: [
      {
        file: '../src/relation.ts',
        find: '  const key: PropertyKey = legacyRelations.has(relation)\n    ? Node.relatedSegment(relation.name)\n    : relation.slot',
        replace: '  const key: PropertyKey = Node.relatedSegment(relation.name)',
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
        find: "          otherwise: Node.Lit({ value: fold.id === 'every' }),",
        replace: '          otherwise: Node.Lit({ value: false }),',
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
    name: 'Node.key ignores live relation ref and collides same-name relations',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: '              : ref !== undefined\n                ? `rel#${identityOf(ref)}`',
        replace: '              : false\n                ? `rel#${identityOf(ref!)}`',
      },
    ],
    tests,
  },
  {
    name: 'relatedSlotKey ignores ref.slot and falls back to string segment',
    edits: [
      {
        file: '../src/ops/rows.ts',
        find: '  over.ref !== undefined ? over.ref.slot : Node.relatedSegment(over.id ?? over.relation)',
        replace: '  Node.relatedSegment(over.id ?? over.relation)',
      },
    ],
    tests,
  },
  {
    name: 'SqlStored keys relations by relation.name instead of RelationId (#745)',
    edits: [
      {
        file: '../src/sqlStoredCompile.ts',
        find: '            isTypedRelation(relation)\n              ? Effect.map(relationFingerprint(relation), id => [id, relationTable] as const)\n              : Effect.succeed([relation.name, relationTable] as const),',
        replace: '            Effect.succeed([relation.name, relationTable] as const),',
      },
    ],
    tests,
  },
]
