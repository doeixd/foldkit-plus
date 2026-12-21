---
name: authorization-bypass
subject: Protected reads, writes, commands, or external effects guarded by
  capability or authorization checks
requirement: No code path may reach a protected operation while skipping its
  required capability or authorization check.
applicability: Applies to code implementing or invoking operations identified as protected.
purpose: Prevents unauthorized state changes, data disclosure, or effect execution.
---
Migrated from `jev-pref.json` (`authorization_bypass`).