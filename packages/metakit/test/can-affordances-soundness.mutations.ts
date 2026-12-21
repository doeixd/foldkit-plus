/**
 * Mutations for the `Transition.can`, `Machine.affordances`, and `Machine.intent`
 * soundness fixes (H1a, H1b, H2a–c, H3, M1):
 *   `pnpm mutate packages/metakit/test/can-affordances-soundness.mutations.ts`
 */
const tests = ['packages/metakit/test/can-affordances-soundness.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  edit(
    'H1a: eachGuardFold.judge coerces non-boolean pinned row guard through boolean comparison',
    'machineEachFold.ts',
    `                  if (Option.isNone(found)) return heldList.whole ? reader.value(false) : kept()
                  const judged = reader.judge(where.then, withEach(outer, found.value, rows.binder))
                  const known = reader.known(judged)
                  return Option.isSome(known) ? reader.value(known.value) : kept()`,
    `                  if (Option.isNone(found)) return heldList.whole ? reader.value(false) : kept()
                  const judged = reader.judge(where.then, withEach(outer, found.value, rows.binder))
                  const known = reader.known(judged)
                  return Option.isSome(known) ? reader.value(known.value === true) : kept()`,
  ),
  edit(
    'H1b-dup: eachGuardFold.judge drops duplicate-key refusal on plain arrays',
    'machineEachFold.ts',
    'return reader.value(duplicateKeyRefusal(element, keyField))',
    'continue',
  ),
  edit(
    'H1b-refusal: eachGuardFold.judge drops sibling-row key refusal on plain arrays',
    'machineEachFold.ts',
    'if (matchRefusal !== undefined) return reader.value(matchRefusal)',
    '',
  ),
  edit(
    'H2a: isWhole skips Redacted values',
    'ops/partial.ts',
    'if (Redacted.isRedacted(value)) return isWhole(Redacted.value(value), redactedInnerAst(ast), open)',
    'if (Redacted.isRedacted(value)) return true',
  ),
  edit(
    'H2b: isWhole skips Schema.Class / non-plain object checks',
    'ops/partial.ts',
    'if (!isPlainObject(value)) return classInstanceWhole(value, ast, open)',
    'if (!isPlainObject(value)) return true',
  ),
  edit(
    'H2c: isWhole skips Map entries',
    'ops/partial.ts',
    'if (value instanceof Map) {',
    'if (value instanceof Map) return true\n  if (false) {',
  ),
  edit(
    'H3-affordances: Machine.affordances does not filter out internal/answer arms',
    'can.ts',
    'if (!isClientArm(transition)) continue',
    '',
  ),
  edit(
    'H3-intent: Machine.intent does not guard against internal/answer arms',
    'can.ts',
    'if (!isClientArm(arm)) {',
    'if (false) {',
  ),
  edit(
    'M1-can: Transition.can reads options.foreign directly instead of via readForeignOption',
    'copyWalk.ts',
    '  const foreign = readForeignOption(options)\n  if (!foreign.ok) {',
    '  const foreign = { ok: true as const, value: (options as { readonly foreign?: ForeignImplementations } | undefined)?.foreign }\n  if (!foreign.ok) {',
  ),
  edit(
    'M1-applyForeign: applyForeign skips null guard before Object.hasOwn',
    'ops/foreignCall.ts',
    'const implementation = foreignEntry(implementations, name)',
    'const implementation = Object.hasOwn(implementations, name) ? implementations[name] : undefined',
  ),
]
