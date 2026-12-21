---
name: design-doc-adversarial-and-seam-completeness
subject: Design documents specifying a new representation, boundary, codec, or reader
requirement: Every design document for a new representation, boundary, codec, or
  reader must explicitly address all four adversarial checks (forgery and JS
  hostility, transform composition across
  lift/each/states/compile/load/history/migrate/residualize/prove, seam
  duplication with zero new `own copy` cells, and wire surface with no
  executable or redundant metadata), state every seam concept touched with its
  kernel and agreement law, and reject parallel legacy representations or
  downstream caller workarounds in favor of unifying the representation or
  fixing the boundary.
applicability: Applies only to design documents under `docs/design/*-DESIGN.md`
  (not TypeScript source files or general prose).
purpose: Catches structural design flaws on paper before implementation begins,
  preventing whole classes of soundness and security bugs.
---
Codifies Row 298 and Rule 47 from `docs/design/metakit/decisions/298.md` and `AGENTS.md`.