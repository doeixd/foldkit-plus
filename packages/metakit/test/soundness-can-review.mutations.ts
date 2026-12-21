/**
 * Mutations proving `soundness-can-review.test.ts` catches every fix from the
 * 2026-12-21 outside reader review of `can.ts` (H1, H2, M1–M3):
 *   `pnpm mutate packages/metakit/test/soundness-can-review.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-can-review.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  // H1: lookupPartial propagates Stop and Refusal instead of swallowing into Option.none()
  edit(
    'H1-onTheWay: lookupPartial swallows intermediate Stop into Option.none()',
    'ops/partial.ts',
    'if (isStop<unknown>(held)) return Option.some(unreadable(held))',
    'if (isStop<unknown>(held)) return Option.none()',
  ),
  edit(
    'H1-heldAt-mid: lookupPartial swallows intermediate heldAt Refusal into Option.none()',
    'ops/partial.ts',
    '    current = heldAt(current, formAt(forms, at))\n    if (Node.isRefusal(current)) return Option.some(current)',
    '    current = heldAt(current, formAt(forms, at))\n    if (Node.isRefusal(current)) return Option.none()',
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
    '  current = heldAt(current, formAt(forms, segments.length))\n  if (Node.isRefusal(current)) return Option.some(current)',
    '  current = heldAt(current, formAt(forms, segments.length))\n  if (Node.isRefusal(current)) return Option.none()',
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

  // H2: Machine.affordances shares one walk and resolves options once across all client arms
  edit(
    'H2-walk: Machine.affordances allocates a fresh walk per client arm',
    'copyWalk.ts',
    'export const activeReading = (): Copying => activeRead ?? reading()',
    'export const activeReading = (): Copying => reading()',
  ),
  edit(
    'H2-options: Machine.affordances re-reads options per client arm',
    'can.ts',
    'Verdict.match(canWith(transition, partial, checked), {',
    'Verdict.match(canWith(transition, partial, checkReaderOptions(options)), {',
  ),

  // M1: rewritePolicy validation, intent snapshotting, and safe foreign[name] lookup
  edit(
    'M1-policy-getter: readRewritePolicyOption invokes getter on options.rewritePolicy',
    'copyWalk.ts',
    '  const rewritePolicy = readRewritePolicyOption(options)\n  if (!rewritePolicy.ok) {',
    '  const rewritePolicy = { ok: true as const, value: (options as { readonly rewritePolicy?: ForeignRewritePolicy } | undefined)?.rewritePolicy }\n  if (!rewritePolicy.ok) {',
  ),
  edit(
    'M1-policy-shape: isValidRewritePolicy skips member function check',
    'copyWalk.ts',
    "  ownFn(value, 'applies', false) &&\n  ownFn(value, 'rewrite', false) &&\n  ownFn(value, 'callCannotRefuse', false) &&",
    '  true &&',
  ),
  edit(
    'M1-intent-snapshot: Machine.intent re-reads options on every .can() call',
    'can.ts',
    '    can: partial => canWith(transition, partial, checked),',
    '    can: partial => canWith(transition, partial, checkReaderOptions(options)),',
  ),
  edit(
    'M1-foreign-entry: foreignEntry invokes getter on implementations[name]',
    'copyWalk.ts',
    "  if (descriptor === undefined || !hasOwn(descriptor, 'value')) return undefined\n  const value: unknown = descriptor.value",
    '  if (descriptor === undefined) return undefined\n  const value: unknown = (implementations as Record<string, unknown>)[name]',
  ),
  edit(
    'M1-foreign-mismatch: applyForeign invokes getter on implementation.mismatch',
    'ops/foreignCall.ts',
    "    if (!hasOwn(mismatchDescriptor, 'value')) return Node.unsupported(op)",
    '    if (false) return Node.unsupported(op)',
  ),

  // M2: migrationRun and historyMigrate use readForeignOption (rejecting null / primitive foreign)
  edit(
    'M2-nonobject-foreign: readForeignOption accepts null or primitive foreign',
    'copyWalk.ts',
    "  return read.value !== null && typeof read.value === 'object'\n    ? { ok: true, value: read.value as ForeignImplementations }\n    : { ok: false, reason: 'invalid' }",
    '  return { ok: true, value: read.value as ForeignImplementations }',
  ),

  // M3: null/non-object partial root returns Unknown while bound null still resolves to null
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
