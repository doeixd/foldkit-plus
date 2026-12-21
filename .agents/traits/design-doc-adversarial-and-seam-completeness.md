---
name: design-doc-adversarial-and-seam-completeness
subject: Design documents specifying a new representation, boundary, codec, or reader
requirement: Design documents for a new representation, boundary, codec, or
  reader must not propose parallel legacy representations beside a new one,
  executable wire metadata, new `own copy` seam cells without a decision row and
  differential law, or downstream caller workarounds instead of fixing the
  boundary. When the complete document or its review/seams sections are present
  in the excerpt, it must address all four adversarial checks (forgery/JS
  hostility, transform composition, seam duplication, wire surface) and state
  every touched seam concept with its kernel and agreement law. Do not flag a
  continuation excerpt solely because a section appears elsewhere in the file.
applicability: Applies only to design documents under `docs/design/*-DESIGN.md`
  (not TypeScript source files or general prose).
purpose: Catches structural design flaws on paper before implementation begins,
  preventing whole classes of soundness and security bugs.
---
Codifies Row 298 and Rule 47 from `docs/design/metakit/decisions/298.md` and `AGENTS.md`.