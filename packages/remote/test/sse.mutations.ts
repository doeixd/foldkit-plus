/**
 * Live over fetch, each guard broken in turn: `pnpm mutate
 * packages/remote/test/sse.mutations.ts` checks that a test fails for every one.
 */
const tests = ['packages/remote/test/sse.test.ts']
const file = '../src/sse.ts'

export default [
  {
    name: 'a lone CR does not end a field',
    edits: [{ file, find: 'text.split(/\\r\\n?|\\n/)', replace: 'text.split(/\\r\\n|\\n/)' }],
    tests,
  },
  {
    name: 'a lone CR does not end a frame',
    edits: [{ file, find: '\\r\\n|\\r(?!\\n)|\\n', replace: '\\r\\n|\\n' }],
    tests,
  },
  {
    name: 'one CRLF counts as a blank line',
    edits: [{ file, find: '\\r(?!\\n)', replace: '\\r' }],
    tests,
  },
  {
    name: 'a malformed refusal passes as an ordinary failure',
    edits: [{ file, find: "onExcessProperty: 'error'", replace: "onExcessProperty: 'ignore'" }],
    tests,
  },
  {
    name: 'a refusal is treated as retryable',
    edits: [{ file, find: "if ('refused' in said)", replace: 'if (false)' }],
    tests,
  },
  {
    name: 'live opens as a read',
    edits: [
      {
        file,
        find: "body: JSON.stringify({ operation: 'live', payload }),",
        replace: "body: JSON.stringify({ operation: 'read', payload }),",
      },
    ],
    tests,
  },
  {
    name: 'an error frame is read as data',
    edits: [{ file, find: "if (frame.event === 'error') {", replace: 'if (false) {' }],
    tests,
  },
  {
    name: 'data lines join without their newline',
    edits: [{ file, find: "frame.data.join('\\n')", replace: "frame.data.join('')" }],
    tests,
  },
  {
    name: 'the request is never abortable',
    edits: [{ file, find: 'signal: controller.signal,', replace: '' }],
    tests,
  },
  {
    name: 'a non-200 never reports its answer',
    edits: [{ file, find: '? String(answered.error)', replace: "? 'HTTP x'" }],
    tests,
  },
  {
    name: 'an error frame drops its incident',
    edits: [
      {
        file,
        find: 'new RemoteLiveError(said)',
        replace: 'new RemoteLiveError({ message: said.message })',
      },
    ],
    tests,
  },
  {
    name: 'a failed open drops its incident',
    edits: [{ file, find: '{ message, ...incidentOf(answered) }', replace: '{ message }' }],
    tests,
  },
]
