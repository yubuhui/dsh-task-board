/**
 * Render the task board without a browser: load the Client bundle in a fake
 * module loader, mount the right-pane body and the frame-level dialog layer,
 * then drive them through open / save / cancel / escape / backdrop / move.
 *
 * What this pins down:
 * - a row never owns the detail form: opening a task leaves every row where it
 *   was and the pane keeps no `.tsk-form` / `.tsk-dialog` of its own;
 * - the detail and move pickers are dialogs registered at `shell.overlay`;
 * - saving sends exactly one PATCH, and only a successful one closes it;
 * - Esc, the close button and a mask click close; the panel swallows its own;
 * - the subtask draft row always has a way out (+ again, ×, Esc or an outside
 *   click), while Enter still creates the subtask under the row that opened it;
 * - a row links the conversation the main area shows in one click: one PATCH
 *   that keeps the Sessions the task already had, a quiet "Linked" label where
 *   the button was, and a disabled action while nothing is open;
 * - the relation also reads from the conversation side: the header chip counts
 *   the tasks that hold the open conversation, opens a frame-level list of
 *   exactly those, and a click on one lands on that task with the board back;
 * - the board marks the rows the open conversation is on, and nothing else;
 * - the pane is a fixed top, one scrolling task list and a fixed footer; only
 *   the list owns the scroll offset, which outlives the per-Session remount, a
 *   short-content clamp does not erase it, and one switch costs one Host read.
 */
import assert from 'node:assert/strict'
import { React, byAttribute, byClass, mount, textOf } from './react-shim.mjs'

/* ── a fake page ───────────────────────────────────────────────────────── */

const storage = new Map()
const localeDictionaries = new Map()
const registrations = []
const definitions = []
const windowListeners = new Map()
/** Listeners the bundle adds to the document, e.g. its own right-click handler. */
const documentListeners = new Map()
/** The stylesheet text the bundle injects, so its layout contract can be pinned. */
let injectedStyles = ''
let loaded = null

globalThis.document = {
  head: {
    appendChild(element) {
      if (typeof element.textContent === 'string') injectedStyles += element.textContent
    },
  },
  createElement() {
    return { textContent: '', setAttribute() {}, remove() {} }
  },
  addEventListener(type, listener) {
    if (!documentListeners.has(type)) documentListeners.set(type, [])
    documentListeners.get(type).push(listener)
  },
  removeEventListener(type, listener) {
    const list = documentListeners.get(type)
    if (list === undefined) return
    const at = list.indexOf(listener)
    if (at >= 0) list.splice(at, 1)
  },
}
globalThis.window = {
  localStorage: {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)) },
    removeItem: key => { storage.delete(key) },
  },
  addEventListener(type, listener) {
    if (!windowListeners.has(type)) windowListeners.set(type, [])
    windowListeners.get(type).push(listener)
  },
  removeEventListener(type, listener) {
    const list = windowListeners.get(type)
    if (list === undefined) return
    const at = list.indexOf(listener)
    if (at >= 0) list.splice(at, 1)
  },
  __ModuleLoader__: {
    load(config) {
      loaded = config
    },
  },
}

await import('../client.js')
assert.notEqual(loaded, null, 'the Client bundle must register itself')

const module = loaded.factory(name => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
})

/** The Session list the shell hands the board; rewritten per case below. */
let sessionList = { byId: {}, ids: [] }
/** Listeners the board subscribes to the Session list with. */
const sessionListeners = new Set()
/** How many times the board asked the right sidebar to open its tab. */
let openedTabs = 0
/** Sessions the board asked the main area to display. */
const openedSessions = []
/** The tab type the board registered, so its guide entry can be checked. */
let tabDefinition = null

const ctx = {
  effect(run) {
    const dispose = run()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  locale: {
    register(namespace, dictionary) {
      localeDictionaries.set(namespace, dictionary)
    },
    bind(namespace) {
      return key => {
        const dictionary = localeDictionaries.get(namespace)
        const value = dictionary === undefined ? undefined : dictionary.en[key]
        return typeof value === 'string' ? value : ''
      }
    },
  },
  slots: {
    inject(_name, install) {
      return install()
    },
    register(config, Component) {
      registrations.push({ config, Component })
      return () => {}
    },
  },
  uiConversation: {
    // Only the turn-data registry: the selection menu must not need the
    // conversation's own text-interaction dispatch to work.
    events: { register: () => () => {} },
  },
  sidebarRightTabs: { register: (definition) => { tabDefinition = definition; return () => {} } },
  sidebarRight: { openTab: () => { openedTabs += 1 } },
  layout: {},
  sessions: {
    list: {
      getSnapshot: () => sessionList,
      subscribe(listener) {
        sessionListeners.add(listener)
        return () => { sessionListeners.delete(listener) }
      },
    },
  },
  workspaces: { list: { getSnapshot: () => ({ items: [], phase: 'ready' }) } },
  uiWorkspace: { openSession: (id) => { openedSessions.push(id) } },
}

module.apply(ctx)

const paneEntry = registrations.find(entry => entry.config.name === 'sidebar.right.pane.tab')
assert.ok(paneEntry, 'the Client must register the right-pane body')
assert.equal(paneEntry.config.key, 'dsh-task-board/board')

const dialogEntry = registrations.find(entry => entry.config.name === 'shell.overlay')
assert.ok(dialogEntry, 'the detail and move pickers must mount at the frame-level overlay slot')
assert.equal(dialogEntry.config.id, 'dsh-task-board/dialog')
assert.equal(dialogEntry.config.locale, 'task-board')

/* ── one scrollbar, and it goes one way ────────────────────────────────── */

// The pane is a fixed-height column of three regions: a fixed top (title,
// quick add, filters), the task list as the only scroll area, and a fixed
// footer. The pane itself never scrolls; only `.tsk-body` does. The host mounts
// the board into a scroll container of its own and gives the tab body exactly
// that height, so the pane has to be exactly the box too — otherwise the host
// scrolls as well and the board shows two bars. Sideways there is nothing to
// reach, so the list clips and a row that cannot fit is clipped rather than
// widening the board into a second (horizontal) scrollbar; that is why the row
// controls overlay the row instead of holding a column of it.
assert.match(injectedStyles, /\.tsk-pane\{[^}]*box-sizing:border-box/, 'the pane sizes itself border-box inside the host scroll container')
assert.match(injectedStyles, /\.tsk-pane\{[^}]*overflow:hidden/, 'the pane itself must not scroll in either direction')
assert.match(injectedStyles, /\.tsk-body\{[^}]*flex:1 1 auto[^}]*min-height:0[^}]*overflow-y:auto[^}]*overflow-x:hidden/, 'the task list fills the space between the fixed regions and is the only vertical scroll area')
assert.match(injectedStyles, /\.tsk-node\{[^}]*flex:none/, 'task rows keep their natural height so a long list overflows into the scrollbar')
assert.match(injectedStyles, /\.tsk-head\{[^}]*flex:none/, 'the pane header stays fixed in height')
assert.match(injectedStyles, /\.tsk-quick\{[^}]*flex:none/, 'the quick-add row stays fixed in height')
assert.match(injectedStyles, /\.tsk-toolbar\{[^}]*flex:none/, 'the filter and search toolbar stays fixed in height')
assert.match(injectedStyles, /\.tsk-foot\{[^}]*flex:none/, 'the footer stays pinned below the scrolling list')
assert.match(injectedStyles, /\.tsk-pane>\.tsk-error\{[^}]*flex:none/, 'the error banner above the list does not shrink')
// Absolutely positioned descendants (the `.tsk-sr` markers) take their
// containing block from the nearest positioned ancestor. Without one inside the
// pane they resolved to the host's tab body and escaped the pane's clipping,
// which pushed that body into a second scrollbar beside the list's.
assert.match(injectedStyles, /\.tsk-pane\{[^}]*position:relative/, 'the pane must contain its own absolutely positioned descendants')
assert.match(injectedStyles, /\.tsk-row\{[^}]*position:relative/, 'row controls anchor to their own row')
assert.match(injectedStyles, /\.tsk-actions\{[^}]*position:absolute/, 'row controls must not hold a column of the row')

/* ── the board the bundle owns, seeded with three tasks ────────────────── */

const TASKS = () => [
  { id: 'task-1', title: '整理发行说明', parentId: null, status: 'todo', priority: 'high', due: null, note: '先跑一遍验收', assignees: ['session-1'], updatedAt: 1767225600000 },
  { id: 'task-2', title: '补充截图', parentId: 'task-1', status: 'done', priority: 'medium', due: null, note: '', assignees: [], updatedAt: 1767225600000 },
  { id: 'task-3', title: '发邮件', parentId: null, status: 'todo', priority: 'medium', due: null, note: '', assignees: [], updatedAt: 1767225600000 },
]

const requests = []

/** Answer one route the way the Host half would, or fail it on purpose. */
let nextFailure = null

globalThis.fetch = async (path, init) => {
  const request = { path, method: init === undefined ? 'GET' : init.method, body: init === undefined || init.body === undefined ? undefined : JSON.parse(init.body) }
  requests.push(request)
  if (nextFailure !== null) {
    const failure = nextFailure
    nextFailure = null
    return { ok: false, status: 400, async json() { return { error: failure } } }
  }
  if (request.method === 'GET') {
    return { ok: true, status: 200, async json() { return { tasks: store.getSnapshot().tasks } } }
  }
  if (request.method === 'PATCH') {
    const id = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1))
    const tasks = store.getSnapshot().tasks.map(task => (task.id === id ? Object.assign({}, task, request.body) : task))
    return { ok: true, status: 200, async json() { return { tasks } } }
  }
  if (request.method === 'POST') {
    const created = Object.assign({
      id: 'task-' + (store.getSnapshot().tasks.length + 1),
      parentId: null,
      status: 'todo',
      priority: 'medium',
      due: null,
      note: '',
      assignees: [],
      updatedAt: 1767225600000,
    }, request.body)
    const tasks = store.getSnapshot().tasks.concat([created])
    return { ok: true, status: 201, async json() { return { created, tasks } } }
  }
  throw new Error('unexpected request: ' + request.method + ' ' + path)
}

const face = dialogEntry.config.inject()
assert.equal(typeof face.closeDialog, 'function', 'the overlay needs one way to close what it shows')
assert.equal(typeof face.saveEdit, 'function')
const store = face.store
store.set({ status: 'ready', tasks: TASKS(), loadedAt: Date.now() })

/** Session status the shell publishes to every slot; rewritten per case below. */
let sessionStatus = new Map()

const boardProps = {
  ...face,
  store,
  load: () => Promise.resolve(),
  readSessions: () => [{ id: 'session-1', title: '测试对话' }],
  // The renderer hands every slot the shell's Session status selector hook.
  useSessionStatus: selector => selector(sessionStatus),
}

/** Re-read both mounts after a store change, since the shim has no subscriptions. */
function renderBoth() {
  pane.rerender()
  dialog.rerender()
  return { pane: pane.tree, dialog: dialog.tree }
}

const pane = mount(paneEntry.Component, boardProps)
const dialog = mount(dialogEntry.Component, boardProps)

/* ── the rows stay rows ────────────────────────────────────────────────── */

assert.equal(dialog.tree, null, 'nothing is open at first')
const rowsBefore = byClass(pane.tree, 'tsk-row').length
assert.equal(rowsBefore, 3, 'all three tasks render as rows')
const subtaskRow = byClass(pane.tree, 'tsk-label').find(label => textOf(label) === '补充截图')
assert.equal(subtaskRow.props['aria-haspopup'], 'dialog', 'a row opens a dialog, not an inline editor')

/* ── the assignee dot says what that Session is doing ──────────────────── */

/** The dot classes the rows currently render. */
function dotClasses(tree) {
  return byClass(tree, 'tsk-assignee-dot').map(node => node.props.className)
}

assert.deepEqual(dotClasses(pane.tree), ['tsk-assignee-dot is-idle'], 'a status the shell has not reported reads as idle')

sessionStatus = new Map([['session-1', { running: true, completionUnread: false }]])
pane.rerender()
assert.deepEqual(dotClasses(pane.tree), ['tsk-assignee-dot is-running'], 'a working Session blinks')
assert.equal(textOf(byClass(pane.tree, 'tsk-sr')[0]), 'Running', 'the dot names its state for screen readers')

sessionStatus = new Map([['session-1', { running: false, completionUnread: true }]])
pane.rerender()
assert.deepEqual(dotClasses(pane.tree), ['tsk-assignee-dot is-finished'], 'a finished Session the user has not opened stays solid')
assert.equal(textOf(byClass(pane.tree, 'tsk-sr')[0]), 'Finished, not opened')

sessionStatus = new Map([['session-1', { running: false, completionUnread: false }]])
pane.rerender()
assert.deepEqual(dotClasses(pane.tree), ['tsk-assignee-dot is-idle'], 'opening that conversation takes the reminder back to idle')
assert.equal(textOf(byClass(pane.tree, 'tsk-sr')[0]), 'Idle')

// A Session the list no longer holds keeps a dim dot and cannot be opened,
// even while the shell still reports a status for its id.
sessionStatus = new Map([['session-1', { running: true, completionUnread: false }]])
const orphan = mount(paneEntry.Component, { ...boardProps, readSessions: () => [] })
assert.deepEqual(dotClasses(orphan.tree), ['tsk-assignee-dot is-missing'])
assert.equal(byClass(orphan.tree, 'tsk-assignee-line')[0].props.disabled, true)
sessionStatus = new Map()

subtaskRow.props.onClick()
let view = renderBoth()
assert.equal(store.getSnapshot().editingId, 'task-2')
assert.equal(byClass(view.pane, 'tsk-row').length, rowsBefore, 'opening a task must not add or remove rows')
assert.equal(byClass(view.pane, 'tsk-form').length, 0, 'the pane must not own the edit form')
assert.equal(byClass(view.pane, 'tsk-dialog').length, 0, 'the pane must not own the dialog')
assert.equal(byClass(view.dialog, 'tsk-dialog').length, 1, 'the dialog renders at the frame level')

/* ── the detail dialog ─────────────────────────────────────────────────── */

const panel = byClass(view.dialog, 'tsk-dialog')[0]
assert.equal(panel.props.role, 'dialog')
assert.equal(panel.props['aria-modal'], 'true')
const labelledBy = panel.props['aria-labelledby']
assert.equal(byAttribute(view.dialog, 'id', labelledBy).length, 1, 'the dialog is named by its own title')
assert.equal(textOf(byClass(view.dialog, 'tsk-dialog-title')[0]), 'Task detail')
assert.equal(textOf(byClass(view.dialog, 'tsk-dialog-sub')[0]), 'Esc or click outside to close')

const titleInput = byClass(view.dialog, 'tsk-input')[0]
assert.equal(titleInput.props.value, '补充截图')
assert.equal(titleInput.props.autoFocus, true, 'the title takes the focus')
const selects = byClass(view.dialog, 'tsk-select')
assert.equal(selects[0].props.value, 'done')
assert.equal(selects[1].props.value, 'medium')
assert.equal(byClass(view.dialog, 'tsk-textarea')[0].props.value, '')
assert.equal(textOf(byClass(view.dialog, 'tsk-assignee-empty')[0]), 'Unassigned')
assert.equal(textOf(byClass(view.dialog, 'tsk-dialog-meta')[0]).includes('Updated'), true)

// The subtask count of the parent stays visible as progress, not as a row.
view = renderBoth()
const parentLabel = byClass(view.pane, 'tsk-label').find(label => textOf(label) === '整理发行说明')
assert.ok(parentLabel !== undefined)
assert.equal(byClass(view.pane, 'tsk-progress').length, 1, 'the parent still shows 1/1 next to its row')

/* ── Esc, the mask and the close button ────────────────────────────────── */

assert.equal(windowListeners.get('keydown').length, 1, 'one Esc listener per open dialog')
windowListeners.get('keydown')[0]({ key: 'Escape' })
view = renderBoth()
assert.equal(store.getSnapshot().editingId, null, 'Esc closes the dialog')
assert.equal(view.dialog, null)
assert.equal(windowListeners.get('keydown').length, 0, 'closing removes the listener')

face.startEdit(store.getSnapshot().tasks[0])
view = renderBoth()
const layer = byClass(view.dialog, 'tsk-dialog-layer')[0]
layer.props.onMouseDown({ target: layer, currentTarget: layer })
view = renderBoth()
assert.equal(store.getSnapshot().editingId, null, 'a mask click closes the dialog')
assert.equal(view.dialog, null)

face.startEdit(store.getSnapshot().tasks[0])
view = renderBoth()
let stopped = 0
byClass(view.dialog, 'tsk-dialog')[0].props.onMouseDown({ stopPropagation: () => { stopped += 1 } })
assert.equal(stopped, 1, 'a click inside the panel must not reach the mask')
byClass(view.dialog, 'tsk-icon-btn')[0].props.onClick()
view = renderBoth()
assert.equal(view.dialog, null, 'the close button closes the dialog')

/* ── saving ────────────────────────────────────────────────────────────── */

face.startEdit(store.getSnapshot().tasks[0])
const before = requests.length
face.setForm({ title: '整理发行说明（改）', status: 'active', due: '2026-01-05' })
view = renderBoth()
assert.equal(byClass(view.dialog, 'tsk-input')[0].props.value, '整理发行说明（改）')
assert.deepEqual(
  byClass(view.dialog, 'tsk-assignee-dot').map(node => node.props.className),
  ['tsk-assignee-dot is-idle'],
  'the detail dialog shows the same dot state as the row',
)
byClass(view.dialog, 'tsk-btn').find(node => textOf(node) === 'Save').props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))

assert.equal(requests.length, before + 1, 'saving sends exactly one request')
assert.equal(requests[before].method, 'PATCH')
assert.equal(requests[before].path, '/plugin/task-board/tasks/task-1')
assert.deepEqual(requests[before].body, {
  title: '整理发行说明（改）',
  status: 'active',
  priority: 'high',
  due: '2026-01-05',
  note: '先跑一遍验收',
  assignees: ['session-1'],
})
view = renderBoth()
assert.equal(view.dialog, null, 'a successful save closes the dialog')
assert.equal(store.getSnapshot().tasks[0].title, '整理发行说明（改）')

/* ── a failed save keeps the dialog and shows why ──────────────────────── */

face.startEdit(store.getSnapshot().tasks[0])
nextFailure = '标题重复'
face.saveEdit()
await new Promise(resolve => setTimeout(resolve, 0))
view = renderBoth()
assert.equal(store.getSnapshot().error, '标题重复')
assert.equal(byClass(view.dialog, 'tsk-dialog').length, 1, 'a failed save keeps the dialog open')
assert.equal(textOf(byClass(view.dialog, 'tsk-error')[0]), '标题重复', 'the dialog states the failure')
assert.equal(textOf(byClass(view.dialog, 'tsk-dialog-meta')[0]).includes('Updated'), true, 'the footer keeps its meta')
face.cancelEdit()
view = renderBoth()
assert.equal(view.dialog, null)
assert.equal(byClass(view.pane, 'tsk-actions').length, rowsBefore, 'the rows never grew an editor')

/* ── the move picker is a dialog too ───────────────────────────────────── */

/** The title the board currently holds for one task. */
function titleOf(id) {
  return store.getSnapshot().tasks.find(task => task.id === id).title
}

face.startMove(store.getSnapshot().tasks[1])
view = renderBoth()
assert.equal(store.getSnapshot().moveId, 'task-2')
assert.equal(byClass(view.pane, 'tsk-dialog').length, 0, 'moving never expands the row')
assert.equal(byClass(view.pane, 'tsk-move-list').length, 0)
assert.equal(textOf(byClass(view.dialog, 'tsk-dialog-title')[0]), 'Move task')
assert.equal(textOf(byClass(view.dialog, 'tsk-dialog-sub')[0]), '补充截图')
assert.equal(byClass(view.dialog, 'tsk-form').length, 0, 'the move dialog is not the detail form')
const moveRows = byClass(view.dialog, 'tsk-picker-row')
assert.equal(textOf(moveRows[0]), 'Top level (no parent)')
assert.ok(moveRows.some(row => textOf(row) === titleOf('task-1')), 'the parent stays a candidate')

// The task being moved and its subtree never appear as a target.
face.cancelMove()
face.startMove(store.getSnapshot().tasks[0])
view = renderBoth()
const ownRows = byClass(view.dialog, 'tsk-picker-row').map(textOf)
assert.equal(ownRows.includes(titleOf('task-1')), false, 'a task cannot move under itself')
assert.equal(ownRows.includes('补充截图'), false, 'a task cannot move under its own subtask')
assert.ok(ownRows.includes(titleOf('task-3')), 'an unrelated task stays a candidate')

// Choosing a target sends one PATCH and closes.
face.cancelMove()
face.startMove(store.getSnapshot().tasks[1])
view = renderBoth()
const offset = requests.length
byClass(view.dialog, 'tsk-picker-row').find(row => textOf(row) === titleOf('task-1')).props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, offset + 1)
assert.equal(requests[offset].method, 'PATCH')
assert.equal(requests[offset].path, '/plugin/task-board/tasks/task-2')
assert.deepEqual(requests[offset].body, { parentId: 'task-1' })
view = renderBoth()
assert.equal(view.dialog, null, 'the move dialog closes after the move')
assert.equal(store.getSnapshot().moveId, null)

// Esc closes the move dialog as well.
face.startMove(store.getSnapshot().tasks[2])
view = renderBoth()
assert.equal(windowListeners.get('keydown').length, 1)
windowListeners.get('keydown')[0]({ key: 'Escape' })
view = renderBoth()
assert.equal(view.dialog, null, 'Esc closes the move dialog')
assert.equal(windowListeners.get('keydown').length, 0)

/* ── linking the open conversation from the row ────────────────────────── */

// What the shell says the main area is showing. Only the identity matters to
// the board: the title is spent on the assignee line like any other Session.
const OPEN = { id: 'session-cur', title: '当前对话' }

/** One board render with a given main-area conversation. */
function boardShowing(conversation) {
  return mount(paneEntry.Component, { ...boardProps, readCurrentSession: () => conversation })
}

/** The row of one task, found by the label it renders. */
function rowFor(tree, title) {
  const found = byClass(tree, 'tsk-row').find(node => (
    byClass(node, 'tsk-label').some(label => textOf(label) === title)
  ))
  assert.ok(found !== undefined, 'expected a row titled ' + title)
  return found
}

/** The row's link action, while it still is a button. */
function linkButtonOf(row) {
  return byAttribute(row, 'aria-label', 'Link')[0]
}

/** Whether that row already carries the quiet linked label. */
function linkedLabelOf(row) {
  return byClass(row, 'tsk-action').some(node => textOf(node) === 'Linked')
}

// Which Session counts as "the conversation the main area shows". The shell
// keeps the displayed Session retained, so the board reads `retainedBy.mainView`
// and nothing else; the rows it cannot hold as assignees are left out.
sessionList = {
  byId: {
    'session-blank': { displayTitle: '空会话', blank: true, retainedBy: { mainView: 1 } },
    'session-sub': { displayTitle: '子会话', origin: 'subagent', retainedBy: { mainView: 1 } },
    'session-other': { displayTitle: '别的会话', retainedBy: { mainView: 0 } },
    'session-cur': { displayTitle: '当前对话', retainedBy: { mainView: 1 } },
  },
  ids: ['session-cur'],
}
assert.equal(face.readCurrentSession().id, 'session-cur', 'the retained, listed Session is the open one')
assert.deepEqual(
  face.readSessions().map(row => row.id),
  ['session-other', 'session-cur'],
  'blank drafts and subagent rows stay out of the assignee list',
)
sessionList = { byId: { 'session-plain': { title: '无标题行', retainedBy: { mainView: 1 } } }, ids: ['session-plain'] }
assert.deepEqual(
  face.readCurrentSession(),
  { id: 'session-plain', title: '无标题行' },
  'a row without a display title falls back to its own title',
)
sessionList = { byId: {}, ids: [] }
assert.equal(face.readCurrentSession(), null, 'an empty list reads as nothing open')

// An assignee is stored by Session id, and the list grows past any fixed
// "recent" window. Every linkable Session must stay resolvable: dropping older
// rows would paint their task lines as missing, disable them and show raw ids.
const wideById = {}
for (let index = 0; index < 120; index += 1) {
  wideById['session-' + index] = { displayTitle: '会话 ' + index, updatedAt: index }
}
sessionList = { byId: wideById, ids: Object.keys(wideById) }
const wideSessions = face.readSessions()
assert.equal(wideSessions.length, 120, 'readSessions reads every linkable Session, not only the newest page')
assert.equal(wideSessions[0].id, 'session-119', 'the full list stays newest first')
assert.equal(wideSessions[wideSessions.length - 1].id, 'session-0')
const tasksBeforeWide = store.getSnapshot().tasks
store.set({
  tasks: [{
    id: 'task-old', title: '旧会话任务', parentId: null, status: 'todo', priority: 'medium',
    due: null, note: '', assignees: ['session-0'], updatedAt: 1767225600000,
  }],
  loadedAt: Date.now(),
})
const wideBoard = mount(paneEntry.Component, { ...boardProps, readSessions: face.readSessions })
const oldAssignee = byClass(wideBoard.tree, 'tsk-assignee-line')[0]
assert.equal(oldAssignee.props.disabled, false, 'an assignee older than the newest sessions stays openable')
assert.equal(oldAssignee.props.title.includes('会话 0'), true, 'the old assignee still resolves its title')
assert.equal(byClass(wideBoard.tree, 'tsk-assignee-dot')[0].props.className, 'tsk-assignee-dot is-idle', 'a listed old Session is not painted as missing')
oldAssignee.props.onClick()
assert.equal(openedSessions[openedSessions.length - 1], 'session-0', 'clicking the old assignee opens that conversation')
store.set({ tasks: tasksBeforeWide })
sessionList = { byId: {}, ids: [] }

// With nothing in the main area there is nothing to link, so the action stays
// visible but disabled: a vanished control would read as a missing feature.
const quietBoard = boardShowing(null)
const quietLink = linkButtonOf(rowFor(quietBoard.tree, titleOf('task-3')))
assert.equal(quietLink.props.disabled, true, 'a disabled action says so instead of disappearing')
assert.equal(quietLink.props.title, 'No conversation is open, so there is nothing to link')

// One click, one PATCH, no dialog: the row is the whole interaction.
const openBoard = boardShowing(OPEN)
const linkOffset = requests.length
assert.equal(
  linkButtonOf(rowFor(openBoard.tree, titleOf('task-3'))).props.title,
  'Link the open conversation to this task',
  'an actionable row names what the click does',
)
linkButtonOf(rowFor(openBoard.tree, titleOf('task-3'))).props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, linkOffset + 1, 'linking sends exactly one request')
assert.equal(requests[linkOffset].method, 'PATCH')
assert.equal(requests[linkOffset].path, '/plugin/task-board/tasks/task-3')
assert.deepEqual(requests[linkOffset].body, { assignees: ['session-cur'] })
assert.deepEqual(
  store.getSnapshot().tasks.find(task => task.id === 'task-3').assignees,
  ['session-cur'],
  'the board takes the Host answer, not its own guess',
)

// The same slot now says "already linked" instead of offering a second click.
openBoard.rerender()
const linkedRow = rowFor(openBoard.tree, titleOf('task-3'))
assert.equal(linkButtonOf(linkedRow), undefined, 'a linked task offers no second click')
assert.equal(linkedLabelOf(linkedRow), true, 'the slot is spent on the state instead')

// Linking keeps the Sessions a task already had.
const keepOffset = requests.length
linkButtonOf(rowFor(openBoard.tree, titleOf('task-1'))).props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.deepEqual(
  requests[keepOffset].body,
  { assignees: ['session-1', 'session-cur'] },
  'the existing assignee survives the link',
)

// A failed link reports itself and leaves the task and the action as they were.
nextFailure = '写入失败'
linkButtonOf(rowFor(openBoard.tree, titleOf('task-2'))).props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(store.getSnapshot().error, '写入失败', 'the failure reaches the pane')
openBoard.rerender()
assert.deepEqual(store.getSnapshot().tasks.find(task => task.id === 'task-2').assignees, [])
assert.equal(linkButtonOf(rowFor(openBoard.tree, titleOf('task-2'))).props.disabled, false, 'a failed link stays clickable')

// With the detail dialog open, a link lands in the form too, so saving the
// form afterwards cannot silently drop the conversation just linked.
face.startEdit(store.getSnapshot().tasks.find(task => task.id === 'task-2'))
linkButtonOf(rowFor(openBoard.tree, titleOf('task-2'))).props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.deepEqual(
  store.getSnapshot().editing.assignees,
  ['session-cur'],
  'the open editor holds the linked Session',
)
face.cancelEdit()
renderBoth()

/* ── the pane survives a dialog round trip ─────────────────────────────── */

view = renderBoth()
assert.equal(byClass(view.pane, 'tsk-row').length, rowsBefore, 'the board ends where it started')
assert.equal(byClass(view.pane, 'tsk-dialog').length, 0)
assert.equal(byClass(view.pane, 'tsk-form').length, 0)

/* ── the subtask draft row never lingers ───────────────────────────────── */

/** Every row's + in render order. */
function plusButtons() {
  return byAttribute(pane.tree, 'data-tsk-add-subtask', 'true')
}

/** The one open draft row, asserted to exist. */
function draftRow(tree) {
  const nodes = byAttribute(tree, 'data-tsk-draft', 'true')
  assert.equal(nodes.length, 1, 'exactly one draft row is open')
  return nodes[0]
}

/** A click target the way the browser hands it to a mousedown listener. */
function clickTarget(inside) {
  return {
    closest(selector) {
      return inside !== undefined && selector === inside ? { matched: inside } : null
    },
  }
}

assert.equal(plusButtons().length, rowsBefore, 'every rendered row can open a draft')
plusButtons()[0].props.onClick()
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, 'task-1')
const draft = draftRow(view.pane)
assert.equal(byClass(draft, 'tsk-input')[0].props.autoFocus, true, 'the draft input takes the focus')
assert.equal(byClass(draft, 'tsk-btn')[0].props.disabled, true, 'an empty draft cannot be added')
assert.equal(plusButtons()[0].props['aria-expanded'], true, 'the + that opened it says so')
assert.equal(plusButtons()[plusButtons().length - 1].props['aria-expanded'], false)

// Pressing the same + again closes what it opened.
plusButtons()[0].props.onClick()
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, null)
assert.equal(byAttribute(view.pane, 'data-tsk-draft', 'true').length, 0, 'a second + press takes the draft away')

// A click anywhere outside closes it, so it cannot be left behind.
plusButtons()[0].props.onClick()
view = renderBoth()
draftRow(view.pane)
assert.equal(windowListeners.get('mousedown').length, 1, 'an open draft watches for outside clicks')
windowListeners.get('mousedown')[0]({ target: clickTarget() })
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, null, 'an outside click closes the draft')
assert.equal(windowListeners.get('mousedown').length, 0, 'closing removes the outside-click listener')

// Clicks inside the draft, and on the + itself, keep it open.
plusButtons()[0].props.onClick()
view = renderBoth()
windowListeners.get('mousedown')[0]({ target: clickTarget('[data-tsk-draft]') })
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, 'task-1', 'a click inside the draft keeps it')
windowListeners.get('mousedown')[0]({ target: clickTarget('[data-tsk-add-subtask]') })
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, 'task-1', 'the + decides for itself, so a toggle still works')

// Esc closes it from anywhere, and from inside the row as well.
assert.equal(windowListeners.get('keydown').length, 1, 'an open draft takes Esc from anywhere')
windowListeners.get('keydown')[0]({ key: 'Escape' })
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, null, 'Esc closes the draft from outside the row')
assert.equal(windowListeners.get('keydown').length, 0)
plusButtons()[plusButtons().length - 1].props.onClick()
view = renderBoth()
draftRow(view.pane).props.onKeyDown({ key: 'Escape' })
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, null, 'Esc inside the draft row closes it too')

// The × button is the visible way out.
plusButtons()[plusButtons().length - 1].props.onClick()
view = renderBoth()
const cancelDraft = byClass(draftRow(view.pane), 'tsk-icon-btn')[0]
assert.equal(cancelDraft.props['aria-label'], 'Cancel the new subtask')
cancelDraft.props.onClick()
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, null, 'the × closes the draft')
assert.equal(byAttribute(view.pane, 'data-tsk-draft', 'true').length, 0)

// Enter still creates the subtask under the row that opened the draft.
plusButtons()[0].props.onClick()
view = renderBoth()
const typed = byClass(draftRow(view.pane), 'tsk-input')[0]
typed.props.onChange({ target: { value: '写验收清单' } })
view = renderBoth()
const filled = draftRow(view.pane)
assert.equal(byClass(filled, 'tsk-btn')[0].props.disabled, false, 'a typed title can be added')
const beforeCreate = requests.length
byClass(filled, 'tsk-input')[0].props.onKeyDown({ key: 'Enter' })
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, beforeCreate + 1, 'Enter sends exactly one create')
assert.equal(requests[beforeCreate].method, 'POST')
assert.deepEqual(requests[beforeCreate].body, { title: '写验收清单', parentId: 'task-1' })
view = renderBoth()
assert.equal(store.getSnapshot().draftParentId, null, 'creating closes the draft')
assert.ok(byClass(view.pane, 'tsk-label').some(label => textOf(label) === '写验收清单'), 'the new subtask is a row')
assert.equal(windowListeners.get('mousedown').length, 0, 'the created draft leaves no listener behind')

console.log('registered slots:', registrations.map(entry => entry.config.name + ':' + (entry.config.key || entry.config.id)).join(', '))
console.log('requests:', requests.map(request => request.method + ' ' + request.path).join(' | '))
console.log('ok: detail and move open as frame-level dialogs, and the subtask draft row always has a way out')

/* ── the board can open with every Session ─────────────────────────────── */

const autoButton = () => byAttribute(pane.tree, 'aria-label', 'Auto-open')
assert.equal(autoButton().length, 1, 'the header offers the auto-open switch')
assert.equal(autoButton()[0].props['aria-pressed'], true, 'auto-open is on for a fresh install')
autoButton()[0].props.onClick()
assert.equal(storage.get('task-board:auto-open'), '0', 'turning it off stores the preference')
pane.rerender()
assert.equal(autoButton()[0].props['aria-pressed'], false, 'the switch keeps the chosen state')
autoButton()[0].props.onClick()
assert.equal(storage.get('task-board:auto-open'), '1', 'turning it back on stores the preference')
pane.rerender()
assert.equal(autoButton()[0].props['aria-pressed'], true)

// The board also offers itself on the right sidebar's guide page, next to the
// files, terminal and browser entries.
assert.ok(tabDefinition !== null, 'the Client registers its tab type')
assert.equal(tabDefinition.guide.length, 1, 'the task board is one guide entry')
assert.equal(tabDefinition.guide[0].title(), 'Task board', 'the guide entry names the board')
assert.equal(typeof tabDefinition.guide[0].description(), 'string')

// The switch only stores intent; the column opens once a current Session is
// published, and only once per Session id.
const openedBefore = openedTabs
sessionList = {
  byId: { 'session-1': { id: 'session-1', title: '测试对话', retainedBy: { mainView: 1 } } },
  ids: ['session-1'],
}
sessionListeners.forEach(listener => listener())
await new Promise(resolve => setTimeout(resolve, 650))
assert.ok(openedTabs > openedBefore, 'a current Session with auto-open on expands the right column')
const openedAfter = openedTabs
sessionListeners.forEach(listener => listener())
await new Promise(resolve => setTimeout(resolve, 400))
assert.equal(openedTabs, openedAfter, 'the same Session is opened only once')
console.log('ok: the board can open with every Session, and the switch stores the preference')

/* ── the conversation header answers the other direction ───────────────── */

// The board says which conversations a task holds. The header has to say the
// reverse, or the relation only reads one way.
const chipEntry = registrations.find(entry => entry.config.name === 'conversation.session.header.utilities')
assert.ok(chipEntry, 'the Client must report in the conversation header which tasks hold it')
assert.equal(chipEntry.config.id, 'dsh-task-board/linked-tasks')
assert.equal(chipEntry.config.locale, 'task-board')

const LINKED = () => [
  { id: 'task-a', title: '写发布说明', parentId: null, status: 'active', priority: 'high', due: null, note: '', assignees: ['session-cur'], updatedAt: 1767225600000 },
  { id: 'task-b', title: '跑验收', parentId: null, status: 'done', priority: 'low', due: null, note: '', assignees: ['session-cur'], updatedAt: 1767225600000 },
  { id: 'task-c', title: '别人的任务', parentId: null, status: 'todo', priority: 'medium', due: null, note: '', assignees: ['session-other'], updatedAt: 1767225600000 },
]

store.set({
  status: 'ready',
  tasks: LINKED(),
  loadedAt: Date.now(),
  error: null,
  filter: 'open',
  query: '',
  collapsed: [],
  editingId: null,
  editing: null,
  moveId: null,
  peek: null,
  draftParentId: null,
  confirmId: null,
})

/** Mount the header chip the way the renderer does: the face plus `sessionId`. */
function chipFor(sessionId) {
  return mount(chipEntry.Component, { ...boardProps, sessionId })
}

// Nothing is claimed before the board has been read: no empty verdict on a
// conversation that may well hold tasks.
const knownLoadedAt = store.getSnapshot().loadedAt
store.set({ loadedAt: 0 })
assert.equal(chipFor('session-cur').tree, null, 'an unread board says nothing yet')
store.set({ loadedAt: knownLoadedAt })

const chip = chipFor('session-cur')
assert.equal(byClass(chip.tree, 'tsk-head-chip').length, 1, 'a conversation on a task shows the chip')
assert.equal(textOf(byClass(chip.tree, 'tsk-head-chip')[0]), '2', 'the chip counts the tasks that hold it')
const chipLabel = byClass(chip.tree, 'tsk-head-chip')[0].props['aria-label']
assert.equal(chipLabel, 'This conversation: 2 tasks · 1 open', 'the chip names the unfinished part too')
assert.equal(byClass(chip.tree, 'tsk-head-chip')[0].props['aria-expanded'], false, 'closed until asked')
assert.equal(chipFor('session-nobody').tree, null, 'a conversation no task holds shows no chip')

/* ── the chip opens the list where the reader already is ───────────────── */

const openedBeforePeek = openedTabs

/** Click the chip as it currently reads, after rendering the latest store. */
function chipClick() {
  chip.rerender()
  byClass(chip.tree, 'tsk-head-chip')[0].props.onClick({
    currentTarget: { getBoundingClientRect: () => ({ top: 10, right: 900, bottom: 34 }) },
  })
}

chipClick()
view = renderBoth()
assert.equal(store.getSnapshot().peek.sessionId, 'session-cur')
assert.equal(store.getSnapshot().peek.top, 40, 'the list hangs just under the chip')
assert.equal(store.getSnapshot().peek.right, 380, 'the list is clamped to the right edge of the frame')
assert.equal(byClass(view.pane, 'tsk-peek').length, 0, 'the list draws outside the clipping header')
assert.equal(byClass(view.dialog, 'tsk-peek').length, 1, 'the list draws at frame level')

const peekPanel = byClass(view.dialog, 'tsk-peek')[0]
assert.equal(peekPanel.props.style.top, '40px')
assert.equal(peekPanel.props['aria-label'], 'This conversation: 2 tasks · 1 open')
assert.equal(textOf(byClass(view.dialog, 'tsk-peek-title')[0]), 'Tasks in this conversation')

const peekRows = byClass(view.dialog, 'tsk-peek-row')
assert.equal(peekRows.length, 2, 'only the tasks that hold this conversation are listed')
assert.equal(textOf(peekRows[0]).includes('写发布说明'), true, 'unfinished tasks come first')
assert.equal(textOf(peekRows[0]).includes('In progress'), true, 'each row carries its status')
assert.equal(textOf(peekRows[1]).includes('跑验收'), true)
assert.equal(textOf(peekRows[1]).includes('Done'), true)
assert.ok(!peekRows.some(row => textOf(row).includes('别人的任务')), 'another conversation’s task stays out')
assert.equal(peekRows[0].props.autoFocus, true, 'the list takes the focus, like the detail dialog')
assert.equal(peekRows[1].props.autoFocus, false, 'only the first row takes it')
assert.equal(peekRows[0].props.title.includes('Open details'), true, 'a row names what the click does')

// The anchor follows the chip: the list reopens under the same control.
chip.rerender()
assert.equal(byClass(chip.tree, 'tsk-head-chip')[0].props['aria-expanded'], true, 'the chip says the list is open')
chipClick()
view = renderBoth()
assert.equal(store.getSnapshot().peek, null, 'a second click on the chip closes the list')
assert.equal(view.dialog, null, 'a closed list leaves no layer behind')

// A click on the panel is not a click outside it.
chipClick()
view = renderBoth()
let peekStopped = 0
byClass(view.dialog, 'tsk-peek')[0].props.onMouseDown({ stopPropagation: () => { peekStopped += 1 } })
assert.equal(peekStopped, 1, 'a click inside the list must not reach the layer')
assert.equal(store.getSnapshot().peek.sessionId, 'session-cur', 'the list survives its own clicks')

/* ── Esc and an outside click close it ─────────────────────────────────── */

const keydownBeforePeek = (windowListeners.get('keydown') || []).length
assert.equal(keydownBeforePeek, 1, 'one Esc listener for the open list')
windowListeners.get('keydown')[0]({ key: 'Escape' })
view = renderBoth()
assert.equal(store.getSnapshot().peek, null, 'Esc closes the list')
assert.equal(view.dialog, null)
assert.equal((windowListeners.get('keydown') || []).length, 0, 'closing removes the listener')

chipClick()
view = renderBoth()
const peekLayer = byClass(view.dialog, 'tsk-peek-layer')[0]
peekLayer.props.onMouseDown({ target: peekLayer, currentTarget: peekLayer })
view = renderBoth()
assert.equal(store.getSnapshot().peek, null, 'a click outside closes the list')
assert.equal(view.dialog, null)

// Closing the list never touches the board itself.
assert.equal(store.getSnapshot().tasks.length, 3, 'the popover is read-only')
assert.equal(requests.some(request => request.method === 'DELETE'), false)

/* ── choosing a row lands on the task, with the board back in view ─────── */

chipClick()
view = renderBoth()
byClass(view.dialog, 'tsk-peek-row')[0].props.onClick()
view = renderBoth()
assert.equal(store.getSnapshot().peek, null, 'choosing a task closes the list')
assert.equal(store.getSnapshot().editingId, 'task-a', 'the task opens its detail')
assert.equal(openedTabs, openedBeforePeek + 1, 'the board pane comes back with it')
assert.equal(byClass(view.dialog, 'tsk-dialog').length, 1)
assert.equal(byClass(view.dialog, 'tsk-input')[0].props.value, '写发布说明')
byClass(view.dialog, 'tsk-btn').find(node => textOf(node) === 'Cancel').props.onClick()
view = renderBoth()
assert.equal(store.getSnapshot().editingId, null)

// The footer is the way to the board without picking a task first.
chipClick()
view = renderBoth()
byClass(byClass(view.dialog, 'tsk-peek-foot')[0], 'tsk-btn')[0].props.onClick()
view = renderBoth()
assert.equal(store.getSnapshot().peek, null)
assert.equal(store.getSnapshot().editingId, null, 'the board opens without a dialog on top')
assert.equal(openedTabs, openedBeforePeek + 2)

/* ── the board marks the rows the open conversation is on ──────────────── */

const marked = boardShowing(OPEN)
const heldRow = rowFor(marked.tree, '写发布说明')
assert.equal(
  byClass(heldRow, 'tsk-chip').some(node => textOf(node) === 'This chat'),
  true,
  'the row says the open conversation is on it',
)
const foreignRow = rowFor(marked.tree, '别人的任务')
assert.equal(
  byClass(foreignRow, 'tsk-chip').some(node => textOf(node) === 'This chat'),
  false,
  'a row another conversation holds stays unmarked',
)
const unheldRow = rowFor(boardShowing(null).tree, '写发布说明')
assert.equal(
  byClass(unheldRow, 'tsk-chip').some(node => textOf(node) === 'This chat'),
  false,
  'with nothing open there is nothing to mark',
)

console.log('ok: the conversation header lists the tasks that hold it, and the board marks the rows')

/* ── the board keeps its place when the conversation changes ───────────── */

// Top, list and footer are siblings: the fixed regions never ride inside the
// scroll container, and every task row lives inside it.
const layoutTree = pane.rerender()
const paneNode = byClass(layoutTree, 'tsk-pane')[0]
const listNode = byClass(layoutTree, 'tsk-body')[0]
const regions = paneNode.children.filter(child => child.tag !== undefined)
const direct = className => regions.some(child => String(child.props.className || '').split(' ').includes(className))
for (const region of ['tsk-head', 'tsk-quick', 'tsk-toolbar', 'tsk-foot']) {
  assert.equal(direct(region), true, region + ' is a direct child of the pane')
  assert.equal(byClass(listNode, region).length, 0, region + ' sits outside the scrolling task list')
}
assert.equal(direct('tsk-body'), true, 'the scrolling task list is a direct child of the pane')
assert.ok(byClass(listNode, 'tsk-row').length > 0, 'task rows live inside the scrolling list')
assert.equal(byClass(listNode, 'tsk-row').length, byClass(layoutTree, 'tsk-row').length, 'the scrolling list holds every task row')

// The right column owns one tab body per Session, so switching conversations
// replaces the pane and its DOM. The list's scroll offset has to outlive the
// component, or every switch sends the reader back to the top.
assert.equal(paneNode.props.ref, undefined, 'the pane itself is not the scroll container')
assert.ok(listNode.props.ref !== undefined, 'the task list hands its scroll container to the memory')

/** A scroll container with just the surface the pane uses. */
function fakeScroller(top, scrollHeight = 900, clientHeight = 300) {
  const listeners = []
  return {
    scrollTop: top,
    scrollHeight,
    clientHeight,
    listeners,
    addEventListener(type, listener) {
      if (type === 'scroll') listeners.push(listener)
    },
    removeEventListener(type, listener) {
      const at = listeners.indexOf(listener)
      if (at >= 0) listeners.splice(at, 1)
    },
    scrollTo(next) {
      this.scrollTop = next
      for (const listener of listeners.slice()) listener()
    },
  }
}

const firstPane = fakeScroller(0)
const stopFirstPane = face.bindPaneScroll(firstPane)
assert.equal(firstPane.listeners.length, 1, 'the pane watches its own scroll')
firstPane.scrollTo(420)
stopFirstPane()
assert.equal(firstPane.listeners.length, 0, 'leaving the pane stops the listener')

const secondPane = fakeScroller(0)
const stopSecondPane = face.bindPaneScroll(secondPane)
assert.equal(secondPane.scrollTop, 420, 'a pane mounted for another conversation returns to the same place')
stopSecondPane()

// Content shorter than the viewport clamps the offset by itself. That clamp is
// not the user going back to the top, so it must not erase the position.
const shortPane = fakeScroller(0, 120, 300)
const stopShortPane = face.bindPaneScroll(shortPane)
shortPane.scrollTop = 0
for (const listener of shortPane.listeners.slice()) listener()
stopShortPane()
const thirdPane = fakeScroller(0)
face.bindPaneScroll(thirdPane)
assert.equal(thirdPane.scrollTop, 420, 'a clamp while the rows were short does not erase the position')

// Scrolling back to the top is a real position and is remembered as one.
thirdPane.scrollTo(0)
const fourthPane = fakeScroller(0)
face.bindPaneScroll(fourthPane)
assert.equal(fourthPane.scrollTop, 0, 'the top is a position too')

// One conversation switch asks the Host once, however many readers ask.
const getCount = () => requests.filter(request => request.method === 'GET').length
const readsBefore = getCount()
await Promise.all([face.load(), face.load(), face.load()])
assert.equal(getCount(), readsBefore + 1, 'overlapping readers share one board read')

console.log('ok: the board keeps its scroll position across conversations, and a switch costs one read')

/* ── a right-click on selected text can nest it as a subtask ───────────── */

// The board reads the browser selection and paints its own menu at the pointer.
// It does not go through the conversation's text gesture: that one only fires
// for a point inside the highlight, and depends on the message declaring itself
// a text source, which left ordinary right-clicks with nothing at all.
const menuEntry = registrations.find(entry => (
  entry.config.name === 'shell.overlay' && entry.config.id === 'dsh-task-board/selection'
))
assert.ok(menuEntry, 'the selection menu must mount at the frame-level overlay')
assert.equal(menuEntry.config.locale, 'task-board')

/** The conversation column every selection and click has to share. */
function fakeColumn() {
  return {
    closest(selector) {
      return selector === '[data-conversation-scroll]' ? this : null
    },
  }
}

/** One clickable node inside (or outside) a conversation column. */
function fakeNode(column, tag) {
  return {
    tag,
    closest(selector) {
      if (selector === '[data-conversation-scroll]') return column
      // The plugin skips anything that answers a right-click itself.
      if (selector.includes('contenteditable')) return tag === 'a' ? this : null
      return null
    },
  }
}

const column = fakeColumn()
const paragraph = fakeNode(column, 'p')
const anchorTag = fakeNode(column, 'a')
const elsewhere = { tag: 'div', closest: () => null }

/** Report one selection the way the browser does, in one column. */
function selecting(text, inColumn = column) {
  if (text === null) {
    window.getSelection = () => ({ rangeCount: 0, toString: () => '', getRangeAt: () => { throw new Error('no range') } })
    return
  }
  const node = { parentElement: inColumn }
  window.getSelection = () => ({
    rangeCount: 1,
    toString: () => text,
    getRangeAt: () => ({ startContainer: node, endContainer: node }),
  })
}

/** Fire the right-click the way the browser would. */
function rightClick(target, point = { x: 120, y: 80 }) {
  const event = {
    target,
    clientX: point.x,
    clientY: point.y,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true },
  }
  for (const listener of documentListeners.get('contextmenu') || []) listener(event)
  return event
}

/** Point the main area at one conversation. */
function showingSession(id) {
  sessionList = { byId: { [id]: { id, title: '当前对话', retainedBy: { mainView: 1 } } }, ids: [id] }
}

const archived = () => store.getSnapshot().selection

/** The tasks that hold one conversation, in the order the menu offers them. */
function tasksHolding(sessionId) {
  return store.getSnapshot().tasks.filter(task => task.assignees.includes(sessionId))
}

// The seeded board above already has two tasks on `session-cur`.
showingSession('session-cur')
store.set({ selection: null, loadedAt: Date.now(), tasks: LINKED() })
selecting('第一段选中的文字')
const claimed = rightClick(paragraph)
assert.equal(claimed.defaultPrevented, true, 'the browser menu gives way to the board menu')
assert.equal(archived().text, '第一段选中的文字')
assert.equal(archived().sessionId, 'session-cur', 'the menu is for the conversation the main area shows')
assert.equal(archived().x, 120, 'it remembers the pointer, so it can be placed there')

// Everything that is not "a selection inside the conversation this click landed
// in" keeps the browser menu.
const keepNative = [
  ['no selection at all', () => { selecting(null); return rightClick(paragraph) }],
  ['a selection in another column', () => { selecting('侧栏里的文字', fakeColumn()); return rightClick(paragraph) }],
  ['a click outside the conversation', () => { selecting('文字'); return rightClick(elsewhere) }],
  ['a click on a link', () => { selecting('文字'); return rightClick(anchorTag) }],
]
for (const [why, fire] of keepNative) {
  store.set({ selection: null })
  const event = fire()
  assert.equal(event.defaultPrevented, false, why + ' keeps the browser menu')
  assert.equal(archived(), null, why + ' opens nothing')
}

// A conversation no task holds is not the board's business.
showingSession('session-nobody')
store.set({ selection: null, loadedAt: Date.now(), tasks: LINKED() })
selecting('文字')
const lonely = rightClick(paragraph)
assert.equal(lonely.defaultPrevented, false, 'a conversation on no task keeps the browser menu')
assert.equal(archived(), null)

// A board nobody has read cannot answer yet: the menu still opens and says it is
// reading, rather than swallowing the right-click or claiming "no task".
showingSession('session-cur')
selecting('冷启动时选中的文字')
store.set({ selection: null, loadedAt: 0 })
const readsBeforeClick = getCount()
const coldClick = rightClick(paragraph)
assert.equal(coldClick.defaultPrevented, true, 'an unread board still opens the menu')
assert.equal(archived().text, '冷启动时选中的文字')
assert.equal(getCount(), readsBeforeClick + 1, 'and reads the board behind it')
store.set({ loadedAt: Date.now(), tasks: LINKED() })

/* ── the menu itself ───────────────────────────────────────────────────── */

/** Open the menu the way a right-click does, and render it. */
function openMenu(text, sessionId = 'session-cur', point = { x: 120, y: 80 }) {
  store.set({ selection: { at: Math.random(), text, sessionId, x: point.x, y: point.y } })
  menuLayer.rerender()
  return menuLayer.tree
}

const menuLayer = mount(menuEntry.Component, boardProps)
store.set({ selection: null })
menuLayer.rerender()
assert.equal(menuLayer.tree, null, 'nothing is drawn until something is selected')

const menuTree = openMenu('第一段选中的文字')
assert.equal(byClass(menuTree, 'tsk-sel').length, 1, 'the menu renders as one small box')
assert.equal(byClass(menuTree, 'tsk-sel')[0].props['aria-label'], 'Selected text actions')
assert.equal(byClass(menuTree, 'tsk-sel')[0].props.style.left, '120px', 'it opens at the pointer')
assert.equal(byClass(menuTree, 'tsk-sel')[0].props.style.top, '80px')

// Near the window's edge the menu is pulled back inside instead of hanging off.
window.innerWidth = 400
window.innerHeight = 600
const clamped = byClass(openMenu('贴边的文字', 'session-cur', { x: 396, y: 596 }), 'tsk-sel')[0].props.style
assert.equal(clamped.left, '132px', 'a click near the right edge pulls the menu in')
assert.equal(clamped.top, '300px', 'a click near the bottom edge pulls the menu up')
window.innerWidth = undefined
window.innerHeight = undefined

const menuOpen = openMenu('第一段选中的文字')
const copyRow = byClass(menuOpen, 'tsk-sel-row')[0]
assert.equal(textOf(copyRow), 'Copy selected text', 'the browser’s copy item comes back in the menu')
assert.equal(copyRow.props.autoFocus, true, 'the menu takes the focus')
assert.equal(textOf(byClass(menuOpen, 'tsk-sel-note')[0]), 'Add under which task', 'two tasks make the target a question')
const taskRows = byClass(menuOpen, 'tsk-sel-row').slice(1)
assert.equal(taskRows.length, 2, 'only the tasks that hold this conversation are offered')
assert.equal(textOf(taskRows[0]), '写发布说明', 'unfinished tasks come first')
assert.equal(textOf(taskRows[1]), '跑验收')
assert.equal(taskRows[1].props.className.includes('is-done'), true, 'a finished parent is dimmed, not hidden')

// Picking one writes exactly one subtask: folded title, whole passage as the
// note, that task as the parent. No Session is claimed: the parent already holds
// the conversation, and claiming the excerpt would make the next right-click ask
// which excerpt it belongs to.
const postsBefore = requests.filter(request => request.method === 'POST').length
taskRows[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
menuLayer.rerender()
const post = requests.filter(request => request.method === 'POST')[postsBefore]
assert.equal(post.path, '/plugin/task-board/tasks')
assert.equal(post.body.title, '第一段选中的文字')
assert.equal(post.body.note, '第一段选中的文字')
assert.equal(post.body.parentId, 'task-a')
assert.equal(Object.hasOwn(post.body, 'assignees'), false, 'the excerpt does not claim the conversation')
assert.equal(store.getSnapshot().tasks.length, 4, 'the board the pane reads is updated')
assert.equal(store.getSnapshot().tasks[3].parentId, 'task-a')
assert.deepEqual(
  tasksHolding('session-cur').map(task => task.id),
  ['task-a', 'task-b'],
  'the conversation is held by the same tasks as before',
)
const added = byClass(menuLayer.tree, 'tsk-sel-reply')[0]
assert.equal(textOf(added).includes('Added as a subtask'), true, 'the menu says what happened')
assert.equal(textOf(added).includes('写发布说明'), true, 'and names the task it went under')
assert.equal(byClass(menuLayer.tree, 'tsk-sel-row').length, 0, 'a finished action leaves no menu behind it')

// A long passage keeps one line as a title and the whole text as the note.
const long = '一'.repeat(200)
store.set({ tasks: LINKED() })
const longTree = openMenu(long, 'session-other')
byClass(longTree, 'tsk-sel-row')[1].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
const longPost = requests.filter(request => request.method === 'POST').pop()
assert.equal(longPost.body.title, '一'.repeat(79) + '…', 'a title is one ellipsised line')
assert.equal(longPost.body.note, long, 'the note keeps the whole passage')
assert.equal(longPost.body.parentId, 'task-c', 'one holding task needs no question')

// One task holding the conversation asks nothing: the row names the task.
store.set({ tasks: LINKED() })
const singleTree = openMenu('短一点', 'session-other')
assert.equal(byClass(singleTree, 'tsk-sel-note').length, 0, 'one candidate needs no heading')
const addRow = byClass(singleTree, 'tsk-sel-row')[1]
assert.equal(addRow.props.className.includes('is-stacked'), true)
assert.equal(textOf(addRow).includes('Add as subtask'), true)
assert.equal(textOf(addRow).includes('别人的任务'), true, 'the row names the task it would nest under')

// More tasks than the menu offers: a short page of rows plus a way to the board.
// The menu has no scrollbar of its own — a menu is not a second board.
const many = []
for (let index = 1; index <= 7; index += 1) {
  many.push({
    id: 'task-m' + index,
    title: '任务 ' + index,
    parentId: null,
    status: 'todo',
    priority: 'medium',
    due: null,
    note: '',
    assignees: ['session-many'],
    updatedAt: 1767225600000,
  })
}
store.set({ tasks: many })
const openedBeforeMore = openedTabs
const manyRows = byClass(openMenu('文字很多', 'session-many'), 'tsk-sel-row')
assert.equal(manyRows.length, 1 + 5 + 1, 'five task rows plus the pointer to the board')
assert.equal(textOf(manyRows[manyRows.length - 1]), 'See the rest on the board')
manyRows[manyRows.length - 1].props.onClick()
assert.equal(archived(), null, 'the pointer closes the menu')
assert.equal(openedTabs, openedBeforeMore + 1, 'and opens the board')
store.set({ tasks: LINKED() })

// Copying is offered because the menu replaced the browser's own. Without a
// clipboard the menu says so instead of claiming success.
const copyTree = openMenu('要复制的文字')
byClass(copyTree, 'tsk-sel-row')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
menuLayer.rerender()
assert.equal(textOf(byClass(menuLayer.tree, 'tsk-sel-reply')[0]).includes('Copy failed'), true)
assert.equal(byClass(menuLayer.tree, 'tsk-sel-reply')[0].props.className.includes('is-failure'), true)
assert.ok(byClass(menuLayer.tree, 'tsk-sel-row').length > 0, 'a failed copy keeps the menu for a retry')

// With a clipboard the menu copies, says so, and closes itself.
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { clipboard: { writeText: async () => {} } },
})
openMenu('要复制的文字', 'session-other')
byClass(menuLayer.tree, 'tsk-sel-row')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
menuLayer.rerender()
assert.equal(textOf(byClass(menuLayer.tree, 'tsk-sel-reply')[0]), 'Copied', 'a copied passage says so')
await new Promise(resolve => setTimeout(resolve, 1700))
assert.equal(archived(), null, 'a finished action closes the menu by itself')

// A failed create says why and stays open; nothing was written.
nextFailure = 'parent task does not exist'
store.set({ tasks: LINKED() })
const failTree = openMenu('写不进去的文字')
const tasksBeforeFailure = store.getSnapshot().tasks.length
byClass(failTree, 'tsk-sel-row')[1].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
menuLayer.rerender()
assert.equal(textOf(byClass(menuLayer.tree, 'tsk-sel-reply')[0]).includes('parent task does not exist'), true)
assert.equal(store.getSnapshot().tasks.length, tasksBeforeFailure, 'a rejected create leaves the board alone')
assert.ok(byClass(menuLayer.tree, 'tsk-sel-row').length > 0, 'a failed create keeps the menu for a retry')

// Esc, a click outside and a scroll all close it, and leave nothing behind.
openMenu('要被关掉的文字')
windowListeners.get('keydown').at(-1)({ key: 'Escape' })
assert.equal(archived(), null, 'Esc closes the menu')
menuLayer.rerender()
assert.equal(menuLayer.tree, null, 'a closed menu leaves no layer behind')

openMenu('要被关掉的文字')
// An outside click closes it: the document listener runs before the target's own
// handlers, so the click still reaches whatever the user aimed at.
const outside = { closest: () => null }
for (const listener of (documentListeners.get('pointerdown') || []).slice()) {
  listener({ target: outside })
}
assert.equal(archived(), null, 'a click outside closes the menu')

// A click inside the menu is its own business.
openMenu('要在菜单里点的文字')
const inside = { closest: () => ({}) }
for (const listener of (documentListeners.get('pointerdown') || []).slice()) {
  listener({ target: inside })
}
assert.notEqual(archived(), null, 'a click inside the menu keeps it open')

openMenu('要被关掉的文字')
for (const listener of (documentListeners.get('scroll') || []).slice()) listener()
assert.equal(archived(), null, 'scrolling the conversation closes the menu')

// The selection text is captured when the menu opens: acting inside the menu can
// clear the browser selection, and the passage must already be safe.
selecting(null)
const captured = openMenu('已经捕获的文字')
assert.equal(byClass(captured, 'tsk-sel-row').length, 3, 'the menu keeps the passage it opened with')

console.log('ok: a right-click on selected text nests it as a subtask of a task that holds the conversation')
