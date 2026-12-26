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
