/**
 * Mutations for the one answer to whether text is portable (#899) and the
 * CLI's printing of a secret (#902): the leaf breaks and its test goes red; a
 * reader given back its own test, or dropping its import of the leaf, turns the
 * seam map red; a placeholder of the CLI's own turns the census and its test red.
 *
 * Run: `pnpm mutate packages/metakit/test/portable.mutations.ts`
 */
const leaf = ['packages/metakit/test/portable.test.ts']
const seams = ['packages/metakit/test/seams-map.test.ts']

export default [
  {
    name: 'the leaf misses a NUL in the first code unit',
    edits: [
      {
        file: '../src/portable.ts',
        find: "for (let at = 0; at < text.length; at++) if (text[at] === '\\u0000') return true",
        replace: "for (let at = 1; at < text.length; at++) if (text[at] === '\\u0000') return true",
      },
    ],
    tests: leaf,
  },
  {
    name: 'the leaf takes a high surrogate before a low one for a lone one',
    edits: [
      {
        file: '../src/portable.ts',
        find: '!isLow(text[at + 1])',
        replace: 'true',
      },
    ],
    tests: leaf,
  },
  {
    name: 'the leaf keeps a lone low surrogate as it is',
    edits: [
      {
        file: '../src/portable.ts',
        find: ': isLow(text[at]) && !isHigh(text[at - 1])',
        replace: ': false',
      },
    ],
    tests: leaf,
  },
  {
    name: 'the leaf takes the low half of a pair for a lone one',
    edits: [
      {
        file: '../src/portable.ts',
        find: ' && !isHigh(text[at - 1])',
        replace: '',
      },
    ],
    tests: leaf,
  },
  {
    name: 'the lowered runtime refuses a NUL in words of its own',
    edits: [
      {
        file: '../src/loweredRefusal.ts',
        find: "new Refusal('unportable', at, NUL_REFUSED)",
        replace: "new Refusal('unportable', at, 'text holding a NUL')",
      },
    ],
    tests: leaf,
  },
  {
    name: 'the compiled step given back its own NUL test is caught',
    edits: [
      {
        file: '../src/loweredKey.ts',
        find: 'text: text => (hasNul(text) ?',
        replace: "text: text => (text.includes('\\u0000') ?",
      },
    ],
    tests: seams,
  },
  {
    name: 'SQL given back its own lone-surrogate test is caught',
    edits: [
      {
        file: '../src/sqlElementAt.ts',
        find: '!holdsLoneSurrogate(member.literal)',
        replace: 'member.literal.isWellFormed()',
      },
    ],
    tests: seams,
  },
  {
    name: 'a kept view given back its own pattern is caught',
    edits: [
      {
        file: '../src/keptMap.ts',
        find: "import { wellFormed } from './portable.js'",
        replace:
          "const wellFormed = (text: string) => text.replace(/[\\uD800-\\uDBFF](?![\\uDC00-\\uDFFF])|(?<![\\uD800-\\uDBFF])[\\uDC00-\\uDFFF]/g, '\\uFFFD')",
      },
    ],
    tests: seams,
  },
  {
    name: 'a reader that drops its import of the leaf is caught',
    edits: [
      {
        file: '../src/exprMatch.ts',
        find: "import { hasNul } from './portable.js'",
        replace: "import { hasNul } from './textOrder.js'",
      },
    ],
    tests: seams,
  },
  {
    name: 'the CLI prints a placeholder of its own for a secret error',
    edits: [
      {
        file: '../src/toolingCli.ts',
        find: "return { tag: 'RedactedError', message: Tooling.safeJsonStringify(err, 0) }",
        replace: "return { tag: 'RedactedError', message: '[Redacted]' }",
      },
    ],
    tests: [
      'packages/metakit/test/tooling-cli-redacted.test.ts',
      'packages/metakit/test/value-printers-census.test.ts',
    ],
  },
  {
    name: 'the CLI prints a secret detail as its own placeholder',
    edits: [
      {
        file: '../src/toolingCli.ts',
        find: 'Tooling.safeJsonStringify(isEffectRedacted(rawDetail) ? rawDetail : err, 0)',
        replace: "isEffectRedacted(rawDetail) ? '(redacted)' : Tooling.safeJsonStringify(err, 0)",
      },
    ],
    tests: [
      'packages/metakit/test/tooling-cli-redacted.test.ts',
      'packages/metakit/test/value-printers-census.test.ts',
    ],
  },
]
