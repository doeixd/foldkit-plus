/**
 * Mutation specification for Highs H7 and H8 of the third expression soundness
 * pass (`docs/design/metakit/probes/soundness-expr3-2026-12-06.md`).
 *
 * Run in one command:
 *   pnpm mutate packages/metakit/test/soundness-expr3-abstract.mutations.ts
 */
const tests = ['packages/metakit/test/soundness-expr3-abstract.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  // H7: Rows(count, Related) and non-list Rows(count, List) are not guaranteed valued
  mutation(
    'H7: hasValue treats Rows(count, Related) as valued without checking RowsOver.List',
    'abstract/values.ts',
    `    Rows: rows =>
      rows.fold.id === 'count' &&
      Node.RowsOver.$is('List')(rows.over) &&
      isListNode(this, rows.over.list) &&
      this.hasValue(rows.over.list) &&
      Option.match(rows.where, { onNone: () => true, onSome: refusesNothing }),`,
    `    Rows: rows =>
      rows.fold.id === 'count' &&
      this.hasValue(Node.rowsSource(rows.over)) &&
      Option.match(rows.where, { onNone: () => true, onSome: refusesNothing }),`,
  ),
  mutation(
    'H7: hasValue skips isListNode on Rows(count, List)',
    'abstract/values.ts',
    `      Node.RowsOver.$is('List')(rows.over) &&
      isListNode(this, rows.over.list) &&`,
    `      Node.RowsOver.$is('List')(rows.over) &&`,
  ),
  // H8: operand-kind checks in hasValue, notRefused, decide, and unabsorbed
  mutation(
    'H8: hasValue skips row.operandsFit check',
    'abstract/values.ts',
    `      if (row.operandsFit !== undefined && !row.operandsFit(call.args, this)) return false`,
    `      if (false && row.operandsFit !== undefined && !row.operandsFit(call.args, this)) return false`,
  ),
  mutation(
    'H8: notRefused skips row.operandsFit check',
    'abstract/values.ts',
    `    (row.operandsFit === undefined || row.operandsFit(node.args, this))`,
    `    true`,
  ),
  mutation(
    'H8: decide skips row.operandsFit check',
    'abstract/entail.ts',
    `          if (row.operandsFit !== undefined && !row.operandsFit(call.args, this)) {
            return undecided('refused', 'an operand may have the wrong kind', call.op.id)
          }`,
    `          if (false && row.operandsFit !== undefined && !row.operandsFit(call.args, this)) {
            return undecided('refused', 'an operand may have the wrong kind', call.op.id)
          }`,
  ),
  mutation(
    'H8: setBinary omits compatibleScalarLists check',
    'abstract/opsRows.ts',
    `  operandsFit: ([a, b], state) => compatibleScalarLists(state, a!, b!),`,
    `  operandsFit: () => true,`,
  ),
]
