/**
 * The posts, in the browser. With nothing open, the list: a heading, the active
 * posts or the archive, and a search. With a post open, the editor fills the
 * screen: a bar with the way back, where the post stands and Publish; the page
 * to write on; and beside it the post's settings, schedule and history. A
 * visitor is sent to the site.
 *
 * The form is `foldkit-mixins-form`'s and the table `foldkit-mixins-crud`'s, each
 * with the CMS's renderers beside its own. What is here is the layout, the
 * words, and which of the CMS's transitions this reader is offered.
 */
import { Option } from 'effect'
import type { Document, Html, HtmlBuilder } from 'foldkit/html'
import { Cms } from 'foldkit-cms'
import type { Selected } from 'foldkit-entity'
import { SlotView, Style } from 'foldkit-mixins'
import { demoGuide } from 'foldkit-example-site/guide'
import { Empty, Failure, ListView, Loading } from 'foldkit-mixins-crud'
import { RemoteData } from 'foldkit-remote'
import {
  Editor,
  EditorSlot,
  Message,
  PostEditor,
  Worklist,
  WorklistList,
  history,
  postPage,
  scheduleInstant,
  scheduleText,
  type Model,
} from '../apps/app.js'
import type { PostPreview } from '../content/domain.js'
import { PostForm } from '../content/postForm.js'
import { BodyTools } from './bodyTools.js'
import { icon } from './icons.js'
import {
  chair,
  conventions,
  editorBar,
  failed,
  guideInput,
  keepsList,
  publisherOf,
  shell,
  stateIs,
  statusLine,
} from './shell.js'
import { article } from '../content/site.js'
import { postHref } from '../content/siteRoutes.js'
import { AdminSlots, AdminStyle } from '../styles/adminStyle.js'
import { ListStyle } from '../styles/formStyles.js'
import { SiteSlots, SiteStyle } from '../styles/siteStyle.js'

type Slots = SlotView.SlotBuilders<typeof AdminSlots, Message>

const DemoGuide = demoGuide<Message>()

const ask = (message: typeof Editor.Message.Type) => Message.GotEditorMessage({ message })

const WorklistTable = ListView.forMessages<Message>()
  .define(WorklistList)
  .pipe(Style.attach(ListStyle))

// --- the list ---------------------------------------------------------------------

const list = (model: Model, slots: Slots, h: HtmlBuilder<Message>): Html => {
  // Not Recipes.Tabs (a tablist/tab/tabpanel with aria-selected): these are a
  // segmented control (role="group" toggles with aria-pressed) styled via Recipes.Segmented.
  const tab = (label: string, archive: boolean): Html =>
    h.button(
      slots.tab.attrs([
        h.AriaPressed(String(model.archived === archive)),
        ...(model.archived === archive ? [] : [h.OnClick(Message.ToggledArchive())]),
      ]),
      [label],
    )
  return h.div(slots.screen.attrs([h.Id('worklist')]), [
    h.header(slots.screenHead.attrs(), [
      h.div(
        [],
        [
          h.h1(slots.screenTitle.attrs(), ['Posts']),
          h.p(slots.muted.attrs(), ['Write, schedule and publish the journal’s posts.']),
        ],
      ),
      h.button(slots.primary.attrs([h.Id('new'), h.OnClick(Message.AskedForPost())]), [
        icon(h, 'plus'),
        'New post',
      ]),
    ]),
    h.div(slots.filters.attrs(), [
      h.div(slots.tabs.attrs([h.Role('group'), h.AriaLabel('Which posts')]), [
        tab('Active', false),
        tab('Archive', true),
      ]),
      h.label(slots.searchBox.attrs(), [
        icon(h, 'search'),
        h.input(
          slots.search.attrs([
            h.Type('search'),
            h.Placeholder('Search posts'),
            h.AriaLabel('Search posts'),
            h.Value(model.search),
            h.OnInput(text => Message.Searched({ text })),
          ]),
        ),
      ]),
    ]),
    WorklistTable(
      {
        page: Worklist.page(model),
        onOpen: row => Message.OpenedEntry({ entry: row.id }),
        // A list that failed to read is asked for again, rather than dead-ending.
        onRetry: Message.RetriedList(),
        renderers: Cms.displayRenderers(),
        words: {
          empty:
            model.search !== ''
              ? 'No post matches that.'
              : model.archived
                ? 'Nothing is archived.'
                : 'Nothing yet. Start a post.',
        },
      },
      h,
    ),
  ])
}

// --- the editor -------------------------------------------------------------------

/** The post as its page will read: the site's own article, in the site's look. */
const Preview = SlotView.define(
  SiteSlots,
  (post: Selected<typeof PostPreview>, slots, h: HtmlBuilder<Message>) =>
    article({ slots, h, post, publishedAt: Option.none(), after: [] }),
).pipe(Style.attach(SiteStyle))

const previewing = (model: Model, slots: Slots, h: HtmlBuilder<Message>): Html => {
  const read = Option.map(PostEditor.pageId(model), id => postPage(id).read(model))
  if (Option.isNone(read))
    return h.p(slots.muted.attrs(), ['There is nothing to preview yet: write a title.'])
  const data = read.value
  // Still on its way reads as loading, not as an empty draft; useful data stays
  // on screen, so a failed refresh keeps the last preview. `Overlaid` is no
  // failure: an unsaved post's preview names fields the server has not seen,
  // which reads as an empty draft until they are written.
  const preview = (post: Selected<typeof PostPreview>) =>
    h.div(slots.preview.attrs(), [Preview(post, h)])
  const nothing = () =>
    h.p(slots.muted.attrs(), ['There is nothing to preview yet: write a title.'])
  // `Initial` is a read nothing has asked yet, not an answer that there is nothing.
  return RemoteData.match(data, {
    Initial: () => Loading.view(slots.muted, h, 'Loading…'),
    Loading: () => Loading.view(slots.muted, h, 'Loading…'),
    Ready: preview,
    Refreshing: preview,
    Failed: (error, previous) =>
      Option.match(previous, {
        onSome: preview,
        onNone: () =>
          // tag-check: open — a RemoteError's tag is open, for any failure a transport reports.
          error._tag !== 'Overlaid'
            ? Failure.view(slots.muted, h, 'The post could not be read.')
            : nothing(),
      }),
    NotFound: nothing,
  })
}

const editor = (model: Model, slots: Slots, h: HtmlBuilder<Message>): Html => {
  const status = PostEditor.status(model)
  const state = PostEditor.state(model)
  const error = PostEditor.error(model)
  const loaded = !['Loading', 'NotFound', 'LoadFailed'].includes(status)
  const may = (transition: Parameters<typeof PostEditor.may>[1]) =>
    PostEditor.may(model, transition)
  const live = stateIs(state, 'Published')
  // Publishing submits the form, so while its checks fail the bar's Publish is
  // disabled rather than refusing after the click; the submit stays the enforcer.
  const submittable = PostForm.canSubmit(model.editor.form)
  const draft = scheduleText(model)
  const at = new Date(draft)
  const action = (id: string, label: string, message: Message, enabled = true): Html =>
    h.button(slots.button.attrs([h.Id(id), h.OnClick(message), h.Disabled(!enabled)]), [label])
  // Where the post is read once it is on the site.
  const address = Option.flatMap(PostEditor.pageId(model), id => {
    const read = postPage(id).read(model)
    return Option.map(RemoteData.held(read), held => held.slug)
  })

  const bar = editorBar(slots, h, {
    closeLabel: 'Posts',
    close: Message.ClosedEditor(),
    status,
    state,
    error,
    actions: [
      ...(loaded && PostEditor.canPreview
        ? [
            h.button(
              slots.ghost.attrs([
                h.Id('preview'),
                h.AriaPressed(String(PostEditor.previewing(model))),
                h.OnClick(
                  ask(
                    PostEditor.previewing(model)
                      ? Editor.Message.PreviewHidden()
                      : Editor.Message.PreviewShown(),
                  ),
                ),
              ]),
              [icon(h, 'eye'), 'Preview'],
            ),
          ]
        : []),
      // Publishing submits the form, so its rules and checks decide. Drawn only when
      // there is something to publish: the badge already says it is live, and an
      // archived post is unarchived first, from the aside.
      ...(loaded && may('publish') && !live && !stateIs(state, 'Archived')
        ? [
            h.button(
              slots.primary.attrs([
                h.Id('publish'),
                h.OnClick(ask(Editor.Message.PublishAsked())),
                h.Disabled(!submittable),
                ...(submittable ? [] : [h.Title('Fill in what is marked before publishing')]),
              ]),
              ['Publish'],
            ),
          ]
        : []),
    ],
  })

  if (!loaded)
    return h.div(slots.editorScreen.attrs([h.Id('editor')]), [
      bar,
      h.div(slots.canvas.attrs(), [
        // What the editor has not opened yet: loading, failed, or missing.
        // A read that failed offers to ask again: `ReloadAsked` refreshes the
        // entry, its draft and its row, which is what `LoadFailed` means.
        status === 'Loading'
          ? Loading.view(slots.muted, h, statusLine[status])
          : failed(status)
            ? Failure.view(slots.muted, h, statusLine[status])
            : Empty.view(slots.muted, h, statusLine[status]),
        ...(status === 'LoadFailed'
          ? [
              h.div(slots.toolbar.attrs(), [
                h.button(
                  slots.button.attrs([
                    h.Id('retry'),
                    h.Type('button'),
                    h.OnClick(ask(Editor.Message.ReloadAsked())),
                  ]),
                  ['Try again'],
                ),
              ]),
            ]
          : []),
      ]),
    ])

  const scheduled = Option.exists(state, known => known.schedule !== null)
  return h.div(slots.editorScreen.attrs([h.Id('editor')]), [
    bar,
    h.div(slots.editorBody.attrs(), [
      h.div(slots.canvas.attrs(), [
        PostEditor.previewing(model)
          ? previewing(model, slots, h)
          : h.div(
              [],
              [
                BodyTools(model, h),
                EditorSlot.view(model, h, {
                  words: { submit: 'Publish' },
                  // Published from the bar; the form draws no button of its own.
                  submits: false,
                }),
              ],
            ),
      ]),
      h.aside(slots.aside.attrs([h.AriaLabel('Post settings')]), [
        ...(status === 'Conflict'
          ? [
              h.section(slots.card.attrs(), [
                h.h2(slots.cardTitle.attrs(), ['Changed elsewhere']),
                h.p(slots.muted.attrs(), [
                  // The server's sentence: what was done, and by whom.
                  ...Option.toArray(
                    Option.map(PostEditor.error(model), ({ message }) => `${message}. `),
                  ),
                  'Keep your version, or take theirs.',
                ]),
                h.div(slots.toolbar.attrs(), [
                  action('overwrite', 'Keep mine', ask(Editor.Message.OverwriteAsked())),
                  action('reload', 'Take theirs', ask(Editor.Message.ReloadAsked())),
                ]),
              ]),
            ]
          : []),
        h.section(slots.card.attrs(), [
          h.h2(slots.cardTitle.attrs(), ['Publishing']),
          ...Option.match(
            Option.filter(address, () => stateIs(state, 'Published', 'Changed')),
            {
              onNone: () => [h.p(slots.muted.attrs(), ['Not on the site yet.'])],
              onSome: slug => [
                h.a(slots.ghost.attrs([h.Href(`${postHref(slug)}?as=${chair}`)]), [
                  icon(h, 'external', 14),
                  `/blog/${slug}`,
                ]),
              ],
            },
          ),
          // A writer cannot publish: say who can, rather than leave the button
          // missing. A post not yet saved has no permissions to read.
          ...(Option.isNone(state) || may('publish')
            ? []
            : [h.p(slots.muted.attrs(), ['An editor publishes it when it is ready.'])]),
          // Put away, it is brought back before anything else: say how, rather than
          // offer a publish that would be refused.
          ...(stateIs(state, 'Archived')
            ? [h.p(slots.muted.attrs(), ['Archived. Unarchive it, below, to publish it again.'])]
            : []),
          // When it goes live, in words: the input alone did not say it was taken.
          ...Option.match(
            Option.flatMap(state, known => Option.fromNullOr(known.schedule)),
            {
              onNone: () => [],
              onSome: ({ at: when, overdue, error }) => {
                // The box above takes the reader's own clock, so the zone is named.
                const time = new Date(when).toLocaleString(conventions.locale, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZoneName: 'short',
                  timeZone: conventions.timeZone,
                })
                return [
                  h.p(
                    slots.status.attrs(error === null ? [] : [h.DataAttribute('tone', 'error')]),
                    [
                      error !== null
                        ? `Was to go live ${time}: ${error}`
                        : overdue
                          ? `Due since ${time}; it goes live at the next check.`
                          : `Goes live ${time}.`,
                    ],
                  ),
                ]
              },
            },
          ),
          ...(may('schedule') && !stateIs(state, 'Archived')
            ? [
                h.label(slots.fieldLabel.attrs([h.For('at')]), ['Publish later']),
                h.div(slots.toolbar.attrs(), [
                  h.input(
                    slots.search.attrs([
                      h.Id('at'),
                      h.Type('datetime-local'),
                      h.Value(draft),
                      h.OnInput(text => Message.TypedSchedule({ text })),
                      h.Style({ paddingInlineStart: '0.7rem' }),
                    ]),
                  ),
                  action(
                    'schedule',
                    'Schedule',
                    ask(Editor.Message.ScheduleAsked({ at: scheduleInstant(draft) })),
                    !Number.isNaN(at.getTime()),
                  ),
                ]),
                // An invalid date is said, not just a disabled button: the box
                // holds text the schedule cannot use.
                ...(draft !== '' && Number.isNaN(at.getTime())
                  ? [h.p(slots.muted.attrs(), ['Enter a date and time to schedule it.'])]
                  : []),
              ]
            : []),
          ...(scheduled && may('unschedule')
            ? [action('unschedule', 'Cancel the schedule', ask(Editor.Message.UnscheduleAsked()))]
            : []),
        ]),
        Cms.historyCard(slots, h, Cms.revisionsOf(model, history), {
          state,
          restore: revision => ask(Editor.Message.RestoreAsked({ revision })),
          authorName: publisherOf,
          ...conventions,
          // A history that failed to read is asked for again the same way a
          // failed entry is: `ReloadAsked` refreshes every active read.
          onRetry: ask(Editor.Message.ReloadAsked()),
        }),
        ...Cms.moreCard(slots, h, {
          state,
          may,
          asks: {
            discard: ask(Editor.Message.DiscardAsked()),
            unpublish: ask(Editor.Message.UnpublishAsked()),
            archive: ask(Editor.Message.ArchiveAsked()),
            unarchive: ask(Editor.Message.UnarchiveAsked()),
          },
          archiveIcon: icon(h, 'archive', 14),
        }),
      ]),
    ]),
  ])
}

/** The studio's posts shell, for a parent drawing it as a submodel. */
export const Studio = SlotView.define(AdminSlots, (model: Model, slots, h: HtmlBuilder<Message>) =>
  shell(
    slots,
    h,
    'posts',
    chair === 'visitor'
      ? [
          h.div(slots.screen.attrs(), [
            h.h1(slots.screenTitle.attrs(), ['Posts']),
            h.p(slots.muted.attrs(), [
              'A visitor reads the site. Choose a writer or an editor in the sidebar to write.',
            ]),
            h.a(slots.primary.attrs([h.Href('/site?as=visitor')]), [
              icon(h, 'site'),
              'Go to the site',
            ]),
          ]),
        ]
      : [
          PostEditor.status(model) === 'Closed' ||
          keepsList(PostEditor.status(model), Worklist.page(model))
            ? list(model, slots, h)
            : editor(model, slots, h),
        ],
    DemoGuide(guideInput, h),
  ),
).pipe(Style.attach(AdminStyle))

/** The studio's posts, titled in the tab by the post open, if one is. */
export const titleOf = (model: Model): string => {
  const typed = PostForm.field(model.editor.form, 'title').value
  const title =
    PostEditor.status(model) === 'Closed' || typeof typed !== 'string' || typed.trim() === ''
      ? 'Posts'
      : typed.trim()
  return `${title} · Journal Studio`
}

/** The studio's posts, titled in the tab by the post open, if one is. */
export const view = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: titleOf(model),
  body: Studio(model, h),
})
