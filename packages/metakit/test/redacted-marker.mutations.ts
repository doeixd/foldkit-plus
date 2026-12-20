/**
 * Mutations for `test/redacted-marker.test.ts`: the one recogniser of the redaction
 * marker, and its readers given back the rule they had (#901).
 * `pnpm mutate packages/metakit/test/redacted-marker.mutations.ts`
 */
const tests = ['packages/metakit/test/redacted-marker.test.ts']

export default [
  {
    name: 'the recogniser admits a key beside _id (every reader turns at once)',
    edits: [
      {
        file: '../src/redactedMarker.ts',
        find: "  if (keys.length !== 1 || keys[0] !== '_id') return false",
        replace: "  if (!keys.includes('_id')) return false",
      },
    ],
    tests,
  },
  {
    name: 'the recogniser admits a record of another prototype',
    edits: [
      {
        file: '../src/redactedMarker.ts',
        find: '  if (proto !== Object.prototype && proto !== null) return false',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'migration recognises any plain record carrying the id again',
    edits: [
      {
        file: '../src/historyRedactedMarkers.ts',
        find: "import { isRedactedMarker } from './redactedMarker.js'",
        replace:
          "const isRedactedMarker = (value: unknown): boolean =>\n  isPlainRecord(value) && value._id === 'metakit/Redacted'",
      },
    ],
    tests,
  },
  {
    name: 'flow recognises any plain record carrying the id again',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: '      if (held === null || isRedactedMarker(held)) {',
        replace:
          "      if (held === null || (isPlainRecord(held) && held._id === 'metakit/Redacted')) {",
      },
    ],
    tests,
  },
]
