/**
 * W4 unmet hash-rule clauses (`docs/semantics.md` §5), broken in turn:
 * `pnpm mutate packages/metakit/test/w4-hash-rules.mutations.ts` checks that a
 * test fails for every one.
 */
const tests = ['packages/metakit/test/w4-hash-rules.test.ts']

export default [
  {
    name: 'a unique symbol not made with Symbol.for silently hashes instead of failing Unhashable',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: "      return key === undefined\n        ? Effect.fail(unidentified('a unique symbol not made with Symbol.for', where, undefined))\n        : keyword(rep, where, walk, { key })",
        replace: "      return keyword(rep, where, walk, { key: key ?? '' })",
      },
    ],
    tests,
  },
  {
    name: 'Symbol.for unique symbols omit their key and collide',
    edits: [
      {
        file: '../src/schemaInterface.ts',
        find: ': keyword(rep, where, walk, { key })',
        replace: ': keyword(rep, where, walk, {})',
      },
    ],
    tests,
  },
  {
    name: 'Text.schema drops its representation identity',
    edits: [
      {
        file: '../src/domain/text.ts',
        find: "    representation: { id: 'metakit/text/noNul', payload: null },",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Text.schema uses the wrong representation identity id',
    edits: [
      {
        file: '../src/domain/text.ts',
        find: "    representation: { id: 'metakit/text/noNul', payload: null },",
        replace: "    representation: { id: 'metakit/text/wrong', payload: null },",
      },
    ],
    tests,
  },
  {
    name: 'Text.wellFormed drops its representation identity',
    edits: [
      {
        file: '../src/domain/wellFormed.ts',
        find: '    representation: { id: WELL_FORMED_ID, payload: null },',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Artifact.evidenceKey omits the ev: prefix',
    edits: [
      {
        file: '../src/artifactEvidence.ts',
        find: '    }).pipe(Effect.map(hash => Option.some(`ev:${hash}` as EvidenceKey)))',
        replace: '    }).pipe(Effect.map(hash => Option.some(hash as unknown as EvidenceKey)))',
      },
    ],
    tests,
  },
  {
    name: 'Artifact.evidenceKey uses the wrong prefix instead of ev:',
    edits: [
      {
        file: '../src/artifactEvidence.ts',
        find: '    }).pipe(Effect.map(hash => Option.some(`ev:${hash}` as EvidenceKey)))',
        replace: '    }).pipe(Effect.map(hash => Option.some(`evidence:${hash}` as EvidenceKey)))',
      },
    ],
    tests,
  },
]
