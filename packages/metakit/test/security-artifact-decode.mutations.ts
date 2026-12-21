/**
 * Mutation spec for Boundary 2 security fixes (High 2.1, High 2.2, Medium 2.3):
 * `pnpm mutate packages/metakit/test/security-artifact-decode.mutations.ts`.
 */
const tests = ['packages/metakit/test/security-artifact-decode.test.ts']
const claims = '../src/artifactClaims.ts'
const decode = '../src/artifactDecode.ts'
const bundleDecode = '../src/bundleDecode.ts'

export default [
  {
    name: 'High 2.1: narrowingProjector does not drop irrelevant narrowings',
    edits: [
      {
        file: claims,
        find: 'if (bit === undefined || (bits[bit >>> 5]! & (1 << (bit & 31))) === 0) continue',
        replace: 'if (bit === undefined) continue',
      },
    ],
    tests,
  },
  {
    name: 'High 2.1: decodeExpr drops total visit budget',
    edits: [
      {
        file: decode,
        find: "        if (++visits > maxVisits) {\n          return Effect.fail(\n            new ArtifactLimitError({ kind: 'nodes', limit: maxVisits, actual: visits }),\n          )\n        }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'High 2.1: decodeBundle checkReads drops total visit budget',
    edits: [
      {
        file: bundleDecode,
        find: "      if (++visits > maxVisits) {\n        return Effect.fail(\n          new ArtifactLimitError({ kind: 'nodes', limit: maxVisits, actual: visits }),\n        )\n      }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'High 2.2: chooseRead accepts carried null even when receiver resolves a Schema',
    edits: [
      {
        file: claims,
        find: '    if (carried === null) {\n      if (candidates.some(Option.isSome)) {\n        return yield* refusedRead(\n          at,\n          `path "${at}" carries a null read interface where the receiver resolves a Schema`,\n        )\n      }\n      return Option.none()\n    }',
        replace: '    if (carried === null) return candidates[0] ?? Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'High 2.2: decodeExpr accepts read === null without allowUntypedReads',
    edits: [
      {
        file: decode,
        find: '              if (\n                (Option.isSome(wide) || distance !== undefined) &&\n                options.allowUntypedReads !== true\n              ) {',
        replace: '              if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Medium 2.3: codecVersionError coerces object with String(version)',
    edits: [
      {
        file: claims,
        find: "  const shown =\n    typeof version === 'string' || typeof version === 'number' || typeof version === 'boolean'\n      ? String(version)\n      : version === null\n        ? 'null'\n        : typeof version",
        replace: '  const shown = String(version)',
      },
    ],
    tests,
  },
  {
    name: 'Medium 2.3: codecVersionError skips try/catch around codecVersion property read',
    edits: [
      {
        file: claims,
        find: "  try {\n    present = 'codecVersion' in raw\n    if (!present) return undefined\n    version = (raw as { readonly codecVersion?: unknown }).codecVersion\n    own = Object.hasOwn(raw, 'codecVersion')\n  } catch {\n    return new ArtifactDecodeError({\n      phase: 'version',\n      path: '$.codecVersion',\n      detail: `unreadable codecVersion; expected ${CODEC_VERSION}`,\n    })\n  }",
        replace:
          "  present = 'codecVersion' in raw\n  if (!present) return undefined\n  version = (raw as { readonly codecVersion?: unknown }).codecVersion\n  own = Object.hasOwn(raw, 'codecVersion')",
      },
    ],
    tests,
  },
]
