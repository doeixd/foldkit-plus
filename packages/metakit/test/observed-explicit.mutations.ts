/**
 * Explicit deletion in `ObservedWrite` + its Effect `Schema`, H7 fixes, and
 * JSON round-trip Option rehydration, broken in turn:
 * `pnpm mutate packages/metakit/test/observed-explicit.mutations.ts`.
 */
const tests = ['packages/metakit/test/observed-explicit.test.ts']
const schema = '../src/transitionObserveSchema.ts'
const interp = '../src/transitionObserve.ts'
const prepare = '../src/transitionObservePrepare.ts'
const replay = '../src/transitionObserveReplay.ts'
const lowered = '../src/loweredObserved.ts'
const table = '../src/loweredObservedTable.ts'

export default [
  {
    name: 'observed writes accept top-level undefined',
    edits: [
      {
        file: schema,
        find: '  if (value === undefined)\n    return',
        replace: '  if (false)\n    return',
      },
    ],
    tests,
  },
  {
    name: 'observed writes ignore undefined inside nested plain records',
    edits: [
      {
        file: schema,
        find: 'if (Array.isArray(value) || isPlainRecord(value))\n    return visitWireFields(value, (_, part) => observedIssue(part, seen))',
        replace:
          'if (Array.isArray(value)) return visitWireFields(value, (_, part) => observedIssue(part, seen))',
      },
    ],
    tests,
  },
  {
    name: 'ObservedWrite Schema admits empty delete path',
    edits: [
      {
        file: schema,
        find: 'const NonEmptyPath = Schema.Array(Schema.String).check(Schema.isMinLength(1))',
        replace: 'const NonEmptyPath = Schema.Array(Schema.String)',
      },
    ],
    tests,
  },
  {
    name: 'ObservedKey Schema admits negative zero (-0)',
    edits: [
      {
        file: schema,
        find: "      Schema.makeFilter(n =>\n        !Object.is(n, -0) ? undefined : 'negative zero (-0) is not portable',\n      ),",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'stepObserved emits path with undefined instead of delete when a key is removed (H7 #2)',
    edits: [
      {
        file: interp,
        find: "      if (Option.isNone(afterSlot)) {\n        writes.push({ kind: 'delete', path: target })\n        return\n      }",
        replace:
          "      if (Option.isNone(afterSlot)) {\n        writes.push({ kind: 'path', path: target, value: undefined })\n        return\n      }",
      },
    ],
    tests,
  },
  {
    name: 'observePatch skips recording keys of unchanged plain-array rows (H7 #3)',
    edits: [
      {
        file: interp,
        find: "    if (Object.is(prior, updated)) {\n      if (typeof prior === 'object' && prior !== null) {\n        const unchanged = scalarKey(readMember(prior, key))\n        if (unchanged !== undefined) {\n          if (keys.has(unchanged)) return false\n          keys.add(unchanged)\n        }\n      }\n      return true\n    }",
        replace: '    if (Object.is(prior, updated)) return true',
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved does not unwrap Option.some on keyed writes (H7 #1)',
    edits: [
      {
        file: replay,
        find: 'const applyAtOption = (prior: unknown, update: (inner: unknown) => unknown): unknown => {\n  const inner = Option.flatten(heldOption(prior))\n  if (Option.isNone(inner)) return update(prior)\n  const next = update(inner.value)\n  return Object.is(next, inner.value) ? prior : Option.some(next)\n}',
        replace:
          'const applyAtOption = (prior: unknown, update: (inner: unknown) => unknown): unknown => update(prior)',
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved deleteAt stores undefined instead of deleting own key',
    edits: [
      {
        file: replay,
        find: '      const { [key]: _removed, ...rest } = record\n      return rest',
        replace: '      return { ...record, [key]: undefined }',
      },
    ],
    tests,
  },
  {
    name: 'observed writes ignore undefined inside Set values',
    edits: [
      {
        file: schema,
        find: 'if (value instanceof Set) {\n    for (const item of value) {\n      const issue = observedIssue(item, seen)',
        replace:
          'if (value instanceof Set) {\n    for (const item of value) {\n      const issue = undefined',
      },
    ],
    tests,
  },
  {
    name: 'prepareObserved leaves JS Set unserialized so JSON.stringify loses its members',
    edits: [
      {
        file: prepare,
        find: "return reviving === 'carried' || set !== undefined ? items : new Set(items)",
        replace: 'return new Set(items)',
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved does not revive JSON-serialized Effect Options',
    edits: [
      {
        file: schema,
        find: "        const read = plainOption(value) ?? jsonOption(value)\n        if (read?.read === 'none') return Option.none()\n        if (read?.read === 'some') {\n          const inner = Option.isSome(prior)\n            ? reviveAgainst(",
        replace:
          "        const read = plainOption(value)\n        if (read?.read === 'none') return Option.none()\n        if (read?.read === 'some') {\n          const inner = Option.isSome(prior)\n            ? reviveAgainst(",
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved does not revive plain Option wire shape against an existing Option (row 168)',
    edits: [
      {
        file: schema,
        find: "        const read = plainOption(value) ?? jsonOption(value)\n        if (read?.read === 'none') return Option.none()\n        if (read?.read === 'some') {\n          const inner = Option.isSome(prior)\n            ? reviveAgainst(",
        replace:
          "        const read = jsonOption(value)\n        if (read?.read === 'none') return Option.none()\n        if (read?.read === 'some') {\n          const inner = Option.isSome(prior)\n            ? reviveAgainst(",
      },
    ],
    tests,
  },
  {
    name: 'rebuildHeld does not recurse into plain records for nested HeldList/Set',
    edits: [
      {
        file: schema,
        find: '    if (isPlainRecord(prior) && isPlainRecord(next) && sameVariant(prior, next)) {\n      let out: Record<string, unknown> | undefined\n      for (const key of Object.keys(next)) {\n        if (!Object.hasOwn(prior, key)) continue\n        const rebuilt = rebuildHeld(prior[key], next[key], depth + 1, ancestors)\n        if (!Object.is(rebuilt, next[key])) {\n          out ??= { ...next }\n          out[key] = rebuilt\n        }\n      }\n      return out ?? next\n    }',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved withField skips rebuildHeld on patched row fields',
    edits: [
      {
        file: replay,
        find: 'const revived = hasPlan ? held : rebuildHeld(prior, held)',
        replace: 'const revived = held',
      },
    ],
    tests,
  },
  {
    name: 'Machine.applyObserved accepts undefined write value instead of throwing',
    edits: [
      {
        file: replay,
        find: 'const requireDefined = (value: unknown): void => {\n  if (value === undefined) {\n    throw new Error(\n      \'[metakit] applyObserved: undefined write value; use kind "delete" or "keyed-field-delete"\',\n    )\n  }\n}',
        replace: 'const requireDefined = (_value: unknown): void => {}',
      },
    ],
    tests,
  },
  {
    name: 'lowered/observed deleteAt stores undefined instead of deleting own key (H7 #2)',
    edits: [
      {
        file: lowered,
        find: '      const { [key]: _removed, ...rest } = current\n      return rest',
        replace: '      return { ...current, [key]: undefined }',
      },
    ],
    tests,
  },
  {
    name: 'lowered/observed does not unwrap Some option on keyed writes (H7 #1)',
    edits: [
      {
        file: lowered,
        find: '  const unwrapped =\n    !hasPlan || planMayBeOption(subPlan) || isEffectOption(prior) ? unwrapSome(prior) : NOT_SOME\n  if (unwrapped === NOT_SOME) {',
        replace: '  const unwrapped: unknown = NOT_SOME\n  if (unwrapped === NOT_SOME) {',
      },
    ],
    tests,
  },
  {
    name: 'lowered/observed accepts undefined write value instead of throwing',
    edits: [
      {
        file: lowered,
        find: 'const requireDefined = (value: unknown): void => {\n  if (value === undefined) {\n    throw new Error(\n      \'[metakit] applyObserved: undefined write value; use kind "delete" or "keyed-field-delete"\',\n    )\n  }\n}',
        replace: 'const requireDefined = (_value: unknown): void => {}',
      },
    ],
    tests,
  },
  {
    name: 'lowered/observed normalizeOptions leaves JSON Effect Options with _id intact',
    edits: [
      {
        file: table,
        find: '  if (json !== undefined) return decodedOption(json, true)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'lowered/observed rebuildExisting does not rebuild Set from JSON array',
    edits: [
      {
        file: lowered,
        find: '  if (prior instanceof Set && Array.isArray(nextValue)) return new Set(nextValue)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'lowered/observed hold skips Option plan arm',
    edits: [
      {
        file: table,
        find: "    case 'Option': {\n      if (plan.onlyIfOption === true && !isExplicitOption(value)) return value\n      const inner = unwrapSome(value)\n      if (inner === NOT_SOME) {\n        return isExplicitOption(value) ? { _tag: 'None' } : value\n      }\n      const kept = plan.inner === undefined ? inner : hold(inner, plan.inner)\n      return isPlainOption(value) && Object.is(kept, inner) ? value : { _tag: 'Some', value: kept }\n    }",
        replace: "    case 'Option':\n      return value",
      },
    ],
    tests,
  },
]
