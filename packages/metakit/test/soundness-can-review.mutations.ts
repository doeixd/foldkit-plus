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
    '    current = safeHeldAt(current, formAt(forms, at), reads)\n    if (Node.isRefusal(current)) return Option.some(current)',
    '    current = safeHeldAt(current, formAt(forms, at), reads)\n    if (Node.isRefusal(current)) return Option.none()',
  ),
  edit(
    'H1-ownAt: lookupPartial swallows fieldOnce Stop into Option.none()',
    'pathRead.ts',
    'return isStop<unknown>(read) ? unreadable(read) : observed(read.value)',
    'return isStop<unknown>(read) ? undefined : observed(read.value)',
  ),
  edit(
    'H1-copyRead: lookupPartial swallows leaf copyRead Stop into Option.none()',
    'ops/partial.ts',
    'return copy.missing ? Option.none() : Option.some(unreadable(copy))',
    'return Option.none()',
  ),
  edit(
    'H1-heldAt-leaf: lookupPartial swallows leaf heldAt Refusal into Option.none()',
    'ops/partial.ts',
    '  current = safeHeldAt(current, formAt(forms, segments.length), reads)\n  if (Node.isRefusal(current)) return Option.some(current)',
    '  current = safeHeldAt(current, formAt(forms, segments.length), reads)\n  if (Node.isRefusal(current)) return Option.none()',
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

  // What a reader takes from its options: tables and policies MetaKit made, each option read once by its own data property.
  edit(
    'Confirm-H2-opaque-judge: judgeNode hands an Opaque the live environment',
    'ops/judge.ts',
    'const value = runOpaque(opaque, env, foreign, walk)',
    'const value = normalizeRead(opaque.run(env, foreign, () => null))',
  ),
  edit(
    'Confirm-H2-opaque-residualize: residualizeNode hands an Opaque the live environment',
    'ops/residualize.ts',
    'const value = runOpaque(opaque, env, foreign, reads)',
    'const value = opaque.run(env, foreign, () => null)',
  ),
  {
    ...edit(
      'Confirm-H2-opaque-eval: evalResult hands an Opaque the live environment',
      'ops/eval.ts',
      'Opaque: node => runOpaque(node, env, foreign, reads),',
      'Opaque: node => node.run(env, foreign, () => null),',
    ),
    tests: [...tests, 'packages/metakit/test/soundness-opaque-view.test.ts'],
  },
  edit(
    'M1-intent-snapshot: Machine.intent re-reads options on every .can() call',
    'can.ts',
    '    can: partial => canWith(transition, partial, checked),',
    '    can: partial => canWith(transition, partial, checkReaderOptions(options)),',
  ),

  // Confirming M2: throwing prototype traps, revoked proxies, and class instance own accessors
  edit(
    'Confirm-M2-onTheWay: path traversal lets prototype traps escape',
    'readOnce.ts',
    ': copyRead(value, state)\n  } catch {\n    return throwingStop()',
    ': copyRead(value, state)\n  } catch (error) {\n    throw error',
  ),
  edit(
    'a second prototype trap escapes the Option check',
    'readOnce.ts',
    'new Stop([], UNDECLARED_OPTION) : undefined\n  } catch {\n    return throwingStop()',
    'new Stop([], UNDECLARED_OPTION) : undefined\n  } catch (error) {\n    throw error',
  ),
  edit(
    'Confirm-M2-listRead: listRead checks the prototype outside its guard',
    'readOnce.ts',
    `try {
    if (!isPlainArray(value)) return copyRead(value, state)`,
    `if (!isPlainArray(value)) return copyRead(value, state)
  try {`,
  ),
  edit(
    'Confirm-M2-leaf-accessor: checkLeafReadable skips own accessor check on non-plain leaf',
    'readOnce.ts',
    `      if (descriptor !== undefined && !hasOwn(descriptor, 'value')) {
        return new Stop([], undefined)
      }`,
    '',
  ),
  edit(
    'Confirm-M2-class-struct: classInstanceWhole treats empty class instance as whole plain Struct',
    'ops/heldWhole.ts',
    '  if (members.some(m => SchemaAST.isObjects(m) || SchemaAST.isArrays(m))) return false',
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
    'Confirm-M3-refusal-input: refusalGuard admits the live input',
    'guardExplain.ts',
    '      const failed = throughView(inputRead.value, walk, view =>',
    '      const failed = Option.flatMap(Option.some(inputRead.value), view =>',
  ),
  edit(
    'Confirm-M3-refusal-root: refusalGuard skips the readability check on hostile partial root',
    'guardExplain.ts',
    "    if (isStop(onTheWay(partial, walk))) return emptyRefusal('refused')",
    '',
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
  edit(
    'an option is taken though MetaKit did not make it',
    'optionReads.ts',
    'value === undefined || isAuthentic(kind, value)\n',
    'value === undefined || kind !== undefined\n',
  ),
  edit(
    'an option is read by running its getter',
    'optionReads.ts',
    "    return hasOwn(found, 'value') ? { ok: true, value: found.value } : { ok: false }",
    '    return { ok: true, value: Reflect.get(options, key) }',
  ),
]
