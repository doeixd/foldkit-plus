---
name: derived-copy-is-not-evidence
subject: Code that reads a stored or caller-supplied value which could be
  recomputed from another value also available (a cached head, a running total,
  a revision or count kept beside a log, a list of what was already confirmed)
requirement: Do not decide, write, or delete on the word of a value that can be
  worked out from its source, unless only the code that computed it can write it
  (for example a module-private map keyed by the frozen source) or it has been
  compared with its source first. Deleting or compacting the source always
  requires that comparison beforehand.
applicability: Applies to TypeScript under `packages/*/src`. Excludes a memo
  private to the module that computes it, a value used only to save work whose
  result is then checked against the source, and a value whose source is not
  available to the code, where the documentation says that it is trusted.
purpose: Keeps a stale, partly restored or tampered cache from replacing the
  truth it was copied from, and from destroying the evidence that would show it
  is wrong.
---
MetaKit plan rule 35 as widened by row 302 C (`docs/design/metakit/decisions/302.md`). First case: `Journal.checkpoint` wrote the store's cached `headState` into the log and `compact` then dropped the segments that disagreed with it (#928). Second: `Visible.rebase` trusted the caller's `confirmedWrites` and gave a wrong total (#929).