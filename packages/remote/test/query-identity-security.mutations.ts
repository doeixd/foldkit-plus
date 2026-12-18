/**
 * Security fixes for `queryIdentity`, `coalesceQueries`, `queryOf`, and `parsedQueryRequest`:
 * `pnpm mutate packages/remote/test/query-identity-security.mutations.ts`
 */
const tests = ['packages/remote/test/query-identity-security.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

const identityFile = '../src/queryIdentity.ts'

/** Which encodings the size bounds hold, judged by the bounds' own tests. */
const boundsEdit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: identityFile, find, replace }],
  tests: ['packages/remote/test/queryIdentity-security.test.ts'],
})
const coalesceFile = '../src/coalesce.ts'
const remoteFile = '../src/remote.ts'
const queryRequestFile = '../src/queryRequest.ts'

export default [
  edit(
    'H1: coalesceQueries keys on non-strict stableStringify',
    coalesceFile,
    'strictStringify([\n          request.query,',
    'stableStringify([\n          request.query,',
  ),
  edit(
    'H1: uncoalesced fallback skips maxBodyBytes check',
    coalesceFile,
    'onNone: () => runQuery(request),',
    'onNone: () => query(request),',
  ),
  edit(
    'H2: sparse array holes are omitted',
    identityFile,
    "      } else {\n        parts.push('hole')\n      }",
    '      }',
  ),
  edit(
    'H2: sparse array holes collapse to undefined',
    identityFile,
    "parts.push('hole')",
    "parts.push('undefined')",
  ),
  edit(
    'H3: strict mode drops symbol-keyed properties',
    identityFile,
    "if (strict && Object.getOwnPropertySymbols(value).length > 0) return refuse('a symbol key')",
    "if (false) return refuse('a symbol key')",
  ),
  edit(
    'H4: queryOf uses JSON.parse instead of parseCanonical',
    remoteFile,
    'const parsed = parseCanonical(identity.slice(separator + 1))',
    'const parsed = Option.some(JSON.parse(identity.slice(separator + 1)))',
  ),
  edit(
    'H4: parsedQueryRequest uses JSON.parse instead of parseCanonical',
    queryRequestFile,
    'const parsed = parseCanonical(query.identity.slice(separator + 1))',
    'const parsed = Option.some(JSON.parse(query.identity.slice(separator + 1)))',
  ),
  edit(
    'H4: parseCanonical assigns __proto__ directly instead of Object.defineProperty',
    identityFile,
    'setOwn(out, key, readValue(depth + 1, false))',
    'out[key] = readValue(depth + 1, false)',
  ),
  edit(
    'H4: parseCanonical accepts bare hole outside arrays',
    identityFile,
    "if (allowHole && text.startsWith('hole', pos))",
    "if (text.startsWith('hole', pos))",
  ),
  edit(
    'H4: parseCanonical ignores trailing garbage',
    identityFile,
    'if (pos !== text.length) return Option.none()',
    'if (false) return Option.none()',
  ),
  edit(
    'M1: strict mode accepts Array subclasses',
    identityFile,
    'if (strict && Object.getPrototypeOf(value) !== Array.prototype)',
    'if (false)',
  ),
  edit(
    'M1: strict mode accepts arrays with extra own properties',
    identityFile,
    'if (strict && Object.keys(value).length !== ownIndices)',
    'if (false)',
  ),
  edit(
    'M2: queryIdentity accepts NUL separator in query name',
    identityFile,
    'if (query.includes(IDENTITY_SEPARATOR))',
    'if (false)',
  ),
  edit(
    'M3: write has no recursion depth bound',
    identityFile,
    "if (depth > MAX_DEPTH) return refuse('a value deeper than the nesting limit')",
    "if (false) return refuse('a value deeper than the nesting limit')",
  ),
  boundsEdit(
    'stableStringify is held to the wire’s node and size budget',
    'activeBudget = strict ? { nodes: 0, chars: 0 } : undefined',
    'activeBudget = { nodes: 0, chars: 0 }',
  ),
  boundsEdit(
    'stableStringify refuses a string past the wire’s size limit',
    'if (activeBudget !== undefined && value.length > MAX_OUTPUT_CHARS)',
    'if (value.length > MAX_OUTPUT_CHARS)',
  ),
  edit(
    'L1: write reads each object property twice',
    identityFile,
    'parts.push(`${JSON.stringify(key)}:${write(field, ancestors, strict, depth + 1)}`)',
    'parts.push(`${JSON.stringify(key)}:${write((value as Record<string, unknown>)[key], ancestors, strict, depth + 1)}`)',
  ),
]
