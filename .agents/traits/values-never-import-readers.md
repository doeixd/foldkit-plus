---
name: values-never-import-readers
subject: Value/definition modules (nodes, paths, expressions, operator
  descriptors, transitions, machines) in `packages/metakit/src`
requirement: Value modules must never import reader modules (evaluate, judge,
  specialize, prove, lower, SQL, compile, print, hash, encode/decode); facts
  about an operator travel with its descriptor rather than centralized operator
  tables in page-reachable modules.
applicability: Applies to `packages/metakit/src` value and shared modules.
  Excludes reader and entry modules.
purpose: Guarantees tree-shaking so a page pays only for what it runs and chunks
  can be cut at any definition.
---
MetaKit plan Rules 26 and 27 (`import-graph.test.ts`).