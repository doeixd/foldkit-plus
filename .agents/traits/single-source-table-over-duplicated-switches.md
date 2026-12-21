---
name: single-source-table-over-duplicated-switches
subject: Dispatch logic over closed language domains (stage orders, absence
  forms, refusal reasons, operator properties)
requirement: Drive behavior over a closed domain from one shared declarative
  table or kernel function rather than writing parallel `switch`/`if` chains
  across multiple modules that restate the same cases independently.
applicability: Applies to production source under `packages/*/src`.
purpose: Eliminates multi-copy drift where adding or fixing a case in one reader
  leaves sibling readers wrong.
---
MetaKit Row 293 B, Row 298, and Rule 32.