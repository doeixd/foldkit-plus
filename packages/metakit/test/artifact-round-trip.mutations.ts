/**
 * Interpreter/Pairs soundness pass 2026-12-11, Highs 7-16, each fix undone in
 * turn: `pnpm mutate packages/metakit/test/artifact-round-trip.mutations.ts`.
 */
const tests = ['packages/metakit/test/artifact-round-trip.test.ts']
const kinds = '../src/artifactKinds.ts'
const decode = '../src/artifactDecode.ts'
const result = '../src/artifactResult.ts'
const bundleDecode = '../src/bundleDecode.ts'
const slots = '../src/bundleSlots.ts'
const make = '../src/transitionMake.ts'

export default [
  {
    name: 'H7: a path resolves to the declaration it stores, not the list it reads',
    edits: [
      {
        file: '../src/artifactClaims.ts',
        find: 'read: Option.map(wideRaw, readerAst),',
        replace: 'read: wideRaw,',
      },
    ],
    tests,
  },
  {
    name: 'H8: a field two variants declare alike resolves to a union of the two',
    edits: [
      {
        file: kinds,
        find: 'resolveRawSegments(oneOfAsts(hits), rest)',
        replace: 'resolveRawSegments(new SchemaAST.Union(hits), rest)',
      },
    ],
    tests,
  },
  {
    name: 'H10: an index segment resolves to nothing',
    edits: [
      {
        file: kinds,
        find: '  if (SchemaAST.isArrays(unwrapped)) {\n    if (!ARRAY_INDEX.test(segment))',
        replace:
          '  if (SchemaAST.isArrays(unwrapped) && false) {\n    if (!ARRAY_INDEX.test(segment))',
      },
    ],
    tests,
  },
  {
    name: "H11: a path written with no Schema is given the receiver's",
    edits: [
      {
        file: decode,
        find: '            if (read === null) {',
        replace: '            if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'H9: a fold finds the element Schema only of a list a path reads',
    edits: [
      {
        file: decode,
        find: 'const knownList = listAstOf(source, receiverRead)',
        replace: "const knownList = Node.$is('Path')(source) ? source.ast : Option.none()",
      },
    ],
    tests,
  },
  {
    name: 'H12: the decoded value is not checked against the result Schema',
    edits: [
      {
        file: decode,
        find: 'if (!fitsResult(decodedNode, options.result.ast, receiverRead)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'H12: a literal is taken to fit any result',
    edits: [
      {
        file: result,
        find: 'Lit: ({ value }) => (value === null && allowNull) || valueFits(value, target) === true,',
        replace: 'Lit: () => true,',
      },
    ],
    tests,
  },
  {
    name: "H12: a path's Schema is taken to fit any result",
    edits: [
      {
        file: result,
        find: 'Option.exists(readOf(path), source => astFits(source, target, allowNull))',
        replace: 'Option.exists(readOf(path), () => true)',
      },
    ],
    tests,
  },
  {
    name: 'H13: a contract of null passes as a path read of null does',
    edits: [
      {
        file: '../src/artifactClaims.ts',
        find: 'if (candidates.some(Option.isSome)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'H14: two writes to one target are taken',
    edits: [
      {
        file: '../src/bundleCheck.ts',
        find: 'const targets = writeTargetsProblem(bundle.writes.map(write => write.target))',
        replace: 'const targets = Option.none<string>()',
      },
    ],
    tests,
  },
  {
    name: "H15: an emit's field names are not checked",
    edits: [
      {
        file: '../src/bundleCheck.ts',
        find: 'const fields = emitFieldsProblem(emit.fields.map(([name]) => name))',
        replace: 'const fields = Option.none<string>()',
      },
    ],
    tests,
  },
  {
    name: 'H15: a field named twice is taken',
    edits: [
      {
        file: make,
        find: 'const twice = names.find((name, i) => names.indexOf(name) !== i)',
        replace: 'const twice = undefined',
      },
    ],
    tests,
  },
  {
    name: "H16: a write's value is not checked against its slot's kind",
    edits: [
      {
        file: slots,
        find: '      if (Option.isSome(wrong)) return refuse(wrong.value)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H16: the guard and emit conditions are not checked to be predicates',
    edits: [
      {
        file: bundleDecode,
        find: 'const refusals = [...checked.refusals, ...writeRefusals, ...predicateRefusals(root, terms)]',
        replace: 'const refusals = [...checked.refusals, ...writeRefusals]',
      },
    ],
    tests,
  },
]
