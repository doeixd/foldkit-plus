/**
 * Mutations proving `soundness-can-review.test.ts` catches every fix from the
 * 2026-12-21 outside reader review of `can.ts` (H1, H2, M1–M3) and the
 * confirming Codex review (2H, 4M):
 *   `pnpm mutate packages/metakit/test/soundness-can-review.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-can-review.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  // Original H1: lookupPartial propagates Stop and Refusal instead of swallowing into Option.none()
  edit(
    'H1-onTheWay: lookupPartial swallows intermediate Stop into Option.none()',
    'ops/partial.ts',
    'if (isStop<unknown>(held)) return Option.some(unreadable(held))',
    'if (isStop<unknown>(held)) return Option.none()',
  ),
  edit(
    'H1-heldAt-mid: lookupPartial swallows intermediate heldAt Refusal into Option.none()',
    'ops/partial.ts',
    '    current = safeHeldAt(current, formAt(forms, at))\n    if (Node.isRefusal(current)) return Option.some(current)',
    '    current = safeHeldAt(current, formAt(forms, at))\n    if (Node.isRefusal(current)) return Option.none()',
  ),
  edit(
    'H1-ownAt: lookupPartial swallows fieldOnce Stop into Option.none()',
    'ops/partial.ts',
    'return isStop<unknown>(read) ? unreadable(read) : read.value',
    'return isStop<unknown>(read) ? undefined : read.value',
  ),
  edit(
    'H1-copyRead: lookupPartial swallows leaf copyRead Stop into Option.none()',
    'ops/partial.ts',
    'if (isStop<unknown>(copy)) return Option.some(unreadable(copy))',
    'if (isStop<unknown>(copy)) return Option.none()',
  ),
  edit(
    'H1-heldAt-leaf: lookupPartial swallows leaf heldAt Refusal into Option.none()',
    'ops/partial.ts',
    '  current = safeHeldAt(current, formAt(forms, segments.length))\n  if (Node.isRefusal(current)) return Option.some(current)',
    '  current = safeHeldAt(current, formAt(forms, segments.length))\n  if (Node.isRefusal(current)) return Option.none()',
  ),
  edit(
    'H1-opaque-judge: judgeNode runs Opaque when a declared read resolves to Refusal',
    'ops/judge.ts',
    `          opaque.reads.value.every(segments =>
            Option.exists(
              lookupPartial(env, segments, Option.none(), false, walk),
              value => !Node.isRefusal(value),
            ),
          )`,
    `          opaque.reads.value.every(segments =>
            Option.isSome(lookupPartial(env, segments, Option.none(), false, walk)),
          )`,
  ),
  edit(
    'H1-opaque-residualize: residualizeNode runs Opaque when a declared read resolves to Refusal',
    'ops/residualize.ts',
    `          opaque.reads.value.every(segments =>
            Option.exists(
              lookupPartial(env, segments, Option.none(), false, reads),
              value => !Node.isRefusal(value),
            ),
          )`,
    `          opaque.reads.value.every(segments =>
            Option.isSome(lookupPartial(env, segments, Option.none(), false, reads)),
          )`,
  ),

  // Original H2 & Confirming M4: Machine.affordances explicitly threads walk (no fresh walk per arm)
  edit(
    'H2-walk: Machine.affordances allocates a fresh walk per client arm',
    'can.ts',
    '    Verdict.match(canWith(transition, partial, checked, walk), {',
    '    Verdict.match(canWith(transition, partial, checked, reading()), {',
  ),
  edit(
    'H2-options: Machine.affordances re-reads options per client arm',
    'can.ts',
    '    Verdict.match(canWith(transition, partial, checked, walk), {',
    '    Verdict.match(canWith(transition, partial, checkReaderOptions(options), walk), {',
  ),

  // Original M1 & Confirming H1/M1: snapshotting foreign tables, entries, and rewritePolicy
  edit(
    'Confirm-H1-foreign-snapshot: snapshotForeignTable skips snapshotting live foreign table',
    'readerOptions.ts',
    '  const frozen: Node.ForeignImplementations = freeze(out)\n  foreignSnapshots.set(frozen, { table: frozen, entries })\n  return { ok: true, value: frozen }',
    '  return { ok: true, value: raw as Node.ForeignImplementations }',
  ),
  edit(
    'Confirm-H1-entry-get: applyForeign accesses live implementation.run via get instead of snapshotted fn',
    'ops/foreignCall.ts',
    'result = apply(resolved.run, resolved.identity, [values, implementations])',
    'result = (resolved.identity as Node.ForeignImplementation).run(values, implementations)',
  ),
  edit(
    'Confirm-H2-opaque-judge: judgeNode passes raw env instead of stableView to Opaque.run',
    'ops/judge.ts',
    '          const value = opaque.run(stableView(env, walk), snapForeign, (body, at) =>\n            evalNode(body, at, snapForeign, walk, stableView),\n          )',
    '          const value = opaque.run(env, snapForeign, (body, at) =>\n            evalNode(body, at, snapForeign, walk, stableView),\n          )',
  ),
  edit(
    'Confirm-H2-opaque-residualize: residualizeNode passes raw env instead of stableView to Opaque.run',
    'ops/residualize.ts',
    '          const value = opaque.run(stableView(env, reads), snapForeign, (body, at) =>\n            evalNode(body, at, snapForeign, reads, stableView),\n          )',
    '          const value = opaque.run(env, snapForeign, (body, at) =>\n            evalNode(body, at, snapForeign, reads, stableView),\n          )',
  ),
  edit(
    'Confirm-H2-opaque-eval: exprRead evalResult skips stableView for Opaque',
    'exprRead.ts',
    '  const value = evalNode(expr.node, env, safeForeign(options), reading(), stableView)\n  return Node.isRefusal(value) ? Result.fail(value) : Result.succeed(value as A | null)',
    '  const value = evalNode(expr.node, env, safeForeign(options), reading())\n  return Node.isRefusal(value) ? Result.fail(value) : Result.succeed(value as A | null)',
  ),
  edit(
    'M1-policy-getter: readRewritePolicyOption invokes getter on options.rewritePolicy',
    'readerOptions.ts',
    '  const rewritePolicy = readRewritePolicyOption(options)\n  if (!rewritePolicy.ok) {',
    '  const rewritePolicy = { ok: true as const, value: (options as { readonly rewritePolicy?: SnapshotRewritePolicy } | undefined)?.rewritePolicy }\n  if (!rewritePolicy.ok) {',
  ),
  edit(
    'M1-policy-class: snapshotRewritePolicy accepts non-plain class instance',
    'readerOptions.ts',
    "  const kind = protoKind(raw)\n  if (kind !== 'plain') return { ok: false, reason: kind === 'threw' ? 'threw' : 'invalid' }\n  const a = ownMethod(raw, 'applies', false)",
    "  const kind = protoKind(raw)\n  if (kind === 'threw') return { ok: false, reason: 'threw' }\n  const a = ownMethod(raw, 'applies', false)",
  ),
  edit(
    'M1-policy-snapshot: snapshotRewritePolicy returns live raw policy instead of frozen snapshot',
    'readerOptions.ts',
    '  freeze(built)\n  policySnapshots.set(built, built)\n  return { ok: true, value: built }',
    '  return { ok: true, value: raw as SnapshotRewritePolicy }',
  ),
  edit(
    'M1-intent-snapshot: Machine.intent re-reads options on every .can() call',
    'can.ts',
    '    can: partial => canWith(transition, partial, checked),',
    '    can: partial => canWith(transition, partial, checkReaderOptions(options)),',
  ),
  edit(
    'M1-foreign-entry-getter: resolveRawEntry accepts getter on mismatch',
    'readerOptions.ts',
    "  if (mm.state === 'threw' || mm.state === 'invalid') return undefined",
    "  if (mm.state === 'threw') return undefined",
  ),
  edit(
    'M1-mismatch-catch: applyForeign runs mismatch outside try/catch',
    'ops/foreignCall.ts',
    `  let rawMismatch: unknown
  try {
    rawMismatch =
      resolved.mismatch !== undefined
        ? apply(resolved.mismatch, resolved.identity, [op])
        : plainMismatch(resolved.identity, op)
  } catch (error) {
    return Node.failed(op, error)
  }`,
    `  const rawMismatch: unknown =
    resolved.mismatch !== undefined
      ? apply(resolved.mismatch, resolved.identity, [op])
      : plainMismatch(resolved.identity, op)`,
  ),
  edit(
    'M1-mismatch-receiver: applyForeign calls mismatch without preserving implementation receiver',
    'ops/foreignCall.ts',
    '        ? apply(resolved.mismatch, resolved.identity, [op])',
    '        ? apply(resolved.mismatch, undefined, [op])',
  ),
  edit(
    'M1-mismatch-option: applyForeign trusts non-Option mismatch return',
    'ops/foreignCall.ts',
    '  if (!mismatch.ok) return Node.unsupported(op)',
    '  if (false) return Node.unsupported(op)',
  ),

  // Confirming M2: throwing prototype traps, revoked proxies, and class instance own accessors
  edit(
    'Confirm-M2-onTheWay: safeOnTheWay does not catch throwing prototype traps',
    'ops/eval.ts',
    `export const safeOnTheWay = (value: unknown, reads: Copying): unknown => {
  try {
    return onTheWay(value, reads)
  } catch {
    return throwingStop()
  }
}`,
    `export const safeOnTheWay = (value: unknown, reads: Copying): unknown => onTheWay(value, reads)`,
  ),
  edit(
    'Confirm-M2-listRead: safeListRead does not catch throwing prototype traps',
    'ops/eval.ts',
    `const safeListRead = (value: unknown, reads: Copying): unknown => {
  try {
    return listRead(value, reads)
  } catch {
    return throwingStop()
  }
}`,
    `const safeListRead = (value: unknown, reads: Copying): unknown => listRead(value, reads)`,
  ),
  edit(
    'Confirm-M2-leaf-accessor: checkLeafReadable skips own accessor check on non-plain leaf',
    'ops/eval.ts',
    `      if (descriptor !== undefined && !hasOwn(descriptor, 'value')) {
        return unreadable(new Stop([], undefined))
      }`,
    '',
  ),
  edit(
    'Confirm-M2-class-struct: classInstanceWhole treats empty class instance as whole plain Struct',
    'ops/partial.ts',
    '  if (Option.isSome(ast) && members.length > 0 && !members.some(isOpaqueMember)) return false',
    '',
  ),

  // Confirming M3: explainWith & refusalGuard read-once, no has trap, no inherited input
  edit(
    'Confirm-M3-explain-walk: explainWith allocates separate walks for verdict and parts',
    'guardExplain.ts',
    '      settlerOf(opts, walk),\n      Option.none(),\n      Option.some(roots),',
    '      settlerOf(opts, reading()),\n      Option.none(),\n      Option.some(roots),',
  ),
  edit(
    'Confirm-M3-refusal-input: refusalGuard reads partial.input directly without snapshotForAdmit',
    'guardExplain.ts',
    '      const inputSnap = snapshotForAdmit(inputRead.value, walk, effectOption)',
    '      const inputSnap = inputRead.value',
  ),
  edit(
    'Confirm-M3-refusal-root: refusalGuard skips rootReadable guard on hostile partial root',
    'guardExplain.ts',
    "    if (!rootReadable(partial, walk)) return emptyRefusal('refused')",
    '',
  ),

  // Original M2: migrationRun and historyMigrate reject non-object foreign
  edit(
    'M2-nonobject-foreign: readForeignOption accepts null or primitive foreign',
    'readerOptions.ts',
    "  return isObj(read.value) ? snapshotForeignTable(read.value) : { ok: false, reason: 'invalid' }",
    '  return isObj(read.value) ? snapshotForeignTable(read.value) : { ok: true, value: undefined }',
  ),

  // Original M3: null/non-object partial root returns Unknown while bound null still resolves to null
  edit(
    'M3-null-root: lookupPartial lets null root fabricate null for state.<field>',
    'ops/partial.ts',
    "  if (!bound && segments.length > 0 && (partial === null || typeof partial !== 'object')) {\n    return Option.none()\n  }",
    '',
  ),
  edit(
    'M3-bound-null: lookupPartial rejects bound null element as missing',
    'ops/partial.ts',
    "  if (!bound && segments.length > 0 && (partial === null || typeof partial !== 'object')) {",
    "  if (segments.length > 0 && (partial === null || typeof partial !== 'object')) {",
  ),
]
