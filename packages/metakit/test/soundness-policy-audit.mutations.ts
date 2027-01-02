/**
 * Mutations of the policy fixes of W12 item 80(d):
 *   `pnpm mutate packages/metakit/test/soundness-policy-audit.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-policy-audit.test.ts']

export default [
  {
    name: 'A1: compose builds the always table on an ordinary object',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: `  const rawAlways: Record<string, Node.Node> = Object.create(null)
  for (const [k, expr] of Object.entries(a.always))`,
        replace: `  const rawAlways: Record<string, Node.Node> = {}
  for (const [k, expr] of Object.entries(a.always))`,
      },
    ],
    tests,
  },
  {
    name: 'A1: restrict builds the always table on an ordinary object',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: `  const rawAlways: Record<string, Node.Node> = Object.create(null)
  for (const [k, expr] of Object.entries(policy.always))`,
        replace: `  const rawAlways: Record<string, Node.Node> = {}
  for (const [k, expr] of Object.entries(policy.always))`,
      },
    ],
    tests,
  },
  {
    name: 'A1: compose builds the rule table on an ordinary object',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: `  const rawRules: Record<string, Node.Node> = Object.create(null)
  for (const [k, node] of Object.entries(rawA))`,
        replace: `  const rawRules: Record<string, Node.Node> = {}
  for (const [k, node] of Object.entries(rawA))`,
      },
    ],
    tests,
  },
  {
    name: 'A1: the policy tables themselves are ordinary objects',
    edits: [
      {
        file: '../src/policyMake.ts',
        find: `const nullMap = <V>(): Record<string, V> => Object.create(null)`,
        replace: `const nullMap = <V>(): Record<string, V> => ({})`,
      },
    ],
    tests,
  },
  {
    name: 'A1: restrict drops the bound on a rule already restricted',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: `        ? Node.Call({ op: andOp, args: [rawAlways[k]!, Path.nodeOf(expr)] })`,
        replace: `        ? Path.nodeOf(expr)`,
      },
    ],
    tests,
  },
  {
    name: 'A3: restrict looks an extra rule up through the prototype',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: `    const extra = extraNodes.get(k)`,
        replace: `    const inherited = extraRules[k]
    const extra = inherited === undefined ? undefined : Path.nodeOf(inherited)`,
      },
    ],
    tests,
  },
  {
    name: 'A3: restrict builds the rule table on an ordinary object',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: `  const rawRules: Record<string, Node.Node> = Object.create(null)
  for (const k of keptNames)`,
        replace: `  const rawRules: Record<string, Node.Node> = {}
  for (const k of keptNames)`,
      },
    ],
    tests,
  },
  {
    name: 'A3: restrict reads its config twice',
    edits: [
      {
        file: '../src/policyCompose.ts',
        find: `  if (always !== undefined) {`,
        replace: `  if (config.always !== undefined && always !== undefined) {`,
      },
    ],
    tests,
  },
  {
    name: 'C1: a rule wrapper stays writable',
    edits: [
      {
        file: '../src/termPrototype.ts',
        find: "return made('term', term as Expr<Env, A> & Own)",
        replace: "return made('term', term as Expr<Env, A> & Own, {})",
      },
    ],
    tests,
  },
  {
    name: 'C1: a term is frozen and nothing it holds',
    edits: [
      {
        file: '../src/schemaFreeze.ts',
        find: `  walkAll(node, TERM)
  return node`,
        replace: `  freeze(node)
  return node`,
      },
    ],
    tests,
  },
  {
    name: 'C1: what tells a check apart stays writable',
    edits: [{ file: '../src/schemaFreeze.ts', find: "  'representation',\n", replace: '' }],
    tests,
  },
  {
    name: 'C1: what a term holds in an Option stays writable',
    edits: [
      {
        file: '../src/schemaFreeze.ts',
        find: `  protoOf(Option.some(null)),
`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'C1: the type side of a Schema a term carries stays writable',
    edits: [
      {
        file: '../src/schemaFreeze.ts',
        find: `    walk(SchemaAST.toType(node), PART, where, walked)
`,
        replace: ``,
      },
    ],
    tests,
  },
  {
    name: 'C1: the policy stays writable',
    edits: [
      {
        file: '../src/policyMake.ts',
        find: `  const pol = Object.freeze(`,
        replace: `  const pol = (<A>(value: A) => value)(`,
      },
    ],
    tests,
  },
]
