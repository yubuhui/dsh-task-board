/**
 * Exercise the task-board Host half without DSH: mount `apply()` on a fake
 * context, capture the tools and the board route, and drive them against a
 * temporary `DSH_HOME` so the user's real board is never touched.
 *
 * The contract under test: the agent may read the board, open a "new task"
 * card, offer an "edit task" card, and offer a "confirm done" card; only the
 * user's click (the same routes the panel uses) writes a task, edits it or
 * marks it done. There is no tool that changes a task by itself.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'task-board-tools-'))
process.env.DSH_HOME = home

/** The board already holds one task, so parent lookups have something real. */
const parent = {
  id: 'parent-1',
  title: '瀛络小程序',
  status: 'todo',
  priority: 'medium',
  due: null,
  note: '',
  assignees: ['session-a'],
  parentId: null,
  createdAt: 1,
  updatedAt: 1,
  doneAt: null,
}
mkdirSync(join(home, 'task-board'), { recursive: true })
const storePath = join(home, 'task-board', 'tasks.json')
writeFileSync(storePath, JSON.stringify({ version: 1, tasks: [parent] }), 'utf8')
const before = readFileSync(storePath, 'utf8')

const { apply, inject } = await import('../index.js')

/** One captured tool. */
const tools = new Map()
/** One captured web route. */
const routes = []
/** The runtime prompt context the Host registers for the model. */
let promptContext
/** Captured Host event listeners, by event name. */
const listeners = new Map()

const ctx = {
  effect(run) {
    const dispose = run()
    return typeof dispose === 'function' ? dispose : () => {}
  },
  webServer: {
    register(config) {
      routes.push(config)
      return () => {}
    },
  },
  sessionQuery: {
    async readSession() {
      return { events: [] }
    },
  },
  agents: {
    get() {
      return undefined
    },
  },
  tools: {
    register(tool) {
      tools.set(tool.name, tool)
      return () => {}
    },
  },
  inject(dependencies, callback) {
    if (!dependencies.includes('systemPrompt')) return
    const scope = {
      systemPrompt: {
        context(definition) {
          promptContext = definition
          return () => {
            if (promptContext === definition) promptContext = undefined
          }
        },
      },
    }
    const dispose = callback(scope)
    return typeof dispose === 'function' ? dispose : () => {}
  },
  on(event, listener) {
    listeners.set(event, listener)
    return () => {
      listeners.delete(event)
    }
  },
}

apply(ctx)

assert.deepEqual([...tools.keys()].sort(), [
  'task_board_list', 'task_board_propose', 'task_board_propose_done', 'task_board_propose_edit',
])
assert.ok(inject.includes('tools'), 'the Host half must declare the tools service')
assert.equal(routes.length, 1, 'the board route must still be registered')
assert.ok(promptContext, 'the Host half must register a prompt context for assigned tasks')
assert.equal(promptContext.name, 'task-board:assigned')
assert.equal(typeof promptContext.order, 'number')
assert.equal(promptContext.interpolate, false, 'task text is literal data, never prompt-variable syntax')
assert.equal(typeof listeners.get('agent/pre-step'), 'function', 'the first step must load the board before admission')

// `assemble()` runs before `agent/pre-step`, then refreshes runtime context:
// awaiting the store in the listener is what makes the first admitted step
// carry the tasks even before a browser or a tool has read the board.
const preStep = await listeners.get('agent/pre-step')({}, async () => ({ kind: 'enter' }))
assert.deepEqual(preStep, { kind: 'enter' }, 'the prompt loader must not alter the step decision')

const initialBrief = promptContext.text({ session: { id: 'session-a' } })
assert.match(initialBrief, /^【任务面板】/)
assert.match(initialBrief, /瀛络小程序/)
assert.match(initialBrief, /^- \[待办\/中\] 瀛络小程序 · id=parent-1$/m, 'each brief row carries the id the completion tool takes')
assert.match(initialBrief, /收尾提醒/)
assert.match(initialBrief, /最终答复末尾/)
assert.match(initialBrief, /标为完成/)
assert.match(initialBrief, /不能修改任务状态/)
assert.match(initialBrief, /task_board_propose_done/)
assert.match(initialBrief, /「确认完成」卡片/)
assert.match(initialBrief, /taskId 用清单里的 id/)
assert.match(initialBrief, /由用户决定是否标为完成/)
assert.match(initialBrief, /task_board_propose_edit/)
assert.match(initialBrief, /「确认修改」卡片/)
assert.match(initialBrief, /由用户确认后才会写入/)
assert.match(initialBrief, /不能修改任务状态或其他字段/)
assert.equal(promptContext.text({ agent: { session: { id: 'session-a' } } }), initialBrief)
assert.equal(promptContext.text({ session: { id: 'session-b' } }), '', 'a Session only sees tasks assigned to itself')
assert.equal(promptContext.text({}), '', 'an assembly without a Session contributes no tasks')

const list = tools.get('task_board_list')
const propose = tools.get('task_board_propose')
const proposeEdit = tools.get('task_board_propose_edit')
const proposeDone = tools.get('task_board_propose_done')

for (const tool of [list, propose, proposeEdit, proposeDone]) {
  assert.equal(tool.parameters.type, 'object')
  assert.equal(tool.output.schema.type, 'object')
  assert.equal(typeof tool.output.render, 'function')
  assert.equal(typeof tool.execute, 'function')
}

assert.match(propose.description, /本轮不会解决/)
assert.match(propose.description, /主动提议建卡/)
assert.match(propose.description, /task_board_list 按关键词查重/)
assert.match(propose.description, /不要重复建卡/)
assert.match(propose.description, /拒绝过就不再提/)
assert.match(propose.description, /马上就会动手的事项不要建卡/)
assert.match(propose.description, /同一轮有几个彼此独立的待办/)
assert.match(propose.description, /分别多次调用/)
assert.match(propose.description, /每个问题各排一张卡片/)
assert.match(propose.description, /不要合并成一条，也不要只提第一个/)
assert.match(propose.parameters.properties.title.description, /用户能看懂的现象或想要的结果/)
assert.match(propose.parameters.properties.title.description, /不要写「titleType 枚举漏 institution」/)
assert.match(propose.parameters.properties.title.description, /事业单位抬头开票申请提交会被拒绝/)
assert.match(propose.parameters.properties.note.description, /先写现在会出现什么现象/)
assert.match(propose.parameters.properties.note.description, /改完后的结果/)
assert.match(propose.parameters.properties.note.description, /不要只贴根因、代码位置或修法/)

assert.match(proposeDone.description, /「确认完成」卡片/)
assert.match(proposeDone.description, /只提议、不写任何数据/)
assert.match(proposeDone.description, /用户点卡片上的「标为完成」/)
assert.match(proposeDone.description, /一次只提一条；几条都确实完成就分别调用/)
assert.match(proposeDone.description, /reason 要写给用户看/)
assert.match(proposeDone.parameters.properties.taskId.description, /任务上下文每行末尾的 id/)
assert.match(proposeDone.parameters.properties.reason.description, /写给用户看/)
assert.deepEqual(proposeDone.parameters.required, ['taskId'])
assert.match(list.description, /「确认完成」卡片/)
assert.match(list.description, /detail=true/)
assert.match(list.parameters.properties.detail.description, /完整备注/)

assert.match(proposeEdit.description, /「确认修改」卡片/)
assert.match(proposeEdit.description, /只提议、不写任何数据/)
assert.match(proposeEdit.description, /用户点卡片上的「确认修改」/)
assert.match(proposeEdit.description, /同一任务的多处修改合并到一次调用/)
assert.match(proposeEdit.description, /detail=true/)
assert.match(proposeEdit.description, /task_board_propose_done/)
assert.deepEqual(proposeEdit.parameters.required, ['taskId'])
assert.deepEqual(proposeEdit.parameters.properties.status.enum, ['todo', 'active', 'blocked'])
assert.deepEqual(proposeEdit.parameters.properties.priority.enum, ['high', 'medium', 'low'])
assert.match(proposeEdit.parameters.properties.reason.description, /写给用户看|用户能看懂/)
assert.match(proposeEdit.parameters.properties.parentId.description, /空字符串表示移到顶层/)

assert.ok(!tools.has('task_board_update'), 'the agent must not be able to change a task')
assert.ok(!tools.has('task_board_edit'), 'editing is a card the user confirms, not a tool side effect')
assert.ok(!tools.has('task_board_create'), 'creating is a card the user confirms, not a tool side effect')

/**
 * Check one canonical value against the declared output shape.
 * @param tool - definition whose schema is enforced.
 * @param value - canonical value returned by execute.
 */
function assertOutput(tool, value) {
  const { schema } = tool.output
  assert.deepEqual(Object.keys(value).sort(), [...schema.required].sort())
  assert.equal(schema.additionalProperties, false)
  for (const [key, field] of Object.entries(schema.properties)) {
    const expected = field.type === 'integer' ? 'number' : field.type
    assert.equal(typeof value[key], expected, `${tool.name}.${key} must be a ${expected}`)
  }
}

const listed = await list.execute({})
assertOutput(list, listed)
assert.equal(listed.total, 1)
assert.match(listed.text, /瀛络小程序/)

const proposal = await propose.execute({ title: '写周报', priority: 'high', due: '2026-11-20', note: '周五前提交' })
assertOutput(propose, proposal)
assert.equal(proposal.title, '写周报')
assert.equal(proposal.priority, 'high')
assert.equal(proposal.due, '2026-11-20')
assert.match(proposal.text, /是否创建由你/)
assert.equal(readFileSync(storePath, 'utf8'), before, 'proposing a task must not write the board')

const meta = propose.output.presentationMeta({}, proposal)
assert.deepEqual(Object.keys(meta).sort(), ['due', 'note', 'parentId', 'parentTitle', 'priority', 'title'])

const blank = await propose.execute({})
assert.equal(blank.title, '')
assert.equal(blank.priority, 'medium')
assert.match(blank.text, /空白/)

const child = await propose.execute({ title: '汇总数据', parentId: parent.id })
assert.equal(child.parentTitle, '瀛络小程序')
assert.match(child.text, /父任务「瀛络小程序」/)

await assert.rejects(() => propose.execute({ title: 'x', due: '2026/11/20' }), /YYYY-MM-DD/)
await assert.rejects(() => propose.execute({ title: 'x', parentId: 'missing' }), /父任务不存在/)

/** A response that records what the route wrote. */
function fakeResponse() {
  const record = { status: 0, body: '' }
  return {
    record,
    writeHead(status) {
      record.status = status
    },
    end(text) {
      record.body = text ?? ''
    },
  }
}

/** A request with one JSON body, shaped the way `readBody` consumes it. */
function fakeRequest(method, url, body) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  return {
    method,
    url,
    headers: { 'x-task-board': '1' },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
}

/** Drive one guarded board route and parse its JSON response. */
async function api(method, url, body) {
  const response = fakeResponse()
  await route(fakeRequest(method, url, body), response)
  return {
    status: response.record.status,
    body: response.record.body === '' ? undefined : JSON.parse(response.record.body),
  }
}

const route = routes[0].handler
const denied = fakeResponse()
await route({ method: 'GET', url: '/plugin/task-board/tasks', headers: {} }, denied)
assert.equal(denied.record.status, 403, 'the board route keeps its request guard')

// This is exactly what the card's 「创建」 button posts after the user clicks.
const created = fakeResponse()
await route(fakeRequest('POST', '/plugin/task-board/tasks', {
  title: '写周报',
  priority: 'high',
  due: '2026-11-20',
  note: '周五前提交',
}), created)
assert.equal(created.record.status, 201)
const payload = JSON.parse(created.record.body)
assert.equal(payload.created.title, '写周报')
assert.equal(payload.tasks.length, 2)

const after = await list.execute({})
assert.equal(after.total, 2)
assert.equal(after.open, 2)
assert.match(after.text, /写周报/)

const withChild = fakeResponse()
await route(fakeRequest('POST', '/plugin/task-board/tasks', { title: '汇总数据', parentId: parent.id }), withChild)
assert.equal(withChild.record.status, 201)

const board = JSON.parse(readFileSync(storePath, 'utf8'))
assert.equal(board.tasks.length, 3)
assert.equal(board.tasks.find(task => task.title === '汇总数据').parentId, parent.id)

const nested = await list.execute({})
assert.match(nested.text, /^ {2}- 汇总数据/m, 'a subtask is indented under its parent')

// --- The runtime brief follows links, edits and ticks without another tool call ---
/** Read the task brief for one Session the way an agent step would. */
function briefOf(sessionId) {
  return promptContext.text({ agent: { session: { id: sessionId } } })
}

/** Create one task through the same route the panel and cards use. */
async function addTask(fields) {
  const result = await api('POST', '/plugin/task-board/tasks', fields)
  assert.equal(result.status, 201, `creating ${fields.title} must succeed`)
  return result.body.created
}

assert.ok(!briefOf('session-a').includes('写周报'))
let changed = await api('PATCH', `/plugin/task-board/tasks/${payload.created.id}`, { assignees: ['session-a'] })
assert.equal(changed.status, 200)
assert.ok(briefOf('session-a').includes(
  `- [待办/高] 写周报（截止 2026-11-20；备注：周五前提交） · id=${payload.created.id}`))

changed = await api('PATCH', `/plugin/task-board/tasks/${payload.created.id}`, { status: 'done' })
assert.equal(changed.status, 200)
assert.ok(!briefOf('session-a').includes('写周报'), 'a task the user ticked done leaves the brief')

changed = await api('PATCH', `/plugin/task-board/tasks/${payload.created.id}`, { status: 'todo', assignees: [] })
assert.equal(changed.status, 200)
assert.ok(!briefOf('session-a').includes('写周报'), 'unlinking a Session removes the task from its brief')

// Priority, deadline and direct-child progress are enough for the model to
// judge whether this turn is the one that should ask about completion.
const earlier = await addTask({
  title: '更早截止的高优先级', status: 'blocked', priority: 'high', due: '2026-12-27', assignees: ['session-a'],
})
const active = await addTask({
  title: '先做的高优先级', status: 'active', priority: 'high', due: '2026-12-28',
  note: '第一行\n第二行', assignees: ['session-a'],
})
await addTask({
  title: '低优先级但很早截止', priority: 'low', due: '2026-01-01', assignees: ['session-a'],
})
await addTask({
  title: '已完成的不出现', status: 'done', priority: 'high', assignees: ['session-a'],
})
await addTask({
  title: '别的会话的任务', priority: 'high', due: '2026-12-26', assignees: ['session-b'],
})
const parentTask = await addTask({
  title: '有子任务的大任务', priority: 'high', due: '2026-12-30', assignees: ['session-a'],
})
await addTask({ title: '大任务已完成的子项', status: 'done', parentId: parentTask.id })
await addTask({ title: '大任务未完成的子项', parentId: parentTask.id })
await addTask({
  title: '两个会话共同负责', priority: 'medium', assignees: ['session-a', 'session-b'],
})

let reminder = briefOf('session-a')
assert.ok(reminder.includes('更早截止的高优先级'))
assert.ok(reminder.includes('先做的高优先级'))
assert.ok(reminder.includes('有子任务的大任务'))
assert.ok(reminder.includes('低优先级但很早截止'))
assert.ok(reminder.includes('两个会话共同负责'), 'a task can belong to more than one conversation')
assert.ok(!reminder.includes('已完成的不出现'), 'done tasks are omitted')
assert.ok(!reminder.includes('别的会话的任务'), 'another Session\'s task is not leaked')
assert.ok(!reminder.includes('大任务已完成的子项'))
assert.ok(!reminder.includes('大任务未完成的子项'), 'unassigned children are progress, not task rows')
assert.ok(!briefOf('session-b').includes('更早截止的高优先级'))
assert.ok(briefOf('session-b').includes('别的会话的任务'))
assert.ok(briefOf('session-b').includes('两个会话共同负责'))

assert.ok(reminder.indexOf('更早截止的高优先级') < reminder.indexOf('先做的高优先级'))
assert.ok(reminder.indexOf('先做的高优先级') < reminder.indexOf('有子任务的大任务'))
assert.ok(reminder.indexOf('有子任务的大任务') < reminder.indexOf('低优先级但很早截止'))
assert.ok(reminder.includes(`- [进行中/高] 先做的高优先级（截止 2026-12-28；备注：第一行 第二行） · id=${active.id}`))
assert.ok(reminder.includes(`- [待办/高] 有子任务的大任务（截止 2026-12-30；子任务 1/2 已完成） · id=${parentTask.id}`))
assert.ok(reminder.includes(`- [受阻/高] 更早截止的高优先级（截止 2026-12-27） · id=${earlier.id}`))

// Same priority and no deadline: recency decides, and a route edit is visible
// at the very next assembly without a reload.
const older = await addTask({ title: '同档先建', priority: 'high', assignees: ['session-a'] })
await new Promise(resolve => setTimeout(resolve, 20))
const newer = await addTask({ title: '同档后建', priority: 'high', assignees: ['session-a'] })
let recency = briefOf('session-a')
assert.ok(recency.indexOf('同档后建') < recency.indexOf('同档先建'))
await new Promise(resolve => setTimeout(resolve, 20))
changed = await api('PATCH', `/plugin/task-board/tasks/${older.id}`, { note: '刚更新过' })
assert.equal(changed.status, 200)
recency = briefOf('session-a')
assert.ok(recency.indexOf('同档先建') < recency.indexOf('同档后建'), 'an update moves the task up without reloading the board')

// User-written titles and notes are literal, single-line, bounded data.
await addTask({
  title: '含 {{cwd}} 的标题',
  note: '{{cwd}} ' + '很长的备注'.repeat(60) + '\n第二行',
  assignees: ['session-y'],
})
const literalBrief = briefOf('session-y')
assert.ok(literalBrief.includes('含 {{cwd}} 的标题'))
assert.ok(literalBrief.includes('备注：{{cwd}}'), 'literal template syntax is preserved, never interpolated')
assert.ok(literalBrief.includes('…'), 'an oversized note is cut with an ellipsis')
assert.ok(!literalBrief.includes('第二行'), 'a newline in a note cannot add prompt lines')
assert.ok(!literalBrief.includes('很长的备注'.repeat(30)), 'an oversized note is clamped to the budget')

for (let index = 1; index <= 25; index += 1) {
  await addTask({
    title: `批量-${String(index).padStart(2, '0')}`,
    priority: 'high',
    due: `2030-01-${String(index).padStart(2, '0')}`,
    assignees: ['session-z'],
  })
}
const batchBrief = briefOf('session-z')
assert.ok(batchBrief.includes('批量-01'))
assert.ok(batchBrief.includes('批量-20'))
assert.ok(!batchBrief.includes('批量-21'))
assert.match(batchBrief, /另有 5 条未列出，可用 task_board_list 搜索/)
assert.equal((batchBrief.match(/^- \[/gm) ?? []).length, 20, 'the brief shows at most 20 tasks')

// --- Completion is a user-confirmed proposal, never a tool side effect ---
const doneCandidate = await addTask({
  title: '已经完成但还待确认的任务', status: 'active', priority: 'medium', assignees: ['session-a'],
})
assert.ok(briefOf('session-a').includes(` · id=${doneCandidate.id}`), 'the brief carries the id the completion tool takes')
const boardBeforeDoneProposal = readFileSync(storePath, 'utf8')
const doneProposal = await proposeDone.execute({
  taskId: doneCandidate.id,
  reason: '本轮已经补齐功能并通过全部验证，可以标为完成了',
})
assertOutput(proposeDone, doneProposal)
assert.equal(doneProposal.taskId, doneCandidate.id)
assert.equal(doneProposal.title, doneCandidate.title)
assert.equal(doneProposal.status, 'active')
assert.equal(doneProposal.priority, 'medium')
assert.equal(doneProposal.due, '')
assert.match(doneProposal.reason, /补齐功能/)
assert.match(doneProposal.text, /是否标为完成由你在卡片上点「标为完成」决定/)
assert.equal(readFileSync(storePath, 'utf8'), boardBeforeDoneProposal, 'proposing completion must not write the board')

const doneMeta = proposeDone.output.presentationMeta({}, doneProposal)
assert.deepEqual(Object.keys(doneMeta).sort(), ['due', 'kind', 'priority', 'reason', 'status', 'taskId', 'title'])
assert.equal(doneMeta.kind, 'complete')
assert.equal(doneMeta.taskId, doneCandidate.id)

await assert.rejects(() => proposeDone.execute({}), /taskId 必填/)
await assert.rejects(() => proposeDone.execute({ taskId: 'missing-task' }), /任务不存在/)

const confirmedDone = await api('PATCH', `/plugin/task-board/tasks/${doneCandidate.id}`, { status: 'done' })
assert.equal(confirmedDone.status, 200)
assert.equal(confirmedDone.body.updated.status, 'done')
assert.ok(!briefOf('session-a').includes('已经完成但还待确认的任务'), 'a confirmed task leaves the brief')
await assert.rejects(() => proposeDone.execute({ taskId: doneCandidate.id }), /已经是已完成状态/)

// --- Editing is a proposal too: the confirmed card is the only PATCH ---------
/** Check one edit proposal against its declared output shape. */
function assertEditOutput(value) {
  const { schema } = proposeEdit.output
  assert.deepEqual(Object.keys(value).sort(), [...schema.required].sort())
  assert.equal(schema.additionalProperties, false)
  for (const key of ['taskId', 'title', 'reason', 'text']) {
    assert.equal(typeof value[key], 'string', `taskId/title/reason/text must be strings (${key})`)
  }
  for (const group of ['base', 'changes']) {
    assert.equal(typeof value[group], 'object')
    assert.equal(value[group] !== null, true)
    for (const [key, field] of Object.entries(value[group])) {
      assert.equal(schema.properties[group].properties[key].type, 'string')
      assert.equal(typeof field, 'string', `edit.${group}.${key} must be a string`)
    }
  }
}

const longTitle = '需要核对的超长标题-' + '标题'.repeat(28)
const longNote = '现在：超长备注开头；' + '细节'.repeat(80) + '。改完后的结果：保留完整内容。'
const editCandidate = await addTask({
  title: longTitle,
  status: 'todo',
  priority: 'medium',
  due: '2026-12-31',
  note: longNote,
  assignees: ['session-a'],
})
const editChild = await addTask({ title: '待移动的子任务', parentId: editCandidate.id })

const compact = await list.execute({ query: '超长备注' })
assert.match(compact.text, /…/, 'default list keeps the summary short')
assert.equal(compact.text.includes('保留完整内容'), false)
assert.equal(compact.text.includes('父任务='), false)
const detailed = await list.execute({ query: '超长备注', detail: true })
assert.ok(detailed.text.includes(longTitle), 'detail=true shows the full title')
assert.ok(detailed.text.includes('保留完整内容'), 'detail=true shows the whole note')
assert.ok(detailed.text.includes('父任务=顶层'), 'detail=true exposes the parent id for moving')
assert.ok((await list.execute({ query: '待移动的子任务', detail: true })).text.includes(`父任务=${editCandidate.id}`))

const boardBeforeEdit = readFileSync(storePath, 'utf8')
const editProposal = await proposeEdit.execute({
  taskId: editCandidate.id,
  title: '修改后的标题',
  status: 'active',
  priority: 'high',
  due: '2026-12-30',
  note: '更新后的备注',
  reason: '进展有变化',
})
assertEditOutput(editProposal)
assert.equal(editProposal.taskId, editCandidate.id)
assert.equal(editProposal.title, longTitle)
assert.deepEqual(editProposal.base, {
  title: longTitle,
  status: 'todo',
  priority: 'medium',
  due: '2026-12-31',
  note: longNote,
  parentId: '',
  parentTitle: '',
})
assert.deepEqual(editProposal.changes, {
  title: '修改后的标题',
  status: 'active',
  priority: 'high',
  due: '2026-12-30',
  note: '更新后的备注',
})
assert.equal(editProposal.reason, '进展有变化')
assert.match(editProposal.text, /「确认修改」卡片/)
assert.match(editProposal.text, /将修改：/)
assert.match(editProposal.text, /是否保存由你在卡片上点「确认修改」决定/)

const editMeta = proposeEdit.output.presentationMeta({}, editProposal)
assert.equal(editMeta.kind, 'edit')
assert.equal(editMeta.taskId, editCandidate.id)
assert.equal(editMeta.title, longTitle)
assert.equal(editMeta.priority, 'medium')
assert.equal(editMeta.due, '2026-12-31')
assert.deepEqual(editMeta.base, editProposal.base)
assert.deepEqual(editMeta.changes, editProposal.changes)
assert.equal(editMeta.reason, '进展有变化')

const partialEdit = await proposeEdit.execute({ taskId: editCandidate.id, status: 'blocked' })
assertEditOutput(partialEdit)
assert.deepEqual(partialEdit.changes, { status: 'blocked' })
assert.equal(partialEdit.base.status, 'todo')

const clearingEdit = await proposeEdit.execute({ taskId: editCandidate.id, due: '', note: '' })
assert.deepEqual(clearingEdit.changes, { due: '', note: '' })

const movingEdit = await proposeEdit.execute({ taskId: editCandidate.id, parentId: parent.id })
assert.deepEqual(movingEdit.changes, { parentId: parent.id, parentTitle: '瀛络小程序' })

const topEdit = await proposeEdit.execute({ taskId: editChild.id, parentId: '' })
assert.equal(topEdit.base.parentId, editCandidate.id)
assert.equal(topEdit.base.parentTitle, longTitle)
assert.deepEqual(topEdit.changes, { parentId: '', parentTitle: '' })
assert.match(topEdit.text, /父任务 /)

await assert.rejects(() => proposeEdit.execute({}), /taskId 必填/)
await assert.rejects(() => proposeEdit.execute({ taskId: 'missing-task', title: 'x' }), /任务不存在/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id }), /至少提供/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, status: 'todo' }), /没有需要确认的修改/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, title: '   ' }), /标题不能为空/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, status: 'invalid' }), /status 只能/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, status: 'done' }), /task_board_propose_done/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, priority: 'urgent' }), /priority 只能/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, due: '2026/12/30' }), /YYYY-MM-DD/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, parentId: editCandidate.id }), /自己的父任务/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, parentId: 'missing-parent' }), /父任务不存在/)
await assert.rejects(() => proposeEdit.execute({ taskId: editCandidate.id, parentId: editChild.id }), /自己的子树/)
assert.equal(readFileSync(storePath, 'utf8'), boardBeforeEdit, 'proposing an edit must not write the board')

// The card's confirm button PATCHes only the fields the user confirmed; fields
// outside the approved edit stay as they were.
const confirmedEdit = await api('PATCH', `/plugin/task-board/tasks/${editCandidate.id}`, {
  title: '修改后的标题',
  priority: 'high',
})
assert.equal(confirmedEdit.status, 200)
assert.equal(confirmedEdit.body.updated.title, '修改后的标题')
assert.equal(confirmedEdit.body.updated.priority, 'high')
assert.equal(confirmedEdit.body.updated.status, 'todo')
assert.equal(confirmedEdit.body.updated.due, '2026-12-31')
assert.equal(confirmedEdit.body.updated.note, longNote)
const followUpEdit = await proposeEdit.execute({ taskId: editCandidate.id, title: '再改一次' })
assert.equal(followUpEdit.base.title, '修改后的标题')
assert.equal(followUpEdit.base.priority, 'high')
assert.equal(followUpEdit.base.due, '2026-12-31')

console.log('tools:', [...tools.keys()].join(', '))
console.log('--- list text ---')
console.log(nested.text)
console.log('--- proposal text ---')
console.log(proposal.text)
console.log('--- assigned task brief (session-a) ---')
console.log(reminder)
console.log('ok: the agent reads, proposes, and sees only its own open tasks; only the confirmed card writes')

rmSync(home, { recursive: true, force: true })
