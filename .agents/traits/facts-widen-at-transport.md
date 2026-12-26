---
name: facts-widen-at-transport
subject: Static readers, checkers, and provers claiming facts about values
  crossing unions, conditionals, or `Option`s
requirement: Claim a fact (present, finite, refined, count, non-null) only where
  it holds for every value that can arrive at that node (meet over union
  members, join over conditional branches, widened under `Option`); when the
  widened fact cannot be proved, answer `Unknown` rather than carrying an
  unexamined fact across transport.
applicability: Applies to static analysis, abstract interpretation, partial
  evaluation, and prover modules under `packages/metakit/src`.
purpose: Prevents unsound `True` verdicts caused by carrying a fact proved on
  one branch or inner type across a widening boundary.
---
MetaKit plan Rule 31 (row 267 E).