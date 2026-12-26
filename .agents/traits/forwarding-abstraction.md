---
name: forwarding-abstraction
subject: New wrapper functions and indirection modules
requirement: Do not introduce wrapper functions that forward arguments and
  results unchanged to a single existing operation, or modules whose sole
  purpose is re-exporting one other module without adding behavior, policy,
  translation, or a deliberate public entry boundary.
applicability: Excludes protocol/type adapters, stable public package
  entrypoints, dependency-injection boundaries, and wrappers enforcing policy.
purpose: Prevents dead abstraction and unnecessary indirection.
---
Migrated from `jev-pref.json` (`forwarding_abstraction`) and AGENTS.md De-slop.