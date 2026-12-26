---
name: unvalidated-input-use
subject: Code paths consuming untrusted input from clients, wire payloads,
  external providers, files, or environment variables
requirement: Untrusted input must cross its declared validation or decoding
  boundary before branching on it, looking up keys with it, persisting it, or
  passing it into business logic.
applicability: Applies only to TypeScript production source across trust
  boundaries. Passing a raw value directly into its validator or decoder is
  compliant. Excludes Markdown documentation (`*.md`).
purpose: Ensures untrusted data cannot influence program control flow or state
  prior to validation.
---
Migrated from `jev-pref.json` (`unvalidated_input_use`).