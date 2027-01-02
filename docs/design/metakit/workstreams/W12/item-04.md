# W12 item 4: A transition algebra

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 4". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-26).** In progress. [The design note](../../transition-algebra-DESIGN.md) was drafted, and its review by the other model family asks for a rework: a composed step is a sequence of item 76's step plans, not one step's terms put into the other's. It is rewritten after item 76's step 0. `Transition` exports no independent or sequential composition; `Machine.phases` has `choose` only.

Independent composition (two steps against one pre-state merge disjoint writes, and reject overlapping writes unless an explicit order is given; disjoint writes alone do not prove commutativity, so read and write interference counts), sequential composition, and choice (§5.2's `choose`). Construction-time failure for overlapping writes inside one arm (`#612` body §3). A type test that rejects an overlapping write at its line. Relates to K3, K14 and `Transition.commutes`.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the algebra and its laws.

*Note (2026-12-15, [row 265](../../decisions/265.md) B).* Independent composition reads one sentence that `semantics.md` owes: what `Pairs.commutes` answers (one state, the same emitted records without regard to order and with multiplicity, the same refused steps). The algebra's law for "independent" is stated against that sentence, not against the code's comments.

**Sharpened (2026-12-18, `#848` §4; [row 279](../../decisions/279.md) A).** Independent composition's law is stronger than commuting, and the note states it: the merge of the two steps' writes, each computed on the state before, is the state either order leaves, with the same emitted records and the same refusals. Two steps that each add a member to one set commute and cannot be merged from one snapshot (*corrected 2026-12-23:* this said two increments of one counter, which do not commute, since near the edge of the safe range the order decides which is refused). The law holds where each step's reads are apart from the other's writes, and a step's reads include what its state Schema's rules read (row 215), so two writes to different fields under `a + b <= 10` are not independent. A pair with dynamic keys carries the condition to check before merging, and runs in sequence where it fails. The claim is Exact under the outcome (row 273), its evidence is the prover's or the walk's (row 274), and it is what a host reads to run two steps beside each other; MetaKit schedules nothing. *Added to the done-when:* a generated test compares the merge with both orders on every pair the composition admits, drawing the one-set pair, the cross-field rule and a dynamic-key pair a counted number of times; the design review answers whether a step's footprint holds its Schema rules' reads today.

**The laws (2026-12-23, [row 319](../../decisions/319.md) D).** The design note starts from these. Two composed steps are the same where they leave the same state, emit the same records and refuse the same cases, for every state, input and supplied value their Schemas admit. Which case is refused is compared, and not the reason: two orders may refuse one case for two reasons.

*Meant to hold, each a generated test:*

- **One after another** (`a` then `b`): grouping does not matter, and the step with no condition, no write and no record changes nothing on either side. It is one step: where `b` refuses, nothing of `a` is kept. Grouping holds only if the state's rules are checked after every single step or only at the end, never at the places the grouping happens to give.
- **Either** (`p ? a : b`, with a condition of its own, asked of the state before): what follows may be moved inside, so `(p ? a : b) then c` is `p ? (a then c) : (b then c)`. The condition is `p` and not `a`'s own: `a then c` has a narrower condition than `a`, and would pick the other arm.
- **Side by side** (`a` beside `b`): neither grouping nor order matters, with emitted records compared as a bag. It is `a` then `b` and it is `b` then `a`. Where two dynamic keys turn out to be one key, it refuses. Running the pair in sequence there, as row 279 A lets a host do, is the host choosing an order, and is outside this law.

*Look true and are not, each a kept counterexample:*

- Commuting is not being independent: the two additions to a set above.
- A step that writes and emits nothing is not the step that changes nothing: its condition may refuse.
- One step after another is not two steps run. `Pairs.commutes` speaks of two steps run, where a refused one is passed over and the other still runs. A composed step refuses whole.
- What comes before may not be moved inside a choice as it stands. `a then (b or c)` asks its condition of the state `a` leaves, so moving `a` inside needs that condition restated over `a`'s writes, or refused by name. Even where `a` writes nothing the condition reads, `a` may refuse before the condition is asked.
- Choice does not try the next arm when an arm refuses. `Machine.phases` takes the first arm whose condition holds, and that is the meaning kept here.

*For the note to decide:* whether the state between `a` and `b` must itself satisfy the state Schema's rules (two steps run require it, one step need not); how independence asks what a state's rules read, which `Footprint.of` does not hold and `transitionCommutes.ts` works out for itself (`checkedAcross`); and what a composed step's hash is, so that two groupings of one composition are one or are plainly two.

*What it is for:* the successor merges updates of one frame and replays offline edits by the third law, and the prover shows a rule kept by a whole workflow from its parts. An undo is no part of this item: a step has no inverse in general, and `#725` holds the claim that one unary operation undoes another.
