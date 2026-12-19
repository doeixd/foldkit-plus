# What must a page keep to take its next step?

When you send a [closed dialog](../../examples/metakit/src/dialogVariants/index.ts) to a browser, the button that discards a draft is invisible. Can you leave its code behind? Open the dialog, edit the draft and ask to close it. Now the button can appear. Without a way to open or otherwise enter editing, you can leave the discard step out.

If you build the server code that lets someone continue in the browser, you need to decide which steps can still happen. A *slice* is the state you keep to run them. A missing field can let a write succeed when it should fail. An extra field can disclose someone else's data.

## Which messages can still arrive?

Start with a decoded state at the point you want to resume, and references to the machine's named transitions (its arms). Include every message the page can offer, even in later views, and any answers already in flight. A view that can mount later counts even when it produced no initial HTML. Unknown sources mean all arms.

Each message selects one arm. In the example the current mode, or phase, is Closed. Offer Open, Edit, RequestClose and Discard. Open copies saved text into the draft, Edit changes it, and RequestClose can enter Confirming where Discard runs. Keep all four arms and the saved text and phase. Remove Open and only the phase label is needed to reject the others, unless a pending reply can get you into Editing.

A transition can emit a record asking the host to do work. The host knows what messages that work can send back. Each reply declaration pairs `emit`, the actual record definition from the arm's `emits` array, with `answers`, a list of arm references. An empty list declares a terminal notification. A missing declaration means any arm, including an answer that only the host can send.

Check references by identity and reject conflicting declarations. This keeps routing out of the record's payload and allows cycles without forward references. The host (the application running the work) must enforce its declarations and check who may send each message. Include the machine's own declared answers to running work and internal reactions as candidates even without an emit.

Compute a fixed point, the first set to which neither of these rules adds anything.

1. A possible message can reach its arm when one of the phases it can leave is possible. An arm with no phase condition is eligible immediately. Start with the current phase. Keep every destination of a possible choice, even if a condition (the guard) might fail.
2. A reachable arm adds every possible reply to its emits. Reconsider waiting messages in newly possible phases, and new messages in phases already seen. An unknown reply or a write that can change the phase in an unrecorded way includes all arms regardless of phase. Do the same for inconsistent phase metadata or labels containing NUL or lone surrogates, since reference equality can refuse or normalize them.

The sets of messages and phases only grow and the machine is finite, so the computation stops. Induct on a walk. The next message was offered initially or is a reply, and the current phase was present initially or entered by an earlier step. Both facts therefore occur in the fixed point. A refused step changes neither.

An included arm can still fail. A message excluded solely by phase can only fail its phase test on valid input. Keep the field naming the phase (here `phase._tag`) to make that test even when no arm can run. The host keeps its origin, input and supplied-value checks before that test. Dropping the entire message case would incorrectly report an unknown message.

## What does one step need?

Use the existing [footprint](../../packages/metakit/src/footprint.ts), which lists definite and possible reads and writes. Restrict it to state. Input and host-supplied values arrive with the step. Include the guard, right-hand sides, conditional emits and their fields. Unknown reads require the whole state. A `Transition.opaque` step's callback is trusted to stay within the reads it declares. An `Expr.opaque` term inside a guard, write or emit reads the whole state, even when it declares its reads.

Keep the old write targets too. The [reference step](../../packages/metakit/src/transitionStep.ts) distinguishes absence from a stored null and keeps the previous representation. Detecting an unchanged write requires the previous value.

Copy ordinary record paths selectively. Treat lists and values with a special runtime representation as units and check permission for the entire unit. Updating a row by key needs the ordered collection and its key index. To rebuild the index from serialized rows, use the instructions derived from the state Schema for replaying writes, called the hold plan.

For each reachable writer, ask the existing dependency graph which derived expressions (bindings) its writes can invalidate. Take their remaining reads too, including operands the writer never touches. A total that multiplies quantity by price needs the price even when only quantity changes. This closes the slice in one pass because these expressions read state directly. Unknown dependencies require the whole state.

Report the operators, list computations (folds) and callbacks required by each arm and its affected expressions. The host supplies their code.

## What can this principal see?

The server supplies typed paths paired with rules of a policy over the state and the person requesting it (the principal). Require an explicit grant covering each retained path. A grant covers its whole subtree, so disallow overlapping declarations. Only a concrete true from [Policy.allow](../../packages/metakit/src/policyRun.ts) grants access. Check afresh wherever execution pauses (the cut). A private phase cannot be used to reveal which arms were omitted.

Compare permission paths by literal prefix. A field called `*` cannot grant its siblings. Widen ambiguous wildcard reads to their parent and a read of the entire transition environment to the whole state. A public child cannot authorize its parent.

Check original guard operands before simplifying anything. A required private read returns a named `PrivateOperand` failure identifying the arm and path for the server. Run that step on the server or change its inputs. Never send a partial success. The same check applies to emitted fields, previous targets and affected bindings.

First check permission for both quantity and price. If no reachable write can change a price of 3, replace quantity times price with quantity times 3. The [specializer](../../packages/metakit/src/exprRead.ts) returns this simplified expression (the residual) and a receipt recording how it simplified the expression. The price is now a literal in the residual and may also appear in the receipt. Only quantity needs to remain in state for this expression.

Only specialize affected bindings. A computation specialized with private values belongs entirely on the server, even if it now has no reads. Start from trusted, unspecialized definitions. A literal does not say where its value came from, so `Expr.specialize` and `Expr.residualize` record the nodes they build, and the planner refuses a binding holding one of them, even inside a larger term. A value written into a definition by hand, as `Expr.lit` or through `Node`, is not detected. Never copy server-only bindings, policies, the machine or arbitrary external receipts into the result.

Require the policy and each grant to start at the machine's state Schema. A narrower Schema could otherwise give permission for the whole state by accident. Once authorized, remove references back to the root Schema before specialization. A receipt may record an unresolved path. Even an expression counting related rows can carry the parent's Schema, including unrelated literal values and examples. Keep a path's Schema only when its value is among the authorized reads.

## What would disprove this design?

Run generated message sequences (walks) on the dialog and a keyed list. Count reached arms independently and check inclusion. At every cut, plan again and run every remaining step from both states. Compare refusals with reasons, ordered observed writes, emitted records, affected values and state projected onto the retained paths. Exercise successful writes, no-ops and refusals.

Count retained state fields beyond those read by the steps left after the cut, by full path: the phase's tag and its draft are two fields, and a held list is one. Check at each cut which fields may go unread, and sum the count over every cut against a ceiling, so one more field at any cut shows. In the [dialog](../../examples/metakit/test/resume-dialog.test.ts), saved text and the draft may go unread only when some arm is reachable, since every arm writes the phase and Open, RequestClose and Save read saved text. With no arm reachable, only the tag ships. In the [keyed list](../../packages/metakit/test/resume.test.ts), the list and the notification stamp may go unread, since a refused change reads only its limit. With no steps left, the tag or limit can go unread too. The price folded into code is outside this count.

Preserve references to retained values in memory. JSON round trips test independently constructed data only. Arbitrary object sharing can affect identity-based write detection and JSON loses it.

Put a unique string in a field outside the reachable reads. Specialize a server-only expression with that value and prove the literal really contains it. Search the returned slice, residual terms and receipts for that string with a deep walk that also enters `Set` and `Map` members, with a live expression present. Require refusal when a reachable guard needs the field, and when a binding a reachable arm affects was specialized under it.

## Admission and limits

This is an internal server reader for [item 14](./metakit/workstreams/W12/item-14.md) under [§4.3 and §7](./metakit-PLAN.md). The existing graph considers every writer. Static pruning alone knows neither future replies nor permission. The dialog and keyed-list walks exercise the reader. The next consumer is the successor's cold resume experiment. No kernel form, public export, wire protocol or evaluator changes. No page entry imports this reader, so it adds no page code. Measure type instantiations and page cost before exposing an entry.

Revisit whole-list retention when a measured excess warrants a finer representation that preserves membership, order, refusal and observed writes. For the host's message checks and the separate wire boundary, see the [resume design](./resumable-DESIGN.md).
