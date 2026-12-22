/**
 * #746 mutations: each reader's answer for a fold outside the kernel, the
 * constructor's refusal, the one decision they share, and the wire's fold
 * names.
 */
const tests = ['packages/metakit/test/issue746.test.ts']

const skip = (file: string, find: string, replace: string) => ({
  edits: [{ file, find, replace }],
  tests,
})

export default [
  {
    name: 'evaluation runs the fold it was given',
    ...skip(
      '../src/ops/eval.ts',
      'if (Option.isSome(unknown)) return unknown.value',
      'if (Option.isSome(unknown) && !unknown.value) return unknown.value',
    ),
  },
  {
    name: 'judgement runs the fold it was given',
    ...skip(
      '../src/ops/judge.ts',
      'if (Option.isSome(unknown)) return unknown.value',
      'if (Option.isSome(unknown) && !unknown.value) return unknown.value',
    ),
  },
  {
    name: 'partial evaluation runs the fold it was given',
    ...skip(
      '../src/ops/residualize.ts',
      'if (Option.isSome(unknown)) return Node.Lit({ value: unknown.value })',
      'if (Option.isSome(unknown) && !unknown.value) return Node.Lit({ value: unknown.value })',
    ),
  },
  {
    name: 'the artifact (and so the hash) writes a fold the kernel does not have',
    ...skip(
      '../src/artifactTable.ts',
      'if (Option.isSome(unknown)) {',
      'if (Option.isSome(unknown) && !unknown.value) {',
    ),
  },
  {
    name: 'the node key names a fold the kernel does not have',
    ...skip(
      '../src/nodeKey.ts',
      'if (Option.isSome(unknown)) throw new Error(',
      'if (Option.isSome(unknown) && !unknown.value) throw new Error(',
    ),
  },
  {
    name: 'SQL lowers a fold the kernel does not have',
    ...skip(
      '../src/sqlRelatedRows.ts',
      '    Option.map(Node.unknownFold(rows), refusal => refusal.detail),',
      '    Option.none<string>(),',
    ),
  },
  {
    name: 'the Rows constructor builds a node with a fold the kernel does not have',
    ...skip(
      '../src/nodeTree.ts',
      'if (Option.isSome(unknown)) throw new Error(`[metakit] Node.Rows:',
      'if (Option.isSome(unknown) && !unknown.value) throw new Error(`[metakit] Node.Rows:',
    ),
  },
  {
    name: 'the one decision knows a fold the kernel does not have',
    ...skip(
      '../src/nodeTree.ts',
      'if (known.has(id) && recorded(rows.fold)) return Option.none()',
      "if (id.startsWith('m') || (known.has(id) && recorded(rows.fold))) return Option.none()",
    ),
  },
  {
    name: 'the one decision refuses a fold the kernel has',
    ...skip(
      '../src/nodeTree.ts',
      'if (known.has(id) && recorded(rows.fold)) return Option.none()',
      'if (known.has(id) && id !== "keep" && recorded(rows.fold)) return Option.none()',
    ),
  },
  {
    name: 'the one decision accepts a kernel name with a reading the kernel did not build',
    ...skip(
      '../src/nodeTree.ts',
      'if (known.has(id) && recorded(rows.fold))',
      'if (known.has(id))',
    ),
  },
  {
    name: 'the refusal does not name the fold',
    ...skip(
      '../src/nodeTree.ts',
      'at: `rows.${id}`, detail: `the fold',
      "at: 'rows', detail: `the fold",
    ),
  },
  {
    name: 'the wire names a fold of its own beside the kernel',
    ...skip(
      '../src/artifactSchema.ts',
      'const RowsFoldSchema = Schema.Literals(rowsFolds)',
      "const RowsFoldSchema = Schema.Literals([...rowsFolds, 'map'])",
    ),
  },
]
