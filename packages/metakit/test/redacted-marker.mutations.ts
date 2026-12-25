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
    name: 'migration takes the marker in a live value for a secret again',
    edits: [
      {
        file: '../src/redactedStandIn.ts',
        find: '  isEffectRedacted(value) &&',
        replace:
          '  JSON.stringify(value) === \'{"_id":"metakit/Redacted"}\' ||\n  isEffectRedacted(value) &&',
      },
    ],
    tests,
  },
  {
    name: 'flow takes the marker in a live value for a secret again',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: 'if (held === null || held === undefined) out.push(prefix)',
        replace:
          'if (held === null || held === undefined || JSON.stringify(held) === \'{"_id":"metakit/Redacted"}\') out.push(prefix)',
      },
    ],
    tests,
  },
]
