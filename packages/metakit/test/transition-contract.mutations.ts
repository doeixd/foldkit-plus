const contractFile = '../src/transitionContract.ts'
const hashFile = '../src/transitionSpecHash.ts'
const tests = ['packages/metakit/test/transition-contract.test.ts']

export default [
  {
    name: 'closed check rejects paths outside allowed roots',
    edits: [
      {
        file: '../src/transitionEntries.ts',
        find: 'const outside = outsideRoots(node, env)',
        replace: 'const outside = Option.none<Node.PathNode>()',
      },
    ],
    tests,
  },
  {
    name: 'declineUnwalkable rejects unwalkable Schemas at contract creation',
    edits: [
      {
        file: contractFile,
        find: 'const problem = unwalkable(schema.ast)',
        replace: 'const problem = Option.none<string>()',
      },
    ],
    tests,
  },
  {
    name: 'duplicate .emits(...) call is refused',
    edits: [
      {
        file: contractFile,
        find: "if (Option.isSome(emitSchemas)) {\n          throw new Error('[metakit] Transition.contract: .emits(...) may only be declared once')",
        replace:
          "if (false) {\n          throw new Error('[metakit] Transition.contract: .emits(...) may only be declared once')",
      },
    ],
    tests,
  },
  {
    name: '.emits(...) after .withHistory(...) is refused',
    edits: [
      {
        file: contractFile,
        find: 'if (histories.length > 0) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'duplicate emit tag in .emits(...) is refused',
    edits: [
      {
        file: contractFile,
        find: 'if (seenTags.has(entry.tag)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'non-Schema argument to .emits(...) is refused with a clear error',
    edits: [
      {
        file: contractFile,
        find: 'if (!Schema.isSchema(schema)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'optional _tag on emit Schema is refused',
    edits: [
      {
        file: contractFile,
        find: 'absenceOf(tagProp.type).forms.omitted ||',
        replace: 'false ||',
      },
    ],
    tests,
  },
  {
    name: 'implement refuses undeclared emit tags when emits are declared',
    edits: [
      {
        file: contractFile,
        find: 'if (schema === undefined) {\n      throw new Error(',
        replace: 'if (false) {\n      throw new Error(',
      },
    ],
    tests,
  },
  {
    name: 'implement refuses missing required emit field',
    edits: [
      {
        file: contractFile,
        find: 'if (!supplied && !absenceOf(prop.type).forms.omitted) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'implement accepts any key when an index signature exists',
    edits: [
      {
        file: contractFile,
        find: 'if (signaturesOf(ast, name).length === 0) {',
        replace: 'if (ast.indexSignatures.length === 0) {',
      },
    ],
    tests: ['packages/metakit/test/declared-emits-index.test.ts'],
  },
  {
    name: 'implement treats a symbol as its string spelling',
    edits: [
      {
        file: contractFile,
        find: "typeof prop.name !== 'symbol' && remaining.delete(name)",
        replace: 'remaining.delete(name)',
      },
    ],
    tests: ['packages/metakit/test/declared-emits-index.test.ts'],
  },
  {
    name: 'implement refuses excess undeclared emit field',
    edits: [
      {
        file: contractFile,
        find: 'if (signaturesOf(ast, name).length === 0) {',
        replace: 'if (false) {',
      },
    ],
    tests: [...tests, 'packages/metakit/test/declared-emits-index.test.ts'],
  },
  {
    name: 'conjoinNodes conjoins all stacked requires clauses',
    edits: [
      {
        file: contractFile,
        find: 'for (let i = 1; i < nodes.length; i++) {',
        replace: 'for (let i = 1; i < 1; i++) {',
      },
    ],
    tests,
  },
  {
    name: 'transitionSpec sorts emit schemas by tag so declaration order does not change hash',
    edits: [
      {
        file: hashFile,
        find: '[...spec.emitSchemas.value].sort((a, b) => byCodeUnits(a.tag, b.tag)),',
        replace: '[...spec.emitSchemas.value],',
      },
    ],
    tests,
  },
  {
    name: 'transitionSpec includes requires clauses in the hashed payload',
    edits: [
      {
        file: hashFile,
        find: 'requires,\n      ensures,',
        replace: 'requires: [],\n      ensures,',
      },
    ],
    tests,
  },
  {
    name: 'transitionSpec includes ensures clauses in the hashed payload',
    edits: [
      {
        file: hashFile,
        find: 'requires,\n      ensures,',
        replace: 'requires,\n      ensures: [],',
      },
    ],
    tests,
  },
  {
    name: 'transitionSpec distinguishes unconstrained emits (null) from explicit none ([])',
    edits: [
      {
        file: hashFile,
        find: 'const emits = Option.isNone(spec.emitSchemas)\n      ? null',
        replace: 'const emits = Option.isNone(spec.emitSchemas)\n      ? []',
      },
    ],
    tests,
  },
]
