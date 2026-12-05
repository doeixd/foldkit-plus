# foldkit-form

Checked against `foldkit-form` 0.14.0, `foldkit-mixins-form` 0.16.0 and `foldkit-form-recipes` 0.7.0.

A form as a Submodel: built from the input an operation accepts, holding what
the user is typing, and handing the parent a decoded value once it is valid.
Field state is Foldkit core's `foldkit/fieldValidation`; the form is a
`foldkit-bundle` Bundle. **Headless**: it describes each control and draws
nothing; `foldkit-mixins-form` draws it (see [Drawing it](#drawing-it)).

## Ownership

| Fact | Owner |
| --- | --- |
| What may be submitted, and when it is valid | the input `Schema.Struct` |
| What each input key means | `Entity.input` (see [entity.md](entity.md)) |
| The draft in each control and its validation state | `foldkit-form`, in the parent's Model |
| What a submitted value does (Remote mutation, Sync op, `update`) | the parent, in `onOut` |
| Whether a submit is in flight, and its failure | whoever performs it (Remote's ledger, by request id); the view draws it, the form keeps no copy |
| A relation picker's options | the application; the form names the target Entity |

## Mental model

```text
Schema.Struct + Entity.input ──► Form.make ──► controls (draw these)
                                          └──► bundle
   Changed ──► validate the draft against the key's own input schema
   Submitted ──► every key valid, whole input decoded, the row's invariants hold ──► out Message { value }
```

A draft is what the control holds: a number being typed is text, an unchosen
relation is `""`. It becomes a value only when checked. An invariant calling a
primitive operator is judged by `Form.make(name, input, { operators })`
(`Operators.kernel` by default); one the table lacks is left to the server.

## Minimal example

```ts
import { Schema } from 'effect'
import { Bundle } from 'foldkit-bundle'
import { Entity } from 'foldkit-entity'
import { Form } from 'foldkit-form'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

const Post = Entity.define(
  'Post',
  Schema.Struct({
    id: Schema.String,
    title: Schema.String.check(Schema.isMinLength(1)).annotate({ title: 'Title' }),
  }),
)

// The operation's input, declared once. Give the same value to the operation.
const RenameInput = Schema.Struct({ id: Schema.String, title: Post.fields.title.schema })

const Rename = Form.make('Rename', Entity.input(Post, RenameInput))
// A form that writes no Entity: Form.make('Search', Form.input(SearchInput)).

const Slot = Bundle.declare(Rename.bundle, 'rename')
const Model = Schema.Struct({ ...Slot.fields, saved: Schema.Array(RenameInput) })
const Message = defineMessageUnion({ ...Slot.cases })

const Page = Bundle.parent({ Model, Message })
const RenameForm = Page.at(Slot, {
  onOut: submitted => model => ({
    model: modifyFields(model, { saved: saved => [...saved, submitted.value] }),
  }),
})
```

## Common tasks

- **Dispatch from a view:** `Rename.Message.Changed({ key, value })`,
  `Toggled({ key, choice? })` (a press on a flag or one choice, applied to the draft
  as it lands, so presses faster than a frame all count),
  `Blurred({ key })`, `Submitted()`, `Reset()`, `ValidatedAll()`, wrapped in the placement's
  Message (`Message.GotRenameMessage({ message })`).
- **When a failure shows:** an edit validates its key at once; a blur validates
  nothing, so tabbing through a field never says `Required`; a submit validates
  every key and sets `model.attempted` (`form.attempted(model)`; `Reset` and
  `fill` clear it), after which `FormView` draws its list of fields to fix.
  `Validated({ key })` checks one key on request (a stored value
  shown by `fill`, which validates nothing).
- **Posting without scripts:** `foldkit-mixins-form` names every control by
  its key (`name=<key>`; a relation picker's checkboxes also carry `value`), so
  a plain form post carries the drafts.
- **Draw it:** `Rename.controls` is the keys in order, each with `control`
  (`Text`, `Multiline`, `Hidden`, `Number`, `Toggle`, `Select` with `options` (string or number
  literals; the value is the option itself), `Choices` with `options` (any number
  of them), `RelationOne` / `RelationMany` with `target`), `label`, `description`,
  `required`, and the Entity `member`; `Rename.controlsByKey.title` is one by
  key, for a view that places each field itself. Read a key's state with
  `Rename.field(model.rename, key)` and `foldkit/fieldValidation` (`match`,
  `isInvalid`); cross-key failures are in `model.rename.errors`.
- **Choose a control:** `Form.make(name, input, { inputs: { body: Input.multiline() } })`
  for this form; `Entity.annotateMembers({ body: Input.of(Input.multiline()) })`
  for the member everywhere. Otherwise: the relation the key writes, then the
  schema's shape. No match throws at `Form.make`, naming the key.
  A key holding ids that is not a relation: `Input.relationOne(Author)`,
  `Input.relationMany(Tag)`. An array of literals is a choice of any number of
  them; a set the schema cannot spell takes `Input.choices([1, 2])`.
- **Label:** `Schema.String.annotate({ title, description })` on the input key or
  the Entity field. A relation takes `Form.label('Author')` as Entity metadata.
- **Ask something outside the form** (is this slug taken?): `checks: { slug: (slug, { values }) => Effect }`
  answering an error message or `undefined`. It runs after the key's schema passes
  and gets the decoded value; the key reads `Validating` meanwhile; a stale answer
  is dropped; `debounce` (default 300ms) rests a key before asking. A submit during
  a check sets `submitPending` and goes out when the last check passes. The check's
  requirements become the Bundle's — but a check that needs something must be added
  with the `Form.checks` step (`form.pipe(Form.checks({ slug: ask }))`), not in
  `Form.make`'s options, where `R` infers as `never` and the check is refused.
  The ask is the Command `form.Check`; a test resolves it with
  `Command.resolve(form.Check, form.Message.Checked({ key, draft, error }))`. The
  Command's own answer also carries the `values` and `subject` it read; one about
  values or a subject the form no longer holds is asked again, and a waiting submit
  waits for that.
  `{ values }` is what else decodes; `{ subject }`
  is what the form edits but its values do not carry (a post's row id), set once with
  `Message.About({ subject: { id } })` and read with `form.subject(model)` — `{}` while
  the form creates. It survives `fill` and `Reset`.
- **A relation with too many targets to list:** `inputs: { authorId: Input.search() }`.
  The form holds the typed text (`Message.Searched({ key, text })`,
  `form.search(model, key)`); read it as the input of the query that lists the
  choices. `foldkit-mixins-form` draws the search box.
- **A control of your own** (date, rich text, money): controls are one primitive,
  `{ kind, draft, shown, searches, data, parse?, parseList?, format? }`, and the
  shipped kinds are made the way yours is:
  `const Cents = Input.kind<{ currency: string }>('Cents', { draft: 'text', parse, format, unparsed })`,
  then `inputs: { cents: Cents.of({ currency: 'USD' }) }` and `Cents.is(control)`.
  `parse` reads a text draft as a value, `parseList` reads a list draft the same
  way, and `format` is the other direction: the text a value is shown as when the
  form is filled with it, so a stored `1234` reads as `'12.34'`. Without it a
  filled value shows as `String(value)`. `format` is never called while someone
  types, so a caret and a composition are not disturbed. A hook a draft can never
  reach is a type error: `parse` and `format` are a text draft's, `parseList` a
  list draft's.
  Draw it with `FormView.define(form, { renderers: { Cents: ctx => ... } })`; the
  same table replaces a shipped renderer.
- **A control with a Model of its own** (a color picker with a popover, a page
  builder, a rich-text editor): `Input.bundle('ColorPicker', { bundle, value, fill, settled?, busy? })`
  (`busy`: work the value waits on, such as an upload; a submit waits for it, as for a check, in a row too; `busy` without `settled` is a type error)
  over an ordinary Bundle. The key's draft is the Bundle's Model
  (`model.fields.color.value`, typed); `form.control('color').send(message)`
  wraps one of its Messages as the form's `Control`; its Commands,
  Subscriptions and Resources become the form's. A Message is an edit (validated,
  autosaved by CMS) only when it changes `value(model)`. `FormView` draws it with
  the Bundle's view unless a renderer names its kind; a renderer gets
  `bundle: { model, send }`.
- **Finish a form made elsewhere:** every option is a pipe step giving a new form:
  `AuthorForm.pipe(Form.inputs({ bio: Input.multiline() }), Form.checks({...}), Form.messages({...}))`;
  also `Form.nested` and `Form.debounce`. Keys are checked against the piped form.
- **One bag of words:** a form's `messages`, the drawn form's `words`, and the
  drawn list's `words` are text with blanks (`'{label} is required'`,
  `'Add {label}'`) and share no key, so `const words = {...} satisfies FormMessages & FormViewWords & ViewWords`
  serves all three. Never put a function in a placed view's inputs below the top
  level: Foldkit throws.
- **A key written from another until the author writes it** (a slug from a title):
  `inputs: { slug: Input.following('title', slugify) }`. Emptying it hands it back;
  a form filled with a value for it does not follow; `form.isFollowing(model, key)`.
- **Word or translate it:** put a rule's words on the rule
  (`Schema.isMinLength(3, { message: '…' })`); give `Form.make` a `messages`
  option for the form's own (`required`, `unparsed`), a rewrite of Schema's
  (`invalid(field, message)`), and cross-key failures (`form(message)`).
- **Carry a key without showing it** (the id being edited):
  `inputs: { id: Input.hidden() }`, then set it with `fill`.
- **Read a key as a view shows it:** `Rename.field(model.rename, key)` gives
  `Field<Draft>` with its marks applied; `model.rename.fields.title` is the key's own
  validation, typed to its key, without the marks.
- **Edit existing values:** `RenameForm.helpers.fill({ id, title })` is an
  `Update.Step` of the parent; keys not passed keep their draft. With Remote:
  load `Data.get(Entity.selectFor(Rename.input), id)`, then
  `fill(Entity.valuesFor(Rename.input, loaded))`.
- **Judge invariants over the row it edits:** `Rename.over(model, Entity.rowFrom(Rename.input.entity, loaded))`
  keeps the encoded row (`model.over`, an `Option`; `fill` keeps it, `Reset` drops it).
  Invariants are then judged over the row with the values laid over it, transitions
  included, on each edit once every key setting a member (field or relation) the rule reads is edited
  (`model.reached`), never on a blur, and in full on submit. Load what they read with
  `Entity.selectFor(input, { also: Entity.judgedBy(input) })`. `Crud.editor` does both.
- **Enable the button:** `Rename.canSubmit(model.rename)` (true while a check
  runs; the submit waits). **Valid right now:** `Rename.isValid(model.rename)`.
  **Read what a submit would send:** `Rename.value(model.rename)` is the decoded
  input as `Some` when every key and row is valid as it stands, `None` otherwise
  — what a parent that submits several forms reads per form.
  **Show every error without submitting** (a page that submits several forms
  itself): `Message.ValidatedAll()`.
- **Optional keys:** `Schema.optionalKey` / `Schema.optional` left empty are
  valid and absent from the value; a key typed `Option` (`OptionFromNullOr`) is
  edited as the value it holds and submits `Option.some` / `Option.none()`.
- **Put a server's error on a key** (a unique index, a rule only a server knows):
  `Message.Refused({ key, error, value })`, `value` being the key's value in the
  submit refused. While the key still holds it, it reads invalid with that reason
  (a mark in `model.marks`, shown by `form.field`), and a submit stops until the
  next edit of any key clears it; a key changed meanwhile drops the Message.
  Invariant failures are marks the same way. `Checked` will not do: it only
  answers a check the form itself started.
- **Show a stored Model again:** `form.settled(model)`; a check that was running
  when it was stored never answers, so its key reads `NotValidated`.
- **Save unfinished work:** `form.partial(model)` is the value less every key that
  is not valid yet; `form.value` is all or nothing.

## Drawing it

`foldkit-mixins-form` draws the form as plain, accessible HTML with every element
a `foldkit-mixins` Slot. It holds no state and dispatches only the form's own
Messages. `Rename` is the form from the minimal example.

```ts
import { Bundle } from 'foldkit-bundle'
import { Style } from 'foldkit-mixins'
import { FieldSlots, FormSlots, FormView, type FieldInput } from 'foldkit-mixins-form'

const Field = FormView.field(Rename).pipe(
  Style.attach(
    Style.forSlots(FieldSlots)({
      root: Style.class('field'),
      text: Style.whenInput<FieldInput>(input => input.invalid, Style.class('is-invalid')),
    }),
  ),
)
const View = FormView.define(Rename, { field: Field }).pipe(
  Style.attach(Style.forSlots(FormSlots)({ root: Style.class('form') })),
)

// Place this Bundle instead of `Rename.bundle`.
const Drawn = Rename.bundle.pipe(Bundle.withView(FormView.submodel(Rename, View)))
```

Render the placement with `placed.view(model, h, { options, words: { submit: 'Save' } })`.
`options` is keyed by the form's keys and supplies each relation picker's
choices (`{ value, label }`); loading them is the application's query.
`locked: ['ownerId']` draws those keys `disabled` (a key the person may not set; a hint,
the server still checks). `submits: false` draws no submit button, for someone who may
not submit. `FormView.define(Rename)` alone is a complete unstyled form. `words.none` words the
blank choice of a picker; a chosen value the choices lack is shown as `? value`. `FieldSlots`: `root`,
`label`, `description`, `error`, `checking`, and one per control kind (`text`, `multiline`,
`number`, `date`, `decimal`, `toggle`, `select` with its `option`s, `choices`, `choiceLabel`, `choice`), plus `control`, `search`, `more` (the
"Show more" button under a picker the view's `more` input names, typed by the form's relation keys), and
`group`/`affix` for a renderer's control with text beside it. `FormSlots`: `root`, `errors`,
`failure`, `summary` (with `summaryTitle`, `issues`, `issue`, `issueLink`), `submit`, and for nested
rows `group`, `legend`, `row`, `add`, `remove`. After a submit (`form.attempted`), while any
field is invalid, `summary` lists each one above the submit button as a link to its control
(`href="#id"`; a press focuses the control and sends `FollowedIssue({ id })`, which changes
nothing), worded by `words.summary` (`Check these fields:`) and `words.issue`
(`{label}: {error}`), a row's field named with its row by `words.inRow` (`{row}, {label}`).
A form of one control draws no list. The view owns `id`, `label for`, `aria-invalid`,
`aria-required`, `aria-describedby`, and `role="alert"`: on the list while it shows, else on
each field's error; a Behavior that supplies one of those throws a two-owners conflict at render.

While a key's check runs, its field draws a `checking` line (`role="status"`,
words `words.checking`) and its `root` carries `data-validation` with the
field's state. While submitting, the `form` is `aria-busy` with
`data-submitting`, and the button reads `words.submitting` and is
`aria-disabled` (still focusable; a press reaches a guard that ignores it). The
form counts a submit waiting on a check itself; whether the write the value
started is answered is Remote's, read by its request id, never a flag of your
own: `Crud.editor` passes it (see [crud.md](crud.md)), and a page that mutates
in its own `onOut` keeps the request id and passes `submitting:
Data.mutation(model, requestId)._tag === 'Pending'`. Busy ends at the answer.
The generated submit button is never natively `disabled`: it is `aria-disabled` while the
form cannot submit, so Enter, even one sent before the frame that enables the button, always
reaches `update`, which refuses it from the Model (every key marked, errors shown, nothing
submitted) or accepts it. Focus to the first missing key is the page's. A style of your own on
the `submit` Slot matches `[aria-disabled="true"]` as well as `:disabled`. A form made with
`submitWaits: false` refuses a submit while a check runs (default: it waits) and its
`canSubmit` is false then; `FormView.submodel`'s `canSubmit` option only marks the button.
The view input `saved` is deprecated and has no effect.
`failure: { error, retry }` draws why the write did not land in the `failure`
Slot (`role="alert"`): a refusal naming no key (one naming a key goes through
`Message.Refused`), or a failure, after which `retry` makes the button read
`words.resubmit` (`Try again`).

The views ship unstyled; `foldkit-mixins-form/recipes` (beside `foldkit-mixins-ui`)
has a look for each: `Style.forSlots(FieldSlots)(Field({}))` (label over control,
the field's lines under it, mixins-ui's field looks on its controls, a failure in
the error's ink) and `Style.forSlots(FormSlots)(Form({}))` (fields in a column, the
submit as the primary button, as wide as its words). Adjust with `.extend`.

To draw every field through `foldkit-mixins-ui`'s components, the optional
`foldkit-mixins-form/ui` entry exports `renderers(styles?)`, a renderer for every
shipped kind: `FormView.define(Rename, { renderers: UiForm.renderers({ input,
textarea, select, checkbox, checkboxGroup }) })`, each style optional and for that
component's Slots (`Recipes.Input()` and the like). The field around each control,
its name, id, accessibility state and Messages are the plain path's; Toggle and the
choice kinds are `role="checkbox"` buttons that post through hidden inputs. A
FieldSlots style for a control the table draws (`text`, `select`, …) no longer
reaches it; the label, description, checking line and error keep theirs.

For one key in a custom layout, the same entry exports
`field({ toMessage, inputStyle, textareaStyle?, draw?, words? })`, a
`FormView.fields` override for Text/Multiline; its checking line reads `words.checking`. Install `foldkit-mixins-ui` and `@foldkit/ui`;
styles target their Input/Textarea Slots and read the field's state. It preserves
Changed/Blurred dispatch, name, required state, hints, checking and errors.
`draw` receives label/control/description nodes and `field` for a custom layout;
other control kinds need the default renderer or a separate override. Custom
submit buttons use `Button.view`; this integration does not replace the generated
view's native button. Real adopters:
https://github.com/doeixd/foldkit-plus/blob/main/examples/foldkit/form/src/main.ts
and https://github.com/doeixd/foldkit-plus/blob/main/examples/foldkit/auth/src/page/loggedOut/page/login.ts.

## Recipes: dates, times, amounts, text-shaped keys and an image

`foldkit-form-recipes` holds the controls whose parsing is easy to get wrong. A
recipe is `{ control, display }`, made from one set of options: `control` goes in
a form's `inputs` (or `Input.of`), `display` in `Display.of`.

```ts
import { Schema } from 'effect'
import { Form } from 'foldkit-form'
import { FieldRecipes } from 'foldkit-form-recipes'
import { renderers } from 'foldkit-form-recipes/html'
import { FormView } from 'foldkit-mixins-form'
import { CalendarDate } from 'foldkit/calendar'

const due = FieldRecipes.date() // a CalendarDate key, edited as YYYY-MM-DD
const startsAt = FieldRecipes.dateTime({ stored: 'instant', zone: 'Europe/London' })
const MeetingInput = Schema.Struct({ due: CalendarDate, startsAt: Schema.String })
const Meeting = Form.make('Meeting', Form.input(MeetingInput), {
  inputs: { due: due.control, startsAt: startsAt.control },
})
const MeetingView = FormView.define(Meeting, { renderers: renderers() }) // date and datetime-local inputs
```

- `date()`: value `CalendarDate` (`Calendar.CalendarDate` or
  `CalendarDateFromIsoString`); anything but `YYYY-MM-DD` reads `Enter a date`.
- `dateTime({ stored: 'local' })`: the value is the wall-clock text, kept as typed.
  `{ stored: 'instant', zone }`: an ISO instant, shown and read in the IANA
  `zone` (a parameter, never the runtime's); a time the clocks skip is refused, a
  repeated one reads as the earlier unless written with its offset
  (`2026-11-01T01:30-05:00`, how a filled later one is shown, as text), and an
  unknown zone throws at definition. A fill throws for an instant no draft holds
  unchanged: finer than a millisecond, or naming a date that does not exist.
- A fill with a value of the wrong form throws, naming the key. `locale` changes
  only what a display says.
- `email()`, `url({ protocols? })` (https/http by default), `tel()`,
  `password({ purpose: 'current' | 'new' })` and `slug(from, { prefix? })` keep
  what was typed; their renderers set the input type, `autocomplete` and keyboard.
  A slug's control is a `ControlChange` (form `inputs` only); a password has no
  reveal toggle and is hidden in a list.
- `money({ currency, unit: 'minor' | 'decimal', locale?, negative? })`,
  `decimal({ scale })`, `percent({ unit: 'fraction' | 'points' })`: read and shown in
  the locale, exact (minor units are integers, `'decimal'` is text), in its own
  currency or percent format (`de-AT`, `fr-CH`, rtl locales round-trip); grouping
  other than the locale's, extra decimals, an unasked-for minus and a value a
  double would round are refused. A bad scale or a malformed currency code throws when
  the recipe is made.
- Kinds are named `'FieldRecipes.Date'`, `'FieldRecipes.Money'`, …, so an
  application's own `Date` kind does not meet a recipe's renderer; the kinds
  themselves are `FieldRecipes.Kinds.Date` and so on (`FieldRecipes.Kinds.Date.is(control)`).
- `foldkit-form-recipes/ui`'s `renderers({ input? })` draws the same inputs under
  `foldkit-mixins-ui`'s Input Slot, beside `UiForm.renderers(...)`.
- `foldkit-form-recipes/image`'s `image({ id, url?, headers?, words?, styles? })` is a
  key holding the `HashedAsset` the upload route keeps. Its control is a Bundle:
  `Empty -> Sending -> Kept`, Cancel back to `Empty` (aborting the request), a
  refusal `Refused` with Try again; only `Kept` is a value. It is `busy` while it
  sends, so a submit waits for it. The page's session cookie answers the
  route's `UploadPolicy`: never a deployment secret in `headers`. As a Bundle
  control it takes no `check` and cannot sit in a nested row.
- `foldkit-form-recipes/file`'s `file({ id, url?, accept?, maxBytes?, headers?, words?,
  styles? })` is the same control for any file, holding the `FileAsset` the file route
  (`/_media/files`) answers; `accept` filters the picker only, `maxBytes` (20 MB) refuses
  a larger file before sending. The saving mutation stores `keepOrClaim(held, submitted,
  owner)` (`foldkit-media/server`), never the submitted facts.
- Every recipe through a real form, as a trace and a page each:
  https://github.com/doeixd/foldkit-plus/blob/main/examples/fields/README.md

## Nested input

A key mapped with `Relation.nested(relation, input)` holds rows of a form built
from the nested input: exactly one (a required `one`), none or one (a `one`
admitting `null`/`undefined`), or any number (a `many`).

<!-- docs-check
const CommentFields = Entity.define('Comment', Schema.Struct({ id: Schema.String, body: Schema.String }))
const Blog = Entity.relate(
  { Comment: CommentFields, Post: Entity.define('Post', Schema.Struct({ id: Schema.String, title: Schema.String })) },
  { Post: { comments: Relation.many(CommentFields) } },
)
-->

```ts
import { Relation } from 'foldkit-entity'
import { Input } from 'foldkit-form'

const NewComment = Entity.input(Blog.Comment, Schema.Struct({ body: Schema.String }))
const CreatePost = Entity.input(
  Blog.Post,
  Schema.Struct({ title: Schema.String, comments: Schema.Array(NewComment.schema) }),
  { comments: Relation.nested(Blog.Post.relations.comments, NewComment) },
)

// The form that edits a comment alone is the form a post's form nests.
const CommentForm = Form.make('Comment', NewComment, { inputs: { body: Input.multiline() } })
const PostForm = Form.make('PostForm', CreatePost, { nested: { comments: CommentForm } })

PostForm.row('comments', 'r0').Changed({ key: 'body', value: 'First' }) // a Message of PostForm
PostForm.nested.comments // CommentForm

PostForm.Message.RowAdded({ key: 'comments' })
PostForm.Message.RowRemoved({ key: 'comments', row: 'r0' })
PostForm.rows(PostForm.initial, 'comments') // [{ id, model }], each a Model of the nested form
```

- The nested form is a form you make from the nested input and pass under
  `nested`; it is reused as is. Rows live in `model.rows[key]`, not `model.fields`.
  Address one with `form.row(key, rowId).Changed({ key, value })` (the nested form's
  constructors, giving the parent's Message); `form.nested[key]` is the form.
- Submit validates and waits for checks in every row; the value carries the
  nested values. `fill` fills rows. `foldkit-mixins-form` draws rows with add and
  remove buttons; pickers inside rows take `nestedOptions: { 'key.childKey': [...] }`.
- A Bundle control's view that takes inputs gets them from the form view's
  `controls`, by key (a row key by its path):
  `placed.view(model, h, { controls: { document: BuilderView.inputs({ data }) } })`.

## A variant Entity's form

Over an `Entity.defineVariants` Entity, put `_tag` in the input (the case
picker) and declare each field only some cases have with `Schema.optionalKey`;
`Form.make` refuses one that is not. `form.chosen(model)` is the case chosen,
and `form.shows(model, key)` whether to draw a key: a case's key is asked,
required as the case holds it, and sent only in its case.

## Limits and guards from a metakit declaration (`foldkit-form/metakit`)

When the input Schema's rules and the action's guard are written with
`@doeixd/metakit` ([metakit.md](metakit.md)), read them instead of restating them in the view:

```ts standalone
import { Schema } from 'effect'
import { Form } from 'foldkit-form'
import { Declared } from 'foldkit-form/metakit'
import { Eq, Expr, Transition, Verdict } from '@doeixd/metakit'
import { Money } from '@doeixd/metakit/domain'

const Usd = Money.make('USD')
const Input = Schema.Struct({ amount: Usd.pipe(Expr.refine($ => Money.gt($, Money.minor(Usd, 0)))) })
const Withdraw = Transition.make({
  state: Schema.Struct({ balance: Usd, frozen: Schema.Boolean }),
  input: Input,
  when: ({ state, input }) => Expr.all(Eq.is(state.frozen, false), Money.lte(input.amount, state.balance)),
  apply: ({ state, input }) => [Transition.set(state.balance, Money.sub(state.balance, input.amount))],
})
const WithdrawForm = Form.make('Withdraw', Form.input(Input), { inputs: Declared.inputs(Input) })
const { constraints, can } = Declared.of(WithdrawForm)

constraints.amount.attributes // min Some('0.01'), step Some('0.01'), type Some('number'): Options
const refused = Verdict.isFalse(can(WithdrawForm.initial, Withdraw, { balance: Money.minor(Usd, 5000), frozen: false }))
```

- `constraints[key]` is `Inspect.fieldSpecs`' reading (bounds, `literals`,
  `domain`) plus `attributes` in the units the control shows: whole units for
  `Money`/`Decimal`, `YYYY-MM-DD` for `CalendarDay`. An exclusive bound of a
  whole key becomes inclusive; a `Schema.Number`'s exclusive bound has no HTML
  form and is left to validation.
- `Declared.inputs(schema)` gives `CalendarDay` and `Money`/`Decimal` keys
  controls (`Declared.CalendarDay`, `Declared.Decimal`) that read those drafts;
  without it a `Money` key gets `Number` and fails the integer check on `12.50`.
  `FormView` alone has no renderer for them (it throws naming the kind).
  `DeclaredView.of(form, Declared.of(form), { attrs?, renderers? })` from
  `foldkit-mixins-form/declared` returns `{ form, options: { attrs, renderers } }`:
  `FormView.fields(view.form, view.options)`, or `FormView.field` likewise
  (`define` takes `field: FormView.field(view.form, view.options)`). It draws
  `CalendarDay` as `input type="date"` and `Decimal` as a text input with
  `inputmode="decimal"`, both through the `Text` renderer (Slot `text`), puts
  each constraint's `min`, `max`, `step` and `inputMode` on those and on
  `Number` inputs (an `attrs` entry for the key wins), and reads the form
  through `declared.field`, so a rule over several keys shows beside each key
  it reads (below). A text input ignores `min`/`max`/`step`:
  `attrs: { key: { type: 'number' } }` makes the amount a number input the
  browser checks. It reads the declarations by shape: no entry of
  `foldkit-mixins-form` imports metakit, and the main entry carries none of this.
- `can` is three-valued. `Unknown` (a value the guard reads is not typed or not
  valid yet, no state given, an opaque term) is neither allowed nor refused:
  set `aria-disabled` only on `False`, and run the `Transition` in `update`
  on submit. Known values the guard cannot be evaluated over (an integer
  result past ±(2^53−1)) are `False`, as `Transition.run` refuses them, and
  the `False`'s `witness` holds the refusal (`Option.some(refusal)`).
- The transition's input must be the form's value type exactly; a key the form
  lacks is a type error.
- `failures(model)`: the input struct's own `Expr.refine` rules (not a single
  key's, which `form.field` shows) that are `False` on the decoded values, or
  refuse to evaluate over them (the Schema rejects those too), as
  `{ keys, rule, message: Option }`; undecided (a key missing) is not a failure.
  `field(model, key)` is `form.field` plus those messages after the key's own
  errors. A rule with no message makes `Declared.of` throw unless you pass
  `unworded: failure => string`. `FormView` reads `form.field`; the form
  `DeclaredView.of` returns reads the declared one, which shows these messages beside their keys
  with the same `aria-invalid` and `aria-describedby` as the key's own errors.
- Required stays `controlsByKey[key].required` (does an empty draft decode),
  not the constraint's `optional` (may the key be left out).

## Gotchas

- A key is validated against **the input's schema for that key**, not the
  Entity's. The operation may be stricter.
- `required` is derived: a key is required exactly when its schema admits
  nothing for an empty draft (tried: key left out, `null`, the empty value). A
  plain `Schema.String` admits `""`; add `Schema.isMinLength(1)`.
- The form has no "submitting" state: the write's is Remote's, by its request
  id. A second submit of an unchanged form returns the Model it was given, so an
  `onOut` that refuses it while the write is in flight changes nothing.
- `onOut` is required when placing; omitting it is a type error.
- A `Changed` with a draft of the wrong kind for the key (a string for a toggle)
  is ignored, not stored.
- A struct-valued key is editable as a nested input (`Relation.nested`) or
  through `Input.bundle`.
- `Input.bundle`'s Bundle has no OutMessage and needs no services; its key takes
  no `check`; `form.field` refuses its key (use `form.control(key).field`); a
  nested form whose control has Subscriptions or Resources is refused.

## Known traps

Met in applications on this stack: what failed, and what to do instead.

- **Keys typed faster than a frame meet the last frame's view.** A control
  that opened an editor on a key restarted the edit for every key sent before
  the editor was drawn, and "Dowel" became "l"; it failed only some runs. Let
  the Message carry enough for `update` to continue what is open, or the Model
  state the handler was drawn from
  ([#224](https://github.com/doeixd/foldkit-plus/issues/224)), and reproduce by
  holding frames back (`Frames.track()`'s `hold()`), not by throttling.
- **A key's control and a Slot of your own on one element lose a class**:
  a choice row drawn with `[...option.card, ...builders.choice.attrs()]` lost
  its layout. Give each its own element ([mixins.md](mixins.md)).

## See also

- https://github.com/doeixd/foldkit-plus/tree/main/examples/chirp (the compose box in `src/compose.ts`, the editor in `src/editor.ts`)
- https://github.com/doeixd/foldkit-plus/blob/main/packages/form/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/form/docs/metakit.md (limits and guards from metakit)
- https://github.com/doeixd/foldkit-plus/blob/main/packages/mixins-form/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/form-recipes/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/examples/fields/README.md (every recipe through a real form)
- https://github.com/doeixd/foldkit-plus/blob/main/packages/entity/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/bundle/README.md
