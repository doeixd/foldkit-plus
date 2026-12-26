/**
 * A history and a journal of one step as each format that is read has them, byte for byte: those of
 * format 1 and 2 were written by the source before fd06ee2bb, the others by the one that began the
 * formats 2 and 3. The step was given a null (an `undefined` in the later ones) where its Schema
 * takes both, a secret, and data that spells an envelope. Never write one of these again: what they
 * hold is that a text already stored is read.
 */
export const codecTexts = [
  {
    history: 'metakit-history@1',
    journal: 'metakit-journal@2',
    either: null,
    historyText:
      '{"_tag":"Recorded","format":"metakit-history@1","mode":"host","pins":{"stateSchema":"sha256:dd230710187636737b4b22e3eaf9bbde7d6060da14976ea1989595b50fa5b429","arms":{"Put":{"_tag":"Some","value":"sha256:a91a5225358e6797bfe2f8c645d2a495efe9bf38f69a4a0bc8228043ac6fc4dd"}},"foreign":{}},"previous":{"_tag":"None"},"start":{"either":"a","secret":null,"data":{"_id":"a"}},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"either":null,"secret":{"_id":"metakit/Redacted"},"data":{"_id":"metakit/Escape","value":{"_id":"metakit/Null"}}},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["either"],"value":null},{"kind":"path","path":["secret"],"value":{"_id":"metakit/Redacted"}},{"kind":"path","path":["data"],"value":{"_id":"metakit/Escape","value":{"_id":"metakit/Null"}}}],"emitted":[]}}]}',
    journalText:
      '{"format":"metakit-journal@2","stream":"fixture","policy":{"maxEntries":{"_tag":"None"},"checkpointEvery":{"_tag":"None"},"keepRefused":true,"compactEvery":{"_tag":"None"},"collapseStreamsOnExit":false},"entriesSinceCompact":1,"segments":[{"index":0,"baseRevision":0,"boundary":{"_tag":"Initial"},"previous":{"_tag":"None"},"mode":"host","pins":{"stateSchema":"sha256:dd230710187636737b4b22e3eaf9bbde7d6060da14976ea1989595b50fa5b429","arms":{"Put":{"_tag":"Some","value":"sha256:a91a5225358e6797bfe2f8c645d2a495efe9bf38f69a4a0bc8228043ac6fc4dd"}},"foreign":{}},"start":{"either":"a","secret":null,"data":{"_id":"a"}},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"either":null,"secret":{"_id":"metakit/Redacted"},"data":{"_id":"metakit/Escape","value":{"_id":"metakit/Null"}}},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["either"],"value":null},{"kind":"path","path":["secret"],"value":{"_id":"metakit/Redacted"}},{"kind":"path","path":["data"],"value":{"_id":"metakit/Escape","value":{"_id":"metakit/Null"}}}],"emitted":[]}}]}]}',
  },
  {
    history: 'metakit-history@2',
    journal: 'metakit-journal@3',
    either: undefined,
    historyText:
      '{"_tag":"Recorded","format":"metakit-history@2","mode":"host","pins":{"stateSchema":"sha256:dd230710187636737b4b22e3eaf9bbde7d6060da14976ea1989595b50fa5b429","arms":{"Put":{"_tag":"Some","value":"sha256:a91a5225358e6797bfe2f8c645d2a495efe9bf38f69a4a0bc8228043ac6fc4dd"}},"foreign":{}},"previous":{"_tag":"None"},"start":{"either":"a","secret":null,"data":{"_id":"a"}},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"either":{"_id":"metakit/Undefined"},"secret":{"_id":"metakit/Redacted"},"data":{"_id":"metakit/Escape","value":{"_id":"metakit/Null"}}},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["either"],"value":null},{"kind":"path","path":["secret"],"value":{"_id":"metakit/Redacted"}},{"kind":"path","path":["data"],"value":{"_id":"metakit/Escape","value":{"_id":"metakit/Null"}}}],"emitted":[]}}]}',
    journalText:
      '{"format":"metakit-journal@3","stream":"fixture","policy":{"maxEntries":{"_tag":"None"},"checkpointEvery":{"_tag":"None"},"keepRefused":true,"compactEvery":{"_tag":"None"},"collapseStreamsOnExit":false},"entriesSinceCompact":1,"segments":[{"index":0,"baseRevision":0,"boundary":{"_tag":"Initial"},"previous":{"_tag":"None"},"mode":"host","pins":{"stateSchema":"sha256:dd230710187636737b4b22e3eaf9bbde7d6060da14976ea1989595b50fa5b429","arms":{"Put":{"_tag":"Some","value":"sha256:a91a5225358e6797bfe2f8c645d2a495efe9bf38f69a4a0bc8228043ac6fc4dd"}},"foreign":{}},"start":{"either":"a","secret":null,"data":{"_id":"a"}},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"either":{"_id":"metakit/Undefined"},"secret":{"_id":"metakit/Redacted"},"data":{"_id":"metakit/Escape","value":{"_id":"metakit/Null"}}},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["either"],"value":null},{"kind":"path","path":["secret"],"value":{"_id":"metakit/Redacted"}},{"kind":"path","path":["data"],"value":{"_id":"metakit/Escape","value":{"_id":"metakit/Null"}}}],"emitted":[]}}]}]}',
  },
] as const

/**
 * Texts of format 1 over a list whose items take a null, an `undefined` and a text, and their
 * hashes, by the source before fd06ee2bb. Each was given `[null, undefined, 'a']` and wrote
 * `null` for both: which one is read is the member the union names first. The last holds a raw
 * command, where `metakit/Undefined` is as old as the format. Never write one of these again.
 */
export const absenceTexts = [
  {
    first: 'null',
    text: '{"_tag":"Recorded","format":"metakit-history@1","mode":"host","pins":{"stateSchema":"sha256:e244ba6b204278823641f13cf2b681c3982afc306297b6f3a28de85d00643e3a","arms":{"Put":{"_tag":"Some","value":"sha256:877d86cae1352e8fafac9c8a4fb9d087937a13dedfa091dab874a7bcd5707a04"}},"foreign":{}},"previous":{"_tag":"None"},"start":{"v":[null,null,"a"]},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"v":[null,null,"a"]},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["v"],"value":[null,null,"a"]}],"emitted":[{"_tag":"Said","v":[null,null,"a"]}]}}]}',
    hash: 'sha256:8f9e9baf22a0871fd9503eb79a4163eaec82eea61de6d16757e514ba3dbf9575',
  },
  {
    first: 'undefined',
    text: '{"_tag":"Recorded","format":"metakit-history@1","mode":"host","pins":{"stateSchema":"sha256:f8c6d76bac9b8a23102dfa931961dd6493877ed49435ebdafad422d03ed4c2fd","arms":{"Put":{"_tag":"Some","value":"sha256:056d57c408e5fdc6144ffc855730824ad8d42dab3600a6ec7c9c1a31679e912a"}},"foreign":{}},"previous":{"_tag":"None"},"start":{"v":[null,null,"a"]},"entries":[{"command":{"_tag":"Sent","arm":"Put","input":{"v":[null,null,"a"]},"supplied":{}},"outcome":{"_tag":"Admitted","writes":[{"kind":"path","path":["v"],"value":[null,null,"a"]}],"emitted":[{"_tag":"Said","v":[null,null,"a"]}]}}]}',
    hash: 'sha256:4558b7b3f7da92f96ee5a438c1887c02b1b25dedd0f29468e41496b83f1d52e2',
  },
  {
    first: 'null',
    text: '{"_tag":"Authored","format":"metakit-history@1","mode":"host","start":{"v":[null,null,"a"]},"invariants":[],"entries":[{"command":{"_tag":"Raw","message":{"_tag":"Nope","x":[null,{"_id":"metakit/Undefined"},"a"],"y":{"_id":"metakit/Undefined"}}},"expect":{"_tag":"Exact","outcome":{"_tag":"Refused","why":{"_tag":"UnknownMessage"}}}}]}',
    hash: 'sha256:1e474ee8513d16b7f8f2871089d056d1ad4b22117bcbc162a419f5612debcb41',
  },
] as const
