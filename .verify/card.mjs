/**
 * Render the end-of-turn task cards without a browser: load the Client bundle
 * in a fake module loader, fold one Turn's `tool/call` + `tool/result` events
 * through the registered Conversation Definition, then mount the turn-tail
 * component and drive it through confirm / cancel / replay.
 *
 * The cards' write paths are the same `/plugin/task-board/tasks` requests the
 * right-sidebar pane uses: a confirmed new task POSTs, a confirmed done card
 * PATCHes `{ status: 'done' }`. The test asserts the exact request it sends.
 */
import assert from 'node:assert/strict'
import { React, byClass, mount, textOf, walk } from './react-shim.mjs'

/* ── a fake page ───────────────────────────────────────────────────────── */

const storage = new Map()
const localeDictionaries = new Map()
const registrations = []
const definitions = []
let loaded = null

globalThis.document = {
  head: { appendChild() {} },
  createElement() {
    return { textContent: '', setAttribute() {}, remove() {} }
  },
}
globalThis.window = {
  localStorage: {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => { storage.set(key, String(value)) },
    removeItem: key => { storage.delete(key) },
  },
  __ModuleLoader__: {
    load(config) {
      loaded = config
    },
  },
}

await import('../client.js')
assert.notEqual(loaded, null, 'the Client bundle must register itself')
assert.equal(loaded.id, 'dsh-task-board')

const module = loaded.factory(name => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
})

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
    events: {
      register(definition) {
        definitions.push(definition)
        return () => {}
      },
    },
  },
  sidebarRightTabs: { register: () => () => {} },
  sidebarRight: { openTab: () => {} },
  layout: {},
  sessions: { list: { getSnapshot: () => ({ byId: {}, ids: [] }) } },
  uiWorkspace: { openSession: () => {} },
  remote: { session: {} },
}

module.apply(ctx)

const tail = registrations.find(entry => entry.config.name === 'conversation.chat.turnTail')
assert.ok(tail, 'the Client must register the end-of-turn card')
assert.equal(tail.config.id, 'dsh-task-board')
assert.equal(tail.config.locale, 'task-board')
assert.equal(registrations.filter(entry => entry.config.name === 'tool.call.toolview').length, 0,
  'the card must not also render at the tool call')

assert.equal(definitions.length, 1, 'the Turn data definition must be registered once')
const definition = definitions[0]
assert.equal(definition.kind, 'taskBoard')

/* ── folding one Turn's events ─────────────────────────────────────────── */

const turnStart = { type: 'turn/start', data: { turn: 7 } }
assert.deepEqual(definition.match(turnStart), { id: '7', role: 'start' })
assert.equal(definition.match({ type: 'tool/call', data: { turn: 7, callId: 'c0', name: 'task_board_list', arguments: '{}' } }), null)
assert.equal(definition.match({ type: 'user/message', data: { content: [] } }), null)

let state = definition.start({}, { event: turnStart })
assert.equal(state.proposals.length, 0)

const proposeCall = {
  type: 'tool/call',
  data: { turn: 7, step: 1, callId: 'call-a', name: 'task_board_propose', arguments: '{"title":"写周报"}' },
}
assert.deepEqual(definition.match(proposeCall), { id: '7', role: 'update' })
state = definition.update({ state }, { event: proposeCall })

const meta = { title: '写周报', priority: 'high', due: '2026-11-20', note: '周五前提交', parentId: '', parentTitle: '' }
const resultEvent = {
  type: 'tool/result',
  data: { turn: 7, step: 1, message: { isError: false, source: { callId: 'call-a' } }, meta },
}
state = definition.update({ state }, { event: resultEvent })

// A failed proposal, and a result of another tool, contribute nothing.
state = definition.update({ state }, {
  event: { type: 'tool/result', data: { turn: 7, message: { isError: true, source: { callId: 'call-a' } }, meta } },
})
state = definition.update({ state }, {
  event: { type: 'tool/result', data: { turn: 7, message: { isError: false, source: { callId: 'other' } }, meta } },
})
assert.equal(state.proposals.length, 1)

// Replaying the same result replaces instead of appending.
state = definition.update({ state }, { event: resultEvent })
assert.equal(state.proposals.length, 1)

const location = definition.buildLocationData({ state }, 'turn', null)
assert.equal(location.kind, 'turn')
assert.equal(location.turn, 7)
assert.equal(location.key, 'taskBoard')
assert.equal(state.proposals[0].kind, 'create')
assert.equal(location.value.proposals[0].callId, 'call-a')
assert.equal(location.value.proposals[0].title, '写周报')
assert.equal(definition.buildLocationData({ state }, 'step', null), null)
assert.equal(definition.buildLocationData({ state }, 'turn', location), location, 'unchanged turns keep the value')

/* ── a completion proposal folds from the same kind of tool events ──────── */

const doneCall = {
  type: 'tool/call',
  data: { turn: 8, step: 1, callId: 'call-done', name: 'task_board_propose_done', arguments: '{"taskId":"task-1","reason":"本轮已经完成"}' },
}
assert.deepEqual(definition.match(doneCall), { id: '8', role: 'update' })
assert.equal(definition.match({ type: 'tool/call', data: { turn: 8, callId: 'c1', name: 'task_board_list', arguments: '{}' } }), null)
let doneState = definition.start({}, { event: { type: 'turn/start', data: { turn: 8 } } })
doneState = definition.update({ state: doneState }, { event: doneCall })
const doneMeta = { kind: 'complete', taskId: 'task-1', title: '任务面板', status: 'todo', priority: 'medium', due: '', reason: '本轮已经完成' }
doneState = definition.update({ state: doneState }, {
  event: { type: 'tool/result', data: { turn: 8, step: 1, message: { isError: false, source: { callId: 'call-done' } }, meta: doneMeta } },
})
assert.equal(doneState.proposals.length, 1)
assert.equal(doneState.proposals[0].kind, 'complete')
assert.equal(doneState.proposals[0].taskId, 'task-1')
assert.equal(doneState.proposals[0].status, 'todo')
assert.equal(doneState.proposals[0].reason, '本轮已经完成')

/* ── an edit proposal folds with its before snapshot and changes ─────────── */

const editBase = {
  title: '子项',
  status: 'todo',
  priority: 'medium',
  due: '',
  note: '旧进展',
  parentId: 'task-1',
  parentTitle: '任务面板',
}
const editChanges = {
  title: '新的子项标题',
  status: 'active',
  priority: 'high',
  due: '2026-12-30',
  note: '新进展',
  parentId: '',
  parentTitle: '',
}
const editMeta = {
  kind: 'edit',
  taskId: 'task-2',
  title: '子项',
  priority: 'medium',
  due: '',
  base: editBase,
  changes: editChanges,
  reason: '这条任务已经进入新阶段',
}
const editCall = {
  type: 'tool/call',
  data: { turn: 9, step: 1, callId: 'call-edit', name: 'task_board_propose_edit', arguments: '{"taskId":"task-2","status":"active"}' },
}
assert.deepEqual(definition.match(editCall), { id: '9', role: 'update' })
let editState = definition.start({}, { event: { type: 'turn/start', data: { turn: 9 } } })
editState = definition.update({ state: editState }, { event: editCall })
editState = definition.update({ state: editState }, {
  event: { type: 'tool/result', data: { turn: 9, step: 1, message: { isError: false, source: { callId: 'call-edit' } }, meta: editMeta } },
})
assert.equal(editState.proposals.length, 1)
const foldedEdit = editState.proposals[0]
assert.equal(foldedEdit.kind, 'edit')
assert.equal(foldedEdit.taskId, 'task-2')
assert.deepEqual(foldedEdit.base, editBase)
assert.deepEqual(foldedEdit.changes, editChanges)
assert.equal(foldedEdit.reason, '这条任务已经进入新阶段')
assert.equal(foldedEdit.priority, 'medium')
assert.equal(foldedEdit.due, '')

/* ── the card itself ───────────────────────────────────────────────────── */

const face = tail.config.inject()
assert.equal(typeof face.createFromCard, 'function')
assert.equal(typeof face.editFromCard, 'function')
assert.equal(typeof face.completeFromCard, 'function')
assert.equal(typeof face.openBoard, 'function')
assert.equal(typeof face.t, 'function')

const requests = []
globalThis.fetch = async (path, init) => {
  requests.push({ path, init })
  const body = JSON.parse(init.body)
  if (init.method === 'PATCH') {
    const id = decodeURIComponent(path.slice(path.lastIndexOf('/') + 1))
    const updated = { ...boardTasks.find(task => task.id === id), ...body }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          updated,
          tasks: boardTasks.map(task => task.id === id ? updated : task),
        }
      },
    }
  }
  return {
    ok: true,
    status: 201,
    async json() {
      return {
        created: { id: 'created-1', title: body.title, status: 'todo', priority: body.priority, due: body.due ?? null, parentId: body.parentId ?? null },
        tasks: [{ id: 'created-1', title: body.title, status: 'todo', priority: body.priority, due: body.due ?? null, parentId: body.parentId ?? null }],
      }
    },
  }
}

/** A board store the card can subscribe to, without touching the real one. */
function createBoardStore(tasks) {
  let state = { tasks, loadedAt: Date.now(), error: null, busy: false }
  const listeners = new Set()
  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(patch) {
      state = Object.assign({}, state, patch)
      for (const listener of Array.from(listeners)) listener()
    },
  }
}

const boardTasks = [
  { id: 'task-1', title: '任务面板', parentId: null, status: 'todo', priority: 'medium', due: null, note: '', updatedAt: 1 },
  { id: 'task-2', title: '子项', parentId: 'task-1', status: 'todo', priority: 'medium', due: null, note: '', updatedAt: 2 },
]

const baseProps = {
  ...face,
  store: createBoardStore(boardTasks),
  load: () => Promise.resolve(),
  sessionId: 'session-1',
  readSessions: () => [{ id: 'session-1', title: '测试对话' }],
}
const proposals = { proposals: location.value.proposals }
const tailProps = {
  ...baseProps,
  turn: { data: { get: key => (key === 'taskBoard' ? proposals : undefined) } },
}

/** The parent field trigger of one rendered card. */
function parentTrigger(tree) {
  return byClass(tree, 'tsk-card-parent-trigger')[0]
}

/** The rows of an open parent picker. */
function pickerRows(tree) {
  return byClass(tree, 'tsk-picker-row')
}

const first = mount(tail.Component, tailProps)
assert.equal(textOf(first.tree).includes('Nothing is written until you confirm'), true)
assert.equal(textOf(first.tree).includes('Session responsible · 测试对话'), true,
  'the card must name the conversation it will join')
assert.equal(byClass(first.tree, 'tsk-card').length, 1, 'one proposal renders one card')
const titleInput = byClass(first.tree, 'tsk-card-input')[0]
assert.equal(titleInput.props.value, '写周报')
assert.equal(byClass(first.tree, 'tsk-card-select')[0].props.value, 'high')
assert.equal(byClass(first.tree, 'tsk-card-date')[0].props.value, '2026-11-20')
assert.equal(byClass(first.tree, 'tsk-card-textarea')[0].props.value, '周五前提交')
assert.equal(byClass(first.tree, 'is-primary')[0].props.disabled, false)

// The parent picker is a tree list like the panel's move picker.
assert.equal(textOf(parentTrigger(first.tree)), 'Top level (no parent)', 'no parent is proposed')
assert.equal(pickerRows(first.tree).length, 0, 'the picker starts collapsed')
parentTrigger(first.tree).props.onClick()
assert.equal(pickerRows(first.tree).length, 3, 'top level plus both tasks')
assert.equal(textOf(pickerRows(first.tree)[0]), 'Top level (no parent)')
assert.equal(byClass(first.tree, 'is-selected').length, 1, 'the current choice is marked')
assert.equal(pickerRows(first.tree)[2].props.style.paddingLeft, '15px', 'a subtask is indented')

// Picking a row closes the picker and updates the field.
pickerRows(first.tree).find(row => textOf(row) === '任务面板').props.onClick()
assert.equal(pickerRows(first.tree).length, 0, 'picking closes the picker')
assert.equal(textOf(parentTrigger(first.tree)), '任务面板')

// The search box narrows the tree.
parentTrigger(first.tree).props.onClick()
assert.equal(pickerRows(first.tree).length, 3)
byClass(first.tree, 'tsk-input')[0].props.onChange({ target: { value: '子' } })
assert.equal(pickerRows(first.tree).length, 2, 'the search keeps the top row and one match')
assert.equal(textOf(pickerRows(first.tree)[1]), '子项')
parentTrigger(first.tree).props.onClick()

// The user edits the title, then confirms with the chosen parent.
titleInput.props.onChange({ target: { value: '写周报（改）' } })
assert.equal(byClass(first.tree, 'tsk-card-input')[0].props.value, '写周报（改）')
byClass(first.tree, 'is-primary')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))

assert.equal(requests.length, 1, 'the card must write exactly once')
assert.equal(requests[0].path, '/plugin/task-board/tasks')
assert.equal(requests[0].init.method, 'POST')
assert.equal(requests[0].init.headers['x-task-board'], '1')
assert.deepEqual(JSON.parse(requests[0].init.body), {
  title: '写周报（改）',
  priority: 'high',
  note: '周五前提交',
  due: '2026-11-20',
  assignees: ['session-1'],
  parentId: 'task-1',
})
assert.equal(textOf(first.tree).includes('Created'), true)
assert.equal(textOf(first.tree).includes('写周报（改）'), true)
assert.equal(textOf(first.tree).includes('测试对话'), true, 'the created card keeps showing the Session')
assert.equal(requests.length, 1)

/* ── a proposed parent is preselected, even when the board lost it ─────── */

const prefilled = mount(tail.Component, {
  ...baseProps,
  turn: {
    data: {
      get: key => (key === 'taskBoard'
        ? { proposals: [{ ...meta, callId: 'call-parent', parentId: 'task-2', parentTitle: '子项' }] }
        : undefined),
    },
  },
})
assert.equal(textOf(parentTrigger(prefilled.tree)), '子项', 'the proposed parent is shown')
parentTrigger(prefilled.tree).props.onClick()
const preselected = byClass(prefilled.tree, 'is-selected')
assert.equal(preselected.length, 1)
assert.equal(textOf(preselected[0]), '子项', 'the proposed parent row is marked')

const orphan = mount(tail.Component, {
  ...baseProps,
  store: createBoardStore([]),
  turn: {
    data: {
      get: key => (key === 'taskBoard'
        ? { proposals: [{ ...meta, callId: 'call-orphan', parentId: 'gone', parentTitle: '已删除父任务' }] }
        : undefined),
    },
  },
})
assert.equal(textOf(parentTrigger(orphan.tree)), '已删除父任务')
parentTrigger(orphan.tree).props.onClick()
assert.ok(pickerRows(orphan.tree).some(row => textOf(row) === '已删除父任务'),
  'a missing parent stays selectable instead of resetting')

/* ── a remount must not create the same task again ─────────────────────── */

const replay = mount(tail.Component, tailProps)
assert.equal(textOf(replay.tree).includes('Created'), true)
assert.equal(byClass(replay.tree, 'tsk-card-input').length, 0, 'a created card shows no form')
assert.equal(requests.length, 1, 'a remount must not send another POST')

/* ── cancel, multiple proposals and empty turns ────────────────────────── */

const canceledTurn = { data: { get: key => (key === 'taskBoard' ? { proposals: [{ ...meta, callId: 'call-cancel' }] } : undefined) } }
const canceledState = mount(tail.Component, { ...baseProps, turn: canceledTurn })
byClass(canceledState.tree, 'tsk-btn').find(node => textOf(node) === 'Cancel').props.onClick()
assert.equal(textOf(canceledState.tree).includes('nothing was created'), true)
assert.equal(requests.length, 1)

const twiceTurn = {
  data: {
    get: key => (key === 'taskBoard'
      ? { proposals: [{ ...meta, callId: 'call-x' }, { ...meta, title: '整理会议记录', callId: 'call-y' }] }
      : undefined),
  },
}
const twice = mount(tail.Component, { ...baseProps, turn: twiceTurn })
assert.equal(byClass(twice.tree, 'tsk-card').length, 2, 'one card per proposal')

const empty = mount(tail.Component, { ...baseProps, turn: { data: { get: () => undefined } } })
assert.equal(empty.tree, null, 'a turn without proposals contributes nothing')

/* ── without a Session the card assigns nothing ────────────────────────── */

const looseTurn = { data: { get: key => (key === 'taskBoard' ? { proposals: [{ ...meta, title: '无会话任务', callId: 'call-z' }] } : undefined) } }
const loose = mount(tail.Component, { ...baseProps, sessionId: '', readSessions: () => [], turn: looseTurn })
assert.equal(textOf(loose.tree).includes('Session responsible'), false)
byClass(loose.tree, 'is-primary')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, 2)
assert.equal(Object.hasOwn(JSON.parse(requests[1].init.body), 'assignees'), false,
  'a card outside a Session must not invent an assignee')

/* ── completion confirmation: the user's click is the write ─────────────── */

/** Turn data carrying exactly one proposal. */
function oneProposalTurn(proposal) {
  return { data: { get: key => (key === 'taskBoard' ? { proposals: [proposal] } : undefined) } }
}

const doneProposal = {
  kind: 'complete',
  taskId: 'task-1',
  title: '任务面板',
  status: 'todo',
  priority: 'medium',
  due: '',
  reason: '本轮已经补齐了任务上下文，并通过了全部验证',
  callId: 'call-done-ok',
}
const doneStore = createBoardStore(boardTasks.map(task => ({ ...task })))
const doneCard = mount(tail.Component, { ...baseProps, store: doneStore, turn: oneProposalTurn(doneProposal) })
const doneText = textOf(doneCard.tree)
assert.equal(byClass(doneCard.tree, 'tsk-card').length, 1)
assert.equal(doneText.includes('Mark this task as done?'), true)
assert.equal(doneText.includes('任务面板'), true)
assert.equal(doneText.includes('本轮已经补齐了任务上下文，并通过了全部验证'), true)
assert.equal(doneText.includes('Recommendation reason'), true)
assert.equal(byClass(doneCard.tree, 'is-primary').length, 1, 'only the confirm action is primary')

const doneBefore = requests.length
byClass(doneCard.tree, 'is-primary')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, doneBefore + 1, 'confirming sends exactly one PATCH')
const doneRequest = requests[requests.length - 1]
assert.equal(doneRequest.path, '/plugin/task-board/tasks/task-1')
assert.equal(doneRequest.init.method, 'PATCH')
assert.equal(doneRequest.init.headers['x-task-board'], '1')
assert.deepEqual(JSON.parse(doneRequest.init.body), { status: 'done' })
assert.equal(face.store.getSnapshot().tasks.find(task => task.id === 'task-1').status, 'done')
assert.equal(textOf(doneCard.tree).includes('Marked done'), true)
assert.equal(textOf(doneCard.tree).includes('The task status is now Done.'), true)
assert.equal(byClass(doneCard.tree, 'is-primary').length, 0, 'a confirmed card leaves no confirm button')

// Remounting the same tool call must not send the PATCH again.
const doneReplay = mount(tail.Component, { ...baseProps, store: doneStore, turn: oneProposalTurn(doneProposal) })
assert.equal(textOf(doneReplay.tree).includes('Marked done'), true)
assert.equal(requests.length, doneBefore + 1)

// "Not yet" leaves both the task and the shared board untouched.
const cancelDoneStore = createBoardStore(boardTasks.map(task => ({ ...task })))
const cancelDone = mount(tail.Component, {
  ...baseProps,
  store: cancelDoneStore,
  turn: oneProposalTurn({ ...doneProposal, callId: 'call-done-cancel' }),
})
byClass(cancelDone.tree, 'tsk-btn').find(node => textOf(node) === 'Not yet').props.onClick()
assert.equal(textOf(cancelDone.tree).includes('Not marked done'), true)
assert.equal(cancelDoneStore.getSnapshot().tasks.find(task => task.id === 'task-1').status, 'todo')
assert.equal(requests.length, doneBefore + 1)

// A task the user (or another tab) already completed needs no second confirm.
const alreadyDoneStore = createBoardStore(boardTasks.map(task => (
  task.id === 'task-1' ? { ...task, status: 'done' } : { ...task }
)))
const alreadyDone = mount(tail.Component, {
  ...baseProps,
  store: alreadyDoneStore,
  turn: oneProposalTurn({ ...doneProposal, callId: 'call-done-already' }),
})
assert.equal(textOf(alreadyDone.tree).includes('Already done'), true)
assert.equal(byClass(alreadyDone.tree, 'is-primary').length, 0)

// New-task and completion proposals share the turn tail, one card each.
const mixed = mount(tail.Component, {
  ...baseProps,
  store: createBoardStore(boardTasks.map(task => ({ ...task }))),
  turn: {
    data: {
      get: key => (key === 'taskBoard'
        ? { proposals: [{ ...meta, callId: 'call-mix-create' }, { ...doneProposal, callId: 'call-mix-done' }] }
        : undefined),
    },
  },
})
assert.equal(byClass(mixed.tree, 'tsk-card').length, 2, 'new-task and completion proposals share the tail')
assert.equal(textOf(mixed.tree).includes('New task'), true)
assert.equal(textOf(mixed.tree).includes('Mark this task as done?'), true)

/* ── edit confirmation: editable proposal, only the click PATCHes ───────── */

const editProposal = { ...editMeta, callId: 'call-edit-ok' }
const editStore = createBoardStore(boardTasks.map(task => (
  task.id === 'task-2' ? { ...task, note: '旧进展' } : { ...task }
)))
const editCard = mount(tail.Component, { ...baseProps, store: editStore, turn: oneProposalTurn(editProposal) })
const editText = textOf(editCard.tree)
assert.equal(byClass(editCard.tree, 'tsk-card').length, 1)
assert.equal(editText.includes('Confirm these task changes?'), true)
assert.equal(editText.includes('nothing changes until you press “Confirm changes”'), true)
assert.equal(editText.includes('这条任务已经进入新阶段'), true)
assert.equal(editText.includes('Reason for change'), true)
assert.equal(byClass(editCard.tree, 'tsk-card-old').length, 6, 'every proposed field shows its baseline value')
assert.equal(editText.includes('was: Todo'), true)
assert.equal(editText.includes('was: 旧进展'), true)
assert.equal(editText.includes('was: Not set'), true)
assert.ok(byClass(editCard.tree, 'tsk-card-old').some(node => textOf(node).includes('was: 任务面板')))

assert.equal(byClass(editCard.tree, 'tsk-card-input').length, 2, 'title input plus the parent trigger')
assert.equal(byClass(editCard.tree, 'tsk-card-input')[0].props.value, '新的子项标题')
const editSelects = byClass(editCard.tree, 'tsk-card-select')
assert.equal(editSelects.length, 2)
assert.equal(editSelects[0].props.value, 'active')
assert.equal(editSelects[1].props.value, 'high')
assert.equal(byClass(editCard.tree, 'tsk-card-date')[0].props.value, '2026-12-30')
assert.equal(byClass(editCard.tree, 'tsk-card-textarea')[0].props.value, '新进展')
assert.equal(byClass(editCard.tree, 'is-primary')[0].props.disabled, false)
assert.equal(textOf(parentTrigger(editCard.tree)), 'Top level (no parent)', 'the proposed move to top level is preselected')
parentTrigger(editCard.tree).props.onClick()
assert.equal(pickerRows(editCard.tree).length, 2, 'top level plus the only valid parent; self is excluded')
assert.ok(pickerRows(editCard.tree).some(row => textOf(row) === '任务面板'))
assert.equal(pickerRows(editCard.tree).some(row => textOf(row) === '子项'), false)
assert.ok(pickerRows(editCard.tree)[0].props.className.includes('is-selected'))
parentTrigger(editCard.tree).props.onClick()

// The user can adjust the proposed value before confirming.
byClass(editCard.tree, 'tsk-card-input')[0].props.onChange({ target: { value: '用户改后的标题' } })
const editRequestsBefore = requests.length
byClass(editCard.tree, 'is-primary')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, editRequestsBefore + 1, 'confirming sends exactly one PATCH')
const editRequest = requests[requests.length - 1]
assert.equal(editRequest.path, '/plugin/task-board/tasks/task-2')
assert.equal(editRequest.init.method, 'PATCH')
assert.equal(editRequest.init.headers['x-task-board'], '1')
assert.deepEqual(JSON.parse(editRequest.init.body), {
  title: '用户改后的标题',
  status: 'active',
  priority: 'high',
  due: '2026-12-30',
  note: '新进展',
  parentId: null,
})
assert.equal(face.store.getSnapshot().tasks.find(task => task.id === 'task-2').title, '用户改后的标题')
assert.equal(textOf(editCard.tree).includes('Changes saved'), true)
assert.equal(textOf(editCard.tree).includes('用户改后的标题'), true)
assert.equal(byClass(editCard.tree, 'is-primary').length, 0, 'a confirmed edit leaves no confirm button')

// Remounting the same tool call must not send the PATCH again.
const editReplay = mount(tail.Component, { ...baseProps, store: editStore, turn: oneProposalTurn(editProposal) })
assert.equal(textOf(editReplay.tree).includes('Changes saved'), true)
assert.equal(byClass(editReplay.tree, 'tsk-card-input').length, 0)
assert.equal(requests.length, editRequestsBefore + 1)

// Cancel leaves the task and shared board untouched.
const cancelEditStore = createBoardStore(boardTasks.map(task => ({ ...task })))
const cancelEdit = mount(tail.Component, {
  ...baseProps,
  store: cancelEditStore,
  turn: oneProposalTurn({ ...editMeta, callId: 'call-edit-cancel' }),
})
const cancelEditBefore = requests.length
byClass(cancelEdit.tree, 'tsk-btn').find(node => textOf(node) === 'Cancel').props.onClick()
assert.equal(textOf(cancelEdit.tree).includes('Changes canceled'), true)
assert.equal(textOf(cancelEdit.tree).includes('The task is unchanged.'), true)
assert.equal(cancelEditStore.getSnapshot().tasks.find(task => task.id === 'task-2').title, '子项')
assert.equal(requests.length, cancelEditBefore)

/* ── only proposed fields are editable; clears map to null / empty ──────── */

const clearMeta = {
  ...editMeta,
  callId: 'call-edit-clear',
  base: { ...editBase, due: '2026-12-31', note: '旧进展' },
  changes: { priority: 'high', due: '', note: '' },
  reason: '',
}
const clearStore = createBoardStore(boardTasks.map(task => (
  task.id === 'task-2' ? { ...task, due: '2026-12-31', note: '旧进展' } : { ...task }
)))
const clearCard = mount(tail.Component, { ...baseProps, store: clearStore, turn: oneProposalTurn(clearMeta) })
assert.equal(byClass(clearCard.tree, 'tsk-card-input').length, 0, 'unproposed title is not editable')
assert.equal(byClass(clearCard.tree, 'tsk-card-select').length, 1, 'only priority is offered')
assert.equal(byClass(clearCard.tree, 'tsk-card-date').length, 1)
assert.equal(byClass(clearCard.tree, 'tsk-card-textarea').length, 1)
assert.equal(byClass(clearCard.tree, 'tsk-card-parent-trigger').length, 0, 'parent is not offered when unchanged')
assert.equal(textOf(clearCard.tree).includes('Reason for change'), false)
assert.ok(byClass(clearCard.tree, 'tsk-card-old').some(node => textOf(node).includes('was: 2026-12-31')))
const clearBefore = requests.length
byClass(clearCard.tree, 'is-primary')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, clearBefore + 1)
assert.deepEqual(JSON.parse(requests[requests.length - 1].init.body), {
  priority: 'high',
  due: null,
  note: '',
})
assert.equal(textOf(clearCard.tree).includes('Changes saved'), true)

// Reverting every proposed field disables the confirm button and writes nothing.
const revertMeta = {
  ...editMeta,
  callId: 'call-edit-revert',
  base: { ...editBase, priority: 'medium' },
  changes: { priority: 'high' },
  reason: '',
}
const revertStore = createBoardStore(boardTasks.map(task => ({ ...task })))
const revertCard = mount(tail.Component, { ...baseProps, store: revertStore, turn: oneProposalTurn(revertMeta) })
byClass(revertCard.tree, 'tsk-card-select')[0].props.onChange({ target: { value: 'medium' } })
assert.equal(byClass(revertCard.tree, 'is-primary')[0].props.disabled, true)
assert.equal(textOf(revertCard.tree).includes('No changes left to save'), true)
const revertBefore = requests.length
byClass(revertCard.tree, 'is-primary')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, revertBefore)
assert.equal(textOf(revertCard.tree).includes('nothing to save'), true)
assert.equal(revertStore.getSnapshot().tasks.find(task => task.id === 'task-2').priority, 'medium')

/* ── a failed PATCH stays on the card and can be retried ────────────────── */

const failStore = createBoardStore(boardTasks.map(task => ({ ...task })))
const failCard = mount(tail.Component, {
  ...baseProps,
  store: failStore,
  turn: oneProposalTurn({ ...editMeta, callId: 'call-edit-fail', base: { ...editBase, priority: 'medium' }, changes: { priority: 'high' } }),
})
const failBefore = requests.length
let failCalls = 0
const successFetch = globalThis.fetch
globalThis.fetch = async () => {
  failCalls += 1
  return {
    ok: false,
    status: 500,
    async json() {
      return { error: 'disk full' }
    },
  }
}
byClass(failCard.tree, 'is-primary')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(failCalls, 1)
assert.equal(textOf(failCard.tree).includes('disk full'), true)
assert.equal(byClass(failCard.tree, 'is-primary').length, 1, 'a failed edit remains confirmable')
assert.equal(byClass(failCard.tree, 'is-primary')[0].props.disabled, false)
assert.equal(failStore.getSnapshot().tasks.find(task => task.id === 'task-2').priority, 'medium')
assert.equal(requests.length, failBefore)
globalThis.fetch = successFetch
byClass(failCard.tree, 'is-primary')[0].props.onClick()
await new Promise(resolve => setTimeout(resolve, 0))
assert.equal(requests.length, failBefore + 1)
assert.equal(face.store.getSnapshot().tasks.find(task => task.id === 'task-2').priority, 'high')
assert.equal(textOf(failCard.tree).includes('Changes saved'), true)

// All three kinds share the tail and render one card each.
const mixedWithEdit = mount(tail.Component, {
  ...baseProps,
  store: createBoardStore(boardTasks.map(task => ({ ...task }))),
  turn: {
    data: {
      get: key => (key === 'taskBoard'
        ? { proposals: [
            { ...meta, callId: 'call-mix-create-3' },
            { ...doneProposal, callId: 'call-mix-done-3' },
            { ...editMeta, callId: 'call-mix-edit-3', base: { ...editBase, priority: 'medium' }, changes: { priority: 'high' } },
          ] }
        : undefined),
    },
  },
})
assert.equal(byClass(mixedWithEdit.tree, 'tsk-card').length, 3, 'new, done and edit proposals share the tail')
assert.equal(textOf(mixedWithEdit.tree).includes('New task'), true)
assert.equal(textOf(mixedWithEdit.tree).includes('Mark this task as done?'), true)
assert.equal(textOf(mixedWithEdit.tree).includes('Confirm these task changes?'), true)

console.log('registered slots:', registrations.map(entry => entry.config.name + ':' + (entry.config.key || entry.config.id)).join(', '))
console.log('posted:', requests[0].path, requests[0].init.method)
console.log('ok: new, edit and done cards fold per Turn, render at the turn tail, and only the confirm writes')
