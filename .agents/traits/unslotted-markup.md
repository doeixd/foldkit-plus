---
name: unslotted-markup
subject: Package view components under `packages/*/src` rendering DOM elements
requirement: Every element drawn by a package view component must receive its
  attributes from a slot builder's `.attrs(...)` rather than drawing unslotted
  elements (`h.span([], ...)`) or bare `h.DataAttribute(...)` hooks.
applicability: "Applies to package view code under `packages/*/src`. Excludes
  examples, tests, documented unstyled structural wrappers (such as `display:
  contents` edit wrappers), and application-owned Block views."
purpose: Ensures every part drawn by a reusable package view remains styleable
  through Slots.
---
Migrated from `jev-pref.json` (`unslotted_markup`).