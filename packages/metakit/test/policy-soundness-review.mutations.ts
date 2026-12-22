const tests = ['packages/metakit/test/policy-soundness-review.test.ts']

export default [
  {
    name: 'H1: unordered skips Option/nullable container unwrapping',
    edits: [
      {
        file: '../src/abstract/unordered.ts',
        find: '  const numberMember = leaf.present.find(SchemaAST.isNumber)',
        replace: '  const numberMember = SchemaAST.isNumber(current) ? current : undefined',
      },
    ],
    tests,
  },
  {
    name: 'H1: policyChecks uses raw rules instead of rulesUnder (without unordered fallback)',
    edits: [
      {
        file: '../src/policyChecks.ts',
        find: "import type * as Node from './node.js'",
        replace:
          "import { refinementsOf } from './exprRules.js'\nimport * as Node from './node.js'",
      },
      {
        file: '../src/policyChecks.ts',
        find: '  slices.flatMap(([prefix, schema]) => rulesUnder(schema, prefix))',
        replace:
          '  slices.flatMap(([prefix, schema]) => refinementsOf(schema).map(rule => Node.inSlice(rule.expr.node, prefix)))',
      },
      {
        file: '../src/abstract/unordered.ts',
        find: '  const numberMember = leaf.present.find(SchemaAST.isNumber)',
        replace: '  const numberMember = SchemaAST.isNumber(current) ? current : undefined',
      },
    ],
    tests,
  },
  {
    name: 'H2: readsSlice ignores undeclared-reads Opaque',
    edits: [
      {
        file: '../src/policyMake.ts',
        find: `      Opaque: o =>
        Option.isNone(o.reads) ||
        (slice === 'next' && onNextOpaques.has(o)) ||
        o.reads.value.some(segs => segs[0] === slice),`,
        replace: `      Opaque: o =>
        (slice === 'next' && onNextOpaques.has(o)) ||
        Option.exists(o.reads, list => list.some(segs => segs[0] === slice)),`,
      },
    ],
    tests,
  },
  {
    name: 'H3: sameAst skips check content comparison',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: '  if (!sameChecks(a.checks, b.checks, seen)) return false',
        replace: '  if ((a.checks?.length ?? 0) !== (b.checks?.length ?? 0)) return false',
      },
    ],
    tests,
  },
  {
    name: 'H3: sameAst skips Declaration typeParameters comparison',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: '    if (!a.typeParameters.every((t, i) => sameAst(t, b.typeParameters[i]!, seen))) return false',
        replace: '    if (a.typeParameters.length < 0) return false',
      },
    ],
    tests,
  },
  {
    name: 'H4: substituteNext drops writes on bare next read',
    edits: [
      {
        file: '../src/policyMake.ts',
        find: `      if (field === undefined) {
        if (activeWrites.length > 0) {`,
        replace: `      if (field === undefined) {
        if (false && activeWrites.length > 0) {`,
      },
    ],
    tests,
  },
  {
    name: 'M1: policyChecks unconditionally includes inputSchema',
    edits: [
      {
        file: '../src/policyChecks.ts',
        find: `  if (policy.inputSchema !== undefined && nodes.some(node => readsSlice(node, 'input'))) {`,
        replace: `  if (policy.inputSchema !== undefined) {`,
      },
    ],
    tests,
  },
  {
    name: 'M1: prove/policy unconditionally includes inputSchema',
    edits: [
      {
        file: '../src/prove/policy.ts',
        find: `  if (pol.inputSchema !== undefined && nodes.some(node => readsSlice(node, 'input'))) {`,
        replace: `  if (pol.inputSchema !== undefined) {`,
      },
    ],
    tests,
  },
]
