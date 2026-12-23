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
    survives:
      '`checkMatchLabels` has walked the same table from the same roots under the same limit before',
  },
  {
    name: 'High 2.2: decodeExpr accepts read === null without allowUntypedReads',
    edits: [
      {
        file: decode,
        find: '              if (\n                (Option.isSome(raw) || distance !== undefined) &&\n                options.allowUntypedReads !== true\n              ) {',
        replace: '              if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Medium 2.3: a version that is text is written into the refusal',
    edits: [
      {
        file: claims,
        find: "typeof version === 'number' || typeof version === 'boolean'",
        replace:
          "typeof version === 'string' || typeof version === 'number' || typeof version === 'boolean'",
      },
    ],
    tests,
  },
  {
    name: 'Medium 2.3: codecVersionError coerces object with String(version)',
    edits: [
      {
        file: claims,
        find: "  const shown =\n    typeof version === 'number' || typeof version === 'boolean'\n      ? String(version)\n      : version === null\n        ? 'null'\n        : typeof version",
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
