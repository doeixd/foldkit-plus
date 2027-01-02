---
name: theme-tokens-and-longhand-states
subject: Styling, themes, and CSS rules in Foldkit UI packages and examples
requirement: Read style values through `Theme.ref` tokens rather than hardcoded
  theme literals, compose stylesheets through `Style.stylesheet` cascade layers,
  write CSS longhand properties inside state rules so shorthands do not reset
  base longhands, and do not add standalone `.css` files in examples.
applicability: Applies to styling code under `packages/*/src` and `examples/*`.
purpose: Keeps themes overridable, cascade order deterministic, and state styles
  free of shorthand reset bugs.
---
AGENTS.md ('Styling, themes, and tokens') and `docs/agents/styling.md`.