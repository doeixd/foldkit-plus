---
name: application-transition-bypass
subject: Application Model state updates in Foldkit applications
requirement: Ordinary application Model state transitions must go through
  Messages and `update` (normally using `evo`) rather than calling
  `ModelRef.set`, `ModelRef.modify`, or `WritableProjection.set` directly.
applicability: Applies to ordinary domain behavior in applications. Excludes
  infrastructure checkpoint installation, restoration, and reconciliation that
  install already-derived values.
purpose: Preserves traceable, message-driven state transitions across Foldkit
  applications.
---
Migrated from `jev-pref.json` (`application_transition_bypass`).