/**
 * Mutations for the composition shapes (W12 item 69 phase 0b): each undoes
 * one of the fixes a crossing of the table came from, and a row of
 * `composition-law.test.ts` must fail on it.
 * `pnpm mutate packages/metakit/test/composition-law.mutations.ts`.
 */
const tests = ['packages/metakit/test/composition-law.test.ts']

export default [
  {
    // ce7be63ef, Build 7: the observed write's composite key is matched decoded.
    name: 'deltasFromObserved matches a keyed-field write by the decoded composite key',
    edits: [
      {
        file: '../src/keptDelta.ts',
        find: 'const key = resolveObservedKey(write.key.value, structured)',
        replace: 'const key = normalizeKey(write.key.value)',
      },
    ],
    tests,
  },
  {
    // 820527c64's check, Build 12: a redacted input may flow into a plain place.
    name: 'Migration.keep lets a redacted input flow into a plain target',
    edits: [
      {
        file: '../src/migrationMachine.ts',
        find: `    if (!isRedactedTarget(toAst, targetPath)) {`,
        replace: `    if (false && !isRedactedTarget(toAst, targetPath)) {`,
      },
    ],
    tests,
  },
  {
    // 88df18fd1, Build 12: a segment with a redacted step is not folded before the checkpoint.
    name: 'Journal.verify skips folding a partial segment before its checkpoint',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `          if (skipped.redacted > 0 || skipped.tainted > 0) {`,
        replace: `          if (false && (skipped.redacted > 0 || skipped.tainted > 0)) {`,
      },
    ],
    tests,
  },
  {
    // 28f84197c, Build 2: Expr.when passes on no record Schema, so Rec.with cannot be defined.
    name: 'Expr.when passes on no record carrier',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: '    [cond, branches.then, branches.else],',
        replace: '    [],',
      },
    ],
    tests,
  },
  {
    // bdbcf0663, Build 13: the step copies a DateTime.Utc as a plain object.
    name: 'the state copy skips its DateTime.Utc dispatch',
    edits: [
      {
        file: '../src/stateCopyForms.ts',
        find: `    if (proto !== null && priorAt(proto, dateTimeId) !== undefined)
      return dateTimeAt(nodes, value, proto, state)`,
        replace: `    if (false && proto !== null && priorAt(proto, dateTimeId) !== undefined)
      return dateTimeAt(nodes, value, proto, state)`,
      },
    ],
    tests,
  },
  {
    // Machine.each's definition-time refusal of a structured key, by Path.
    name: 'Machine.each by Path takes a structured Key.by key',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: `  if (keyDeclarationOfNode(list.node)?.structured !== undefined) {`,
        replace: `  if (false && keyDeclarationOfNode(list.node)?.structured !== undefined) {`,
      },
    ],
    tests,
  },
]
