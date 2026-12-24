/**
 * Exercise the task-board Host half without DSH: mount `apply()` on a fake
 * context, capture the tools and the board route, and drive them against a
 * temporary `DSH_HOME` so the user's real board is never touched.
 *
 * The contract under test: the agent may read the board and may open a
 * "new task" card, but only the user's click (the same route the panel uses)
 * writes a task. There is no tool that changes a task's status.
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

assert.deepEqual([...tools.keys()].sort(), ['task_board_list', 'task_board_propose'])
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
assert.match(initialBrief, /收尾提醒/)
assert.match(initialBrief, /最终答复末尾/)
assert.match(initialBrief, /标为完成/)
assert.match(initialBrief, /不能修改任务状态/)
assert.equal(promptContext.text({ agent: { session: { id: 'session-a' } } }), initialBrief)
assert.equal(promptContext.text({ session: { id: 'session-b' } }), '', 'a Session only sees tasks assigned to itself')
assert.equal(promptContext.text({}), '', 'an assembly without a Session contributes no tasks')

const list = tools.get('task_board_list')
const propose = tools.get('task_board_propose')

for (const tool of [list, propose]) {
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

assert.ok(!tools.has('task_board_update'), 'the agent must not be able to change a task')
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
assert.match(briefOf('session-a'), /- \[待办\/高\] 写周报（截止 2026-11-20；备注：周五前提交）/)

changed = await api('PATCH', `/plugin/task-board/tasks/${payload.created.id}`, { status: 'done' })
assert.equal(changed.status, 200)
assert.ok(!briefOf('session-a').includes('写周报'), 'a task the user ticked done leaves the brief')

changed = await api('PATCH', `/plugin/task-board/tasks/${payload.created.id}`, { status: 'todo', assignees: [] })
assert.equal(changed.status, 200)
assert.ok(!briefOf('session-a').includes('写周报'), 'unlinking a Session removes the task from its brief')

// Priority, deadline and direct-child progress are enough for the model to
// judge whether this turn is the one that should ask about completion.
await addTask({
  title: '更早截止的高优先级', status: 'blocked', priority: 'high', due: '2026-12-27', assignees: ['session-a'],
})
await addTask({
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
assert.ok(reminder.includes('- [进行中/高] 先做的高优先级（截止 2026-12-28；备注：第一行 第二行）'))
assert.ok(reminder.includes('- [待办/高] 有子任务的大任务（截止 2026-12-30；子任务 1/2 已完成）'))
assert.ok(reminder.includes('- [受阻/高] 更早截止的高优先级（截止 2026-12-27）'))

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

console.log('tools:', [...tools.keys()].join(', '))
console.log('--- list text ---')
console.log(nested.text)
console.log('--- proposal text ---')
console.log(proposal.text)
console.log('--- assigned task brief (session-a) ---')
console.log(reminder)
console.log('ok: the agent reads, proposes, and sees only its own open tasks; only the confirmed card writes')

rmSync(home, { recursive: true, force: true })
