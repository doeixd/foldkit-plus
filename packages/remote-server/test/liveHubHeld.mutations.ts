/**
 * What a hub keeps of what it sent, broken in turn:
 * `pnpm mutate packages/remote-server/test/liveHubHeld.mutations.ts`.
 */
const tests = ['packages/remote-server/test/liveHubHeld.test.ts']
const links = ['packages/guard/test/liveLinks.test.ts']
const server = '../src/index.ts'
const breaks = (name: string, find: string, replace: string, by = tests) => ({
  name,
  edits: [{ file: server, find, replace }],
  tests: by,
})

export default [
  breaks(
    'a stream opens with nothing',
    'Stream.fromEffectDrain(open(subscriber, rows))',
    'Stream.fromEffectDrain(Effect.void)',
  ),
  breaks(
    'what it has already is sent again',
    'if (before === undefined || !Equal.equals(before.value, value)) differing[field] = value',
    'differing[field] = value',
  ),
  breaks(
    'an unchanged count is sent again, to one who may not see what came',
    'if (before === undefined || !Equal.equals(before.value, value)) differing[field] = value',
    'differing[field] = value',
    links,
  ),
  breaks(
    'values are compared by identity',
    '!Equal.equals(before.value, value)',
    'before.value !== value',
  ),
  breaks(
    'what was sent is not kept',
    'row.values.set(field, { value, at })',
    'if (before === undefined) row.values.set(field, { value, at })',
  ),
  breaks('an older value is taken', 'if (before !== undefined && before.at > at) continue', ''),
  breaks('an older row brings one back', 'if (at <= row.goneAt) return differing', ''),
  breaks(
    'an older absence takes a row',
    'if (at <= row.goneAt || [...row.values.values()].some(held => held.at > at)) return false',
    'if (at <= row.goneAt) return false',
  ),
  breaks('a row that went is still held', 'row.values.clear()', ''),
  breaks(
    'a deletion is told again',
    'const news = !Option.contains(row.there, false)',
    'const news = true',
  ),
  breaks(
    'a row not there is told of only where it was',
    'const news = !Option.contains(row.there, false)',
    'const news = Option.contains(row.there, true)',
  ),
  breaks(
    'a reader is told of a row none of whose fields it may read',
    'const allowed = allowedFields(source, subscriber.principal, fields)\n          // A paged',
    'const allowed = fields\n          // A paged',
  ),
  breaks(
    'so as its stream opens',
    'for (const wanted of wantedOf(selected, allowed)) {',
    'for (const wanted of wantedOf(selected, fields)) {',
  ),
  breaks(
    'one that leaves stays a subscriber',
    '() => Effect.sync(() => void subscribers.delete(subscriber)),',
    '() => Effect.void,',
  ),
]
