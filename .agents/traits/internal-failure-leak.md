---
name: internal-failure-leak
subject: Public or client-facing error responses and failure values
requirement: Public and client-facing failures must not expose raw internal
  details such as stack traces, database or provider errors, raw queries,
  filesystem paths, or secret configuration.
applicability: Applies across public and client-facing boundaries. Internal
  logging and deliberately defined public error codes or messages are allowed.
purpose: Protects internal implementation details and secrets from leaking
  across trust boundaries.
---
Migrated from `jev-pref.json` (`internal_failure_leak`).