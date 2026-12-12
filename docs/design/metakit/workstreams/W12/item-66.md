# W12 item 66: A step keeps its state a value of its Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 66". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-11).** Not started. Added by [row 215](../../decisions/215.md), which decides the question the provers' round-2 soundness pass left. Read: a step tests its input and supplied values with `admits` over a `Check` read once from their Schemas (`transitionStep.ts:83-88`, `checkOf.ts`) and tests nothing of what it writes; `Compile` lowers that check (`compileCheck.ts`); a bundle's write states its slot's kind and nullability; a refined struct's check is a `Schema.is` closure. Probed: a step stores null in an `Int` field, the checker then answers `True` to a goal false on that state, and `Schema.encodeSync` throws on it; a leaf check costs 7 ns beside a 17 µs step.

- *What:* the stage row 215 A describes, its refusal `Transition.Why.Invalid`, and every reader's form of it.
  - **(a) The reference.** The check and the rules above a target are worked out where the transition is built and carried on the write beside its hold plan. `stepWith` runs the stage after the writes. `checkOf` reads an `Expr.refine` rule as its term. Lifting, composing and attaching shift the check and add the rules above the lift. `semantics.md` §6 gains the stage, with a test per sentence (rule 19).
  - **(b) The lowered step and SQL.** `Compile` lowers the stage. `lowerUpdate`'s screen gains it. Both drop a check only on a fact of row 215 G, each fact with a generated Sound test. The stage is a step of the Schedule fact (compile-passes item D), so the first refusal agrees across readers.
  - **(c) The bundle and the corpus.** The host's check of each written value; a rule above a write as roots; the refusal where the profile cannot state one; `{ step: 'refused', reason: 'invalid' }` in the corpus, with cases that reach it (rows 103 and 110).
  - **(d) The provers and the checker.** Rule 24's generated test of a `True` about a transition reads "no admitted state gives `Invalid`"; a refuted arm's witness replays as that refusal; `proving-transitions.md` says what a proof now adds.
- *Needs:* nothing for (a). Compile-passes items C and D for (b). Row 215's design review before any of it. *Tier:* judgement for the refusal's shape and the bundle's form; ordinary for the rest.
- *Place in the order:* (a) in the soundness loop, ahead of features. All of it before item 63's design note fixes an outcome's refusal reasons, before items 16 and 46 record a history, before W4's next corpus and W6's host, and before W7's slice.
- *Done when:*
  - over generated transitions and Schema-valid states (the transitions search of the round-2 pass, with a bounded, an unbounded, a nullable, a literal-set and a refined target), every step that succeeds gives a state `Schema.is` accepts, and every step that refuses as `Invalid` is one whose unchecked result `Schema.is` rejects;
  - two writes that together keep a cross-field rule succeed, and either alone refuses, naming the rule's place;
  - `Transition.step`, the prepared interpreter, the lowered step, `Machine.each` over a row machine, a lifted transition and SQL's update give the same outcome on those cases, the first refusal included;
  - a bundle's host gives `invalid` on a null written to a non-null slot and on a text outside its literals, and the corpus counts the outcome as a shape reached more than zero times;
  - a lowering that drops a check does so only under a named fact, and a planted wrong fact fails that fact's Sound test;
  - on the keyed cart of 100,000 rows a one-row write stays within 1.1 times its time before the item;
  - the counter's and the cart's lowered steps are weighed before and after, and the growth is attributed by module;
  - type tests show an exhaustive match on `Why` must handle `Invalid`; a mutation spec; the changelog entry.
- *Reviewed* ([kinds](../../reviews.md)): a design review of row 215 before code; bout, mutations and Jev; a soundness review of the step after (a); a reader review of the lowered step and of SQL's screen after (b).
