/**
 * Browser half of the task board.
 *
 * The board lives in a right-sidebar pane, so the main area keeps the real
 * conversation: assignee lines open that Session there while the board stays
 * on the right. Everything else is the user's own bookkeeping — create tasks
 * and nested subtasks, move them, set status, priority, due date and a progress
 * note, assign Sessions, and create a Session for a task.
 */

window.__ModuleLoader__.load({
  id: 'dsh-task-board',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState, useSyncExternalStore } = React

    const NS = 'task-board'
    /** Identity the pane body and chip title register under, and the tab type owns. */
    const TAB_ID = 'dsh-task-board/board'
    /** The right-sidebar page type this plugin owns. */
    const TAB_KIND = 'taskBoard'
    /** Route collection the Host half serves; each item is `/tasks/<id>`. */
    const ENDPOINT = '/plugin/task-board/tasks'
    /** Request header the Host half requires on every call. */
    const HEADERS = { 'x-task-board': '1', 'content-type': 'application/json' }
    /** Statuses in lifecycle order. */
    const STATUSES = ['todo', 'active', 'blocked', 'done']
    /** Priorities, highest first. */
    const PRIORITIES = ['high', 'medium', 'low']
    /** How long a loaded board counts as current when the pane remounts. */
    const STALE_MS = 10000
    /** Deepest visual indentation, so a deep subtree keeps a readable width. */
    const MAX_INDENT = 4
    /** Assignee lines a row may show before summarizing the rest. */
    const ASSIGNEE_LINES = 3
    /**
     * What an assignee's dot says about that Session: nothing running, running
     * now, finished since the user last opened it, or no longer listed.
     * @see sessionMode
     */
    const SESSION_MODE_LABEL = {
      idle: 'sessionIdle',
      running: 'sessionRunning',
      finished: 'sessionFinished',
      missing: 'sessionMissing',
    }
    /** Status lookup used when the shell publishes none. */
    const NO_SESSION_STATUS = new Map()
    /** localStorage key remembering the Workspace the last new Session used. */
    const LAST_WORKSPACE_KEY = 'task-board:new-session-workspace'
    /** localStorage key remembering whether the board opens with each Session. */
    const AUTO_OPEN_KEY = 'task-board:auto-open'
    /** Longest initial requirement the new-Session form accepts. */
    const PROMPT_LIMIT = 8000
    /** Id of the dialog title, so the surface can be named by it. */
    const DIALOG_TITLE_ID = 'task-board-dialog-title'
    /** Longest selected passage a subtask title keeps; the whole text becomes the note. */
    const SELECTION_TITLE = 80
    /**
     * Task rows the selection menu offers before it points at the board. A menu
     * is a short list, not a second board: it never scrolls.
     */
    const SELECTION_ROWS = 5
    /**
     * Elements that answer a right-click themselves — a link, an image preview, a
     * control — so the board must leave their menu alone.
     */
    const MENU_EXCLUDED = 'a, img, button, input, textarea, select, [contenteditable="true"], [data-context-menu]'
    /**
     * Build stamp the board prints in its footer. A browser keeps the bundle it
     * loaded, so after an update the footer is how either side can tell whether
     * the page is running the new half or a stale one.
     */
    const VERSION = '4.11.0'

    const DICT = {
      zh: {
        title: '任务面板',
        tab: '任务',
        subtitle: '你指派，你推进；会话只是负责执行',
        empty: '还没有任务',
        emptyHint: '在上面输入标题回车即可新建；点某条任务的 + 可以加子任务',
        loading: '正在读取任务…',
        error: '操作失败',
        retry: '重试',
        refresh: '刷新',
        autoOpen: '自动打开',
        autoOpenOffHint: '进入会话时自动打开任务面板',
        autoOpenOnHint: '已开启：进入会话时自动打开任务面板（点击关闭）',
        filterAll: '全部',
        filterOpen: '未完成',
        filterDone: '已完成',
        search: '搜索标题或备注',
        add: '添加',
        newTask: '新建任务，回车提交',
        subtaskPlaceholder: '子任务标题，回车提交',
        status: '状态',
        statusTodo: '待办',
        statusActive: '进行中',
        statusBlocked: '受阻',
        statusDone: '已完成',
        priority: '优先级',
        priorityHigh: '高',
        priorityMedium: '中',
        priorityLow: '低',
        due: '截止',
        note: '进展备注',
        notePlaceholder: '写进展、卡点、下一步',
        assignees: '负责会话',
        assigneesNone: '未指派',
        unassign: '移除',
        pickSessions: '选择会话',
        newSession: '新建会话',
        newSessionBusy: '创建中…',
        newSessionHint: '先选工作区、写清要求；点「发送并新建」才会创建会话、指派给这个任务并在主区打开',
        newSessionWorkspace: '工作区',
        newSessionNoWorkspace: '还没有工作区，请先在左侧栏新建',
        newSessionLoadingWorkspaces: '正在读取工作区…',
        newSessionWorkspaceUnavailable: '当前界面读不到工作区',
        newSessionPrompt: '要求',
        newSessionPromptPlaceholder: '告诉这个会话要做什么',
        newSessionSend: '发送并新建',
        newSessionRetry: '重试发送',
        newSessionRetryHint: '会话已创建；重试会接着完成指派和发送，不会重复建会话',
        newSessionWorkspaceRequired: '先选一个工作区',
        newSessionPromptRequired: '先写要求再发送',
        newSessionSendFailed: '消息发送失败',
        noSessionService: '当前界面不支持新建会话',
        noSessions: '没有可指派的会话',
        searchSessions: '搜索会话',
        save: '保存',
        cancel: '取消',
        delete: '删除',
        confirmDelete: '确认删除',
        expand: '展开子任务',
        collapse: '收起子任务',
        markDone: '标记完成',
        markTodo: '改回待办',
        edit: '编辑',
        linkCurrent: '关联',
        linkedCurrent: '已关联',
        linkCurrentHint: '把当前对话关联到这条任务',
        linkedCurrentHint: '当前对话已经关联到这条任务',
        linkCurrentUnavailable: '主区没有打开的对话，暂时不能关联',
        addSubtask: '加子任务',
        cancelSubtask: '取消新建子任务',
        openSession: '打开',
        overdue: '已逾期',
        dueToday: '今天到期',
        updated: '更新于',
        tasksCount: '个任务',
        openCount: '未完成',
        saving: '保存中…',
        justNow: '刚刚',
        minutesAgo: '分钟前',
        hoursAgo: '小时前',
        daysAgo: '天前',
        removeSubtree: '将同时删除其子任务',
        noMatch: '没有符合条件的任务',
        noChannel: '当前界面读不到任务数据',
        move: '移动',
        moveTo: '移动到…',
        moveTop: '顶层（无父任务）',
        moveSearch: '搜索目标任务',
        noMoveTarget: '没有可移动的目标',
        moveTitle: '移动任务',
        detailTitle: '任务详情',
        openDetail: '打开详情',
        close: '关闭',
        dialogHint: 'Esc 或点空白处关闭',
        more: '还有',
        assigneeMore: '还有',
        taskCountSuffix: '个会话',
        sessionIdle: '空闲',
        sessionRunning: '正在运行',
        sessionFinished: '已跑完，还没查看',
        sessionMissing: '会话已不在列表中',
        busy: '处理中…',
        cardTitle: '新建待办',
        cardHint: '确认后才会写入右侧任务面板',
        cardFieldTitle: '标题',
        cardTitlePlaceholder: '待办标题，必填',
        cardParent: '父任务',
        cardParentTop: '顶层（无父任务）',
        cardParentSearch: '搜索任务',
        cardParentNone: '没有可选的任务',
        cardSession: '负责会话',
        cardSessionCurrent: '当前对话',
        cardCreate: '创建',
        cardCreating: '创建中…',
        cardCreated: '已创建',
        cardCreatedHint: '完成状态可在任务面板勾选；助手要标完成时会递一张确认卡片，由你点确认',
        cardOpenBoard: '打开任务面板',
        cardCanceled: '已取消，没有创建任何待办。',
        cardTitleRequired: '先填标题再创建',
        cardOld: '原值：',
        editCardTitle: '确认修改这条待办？',
        editCardHint: '助手建议这样修改；你点「确认修改」后才会写入右侧任务面板',
        editCardReason: '修改原因',
        editCardEmpty: '（空）',
        editCardNone: '未设置',
        editCardUnchanged: '还没有需要保存的修改',
        editCardConfirm: '确认修改',
        editCardConfirming: '修改中…',
        editCardConfirmed: '已修改',
        editCardConfirmedHint: '修改已写入右侧任务面板。',
        editCardCanceled: '已取消修改',
        editCardCanceledHint: '任务没有变化。',
        editCardTitleRequired: '标题不能为空',
        editCardNoChanges: '这些字段已恢复为原值，没有需要保存的修改。',
        doneCardTitle: '确认完成这项待办？',
        doneCardHint: '助手建议把这条任务标为完成；你点「标为完成」后才会改状态',
        doneCardReason: '推荐理由',
        doneCardConfirm: '标为完成',
        doneCardConfirming: '标记中…',
        doneCardConfirmed: '已标为完成',
        doneCardConfirmedHint: '任务状态已改为已完成。',
        doneCardAlreadyDone: '任务已经完成',
        doneCardAlreadyDoneHint: '这条任务已经是已完成状态，不需要再确认。',
        doneCardCancel: '还没完成',
        doneCardCanceled: '先不完成',
        doneCardCanceledHint: '任务状态没有变化，仍是未完成。',
        linkedTasksPeekTitle: '本对话的任务',
        linkedTasksPrefix: '本对话 ',
        linkedTasksSuffix: ' 个任务',
        linkedTasksOpenPrefix: '未完成 ',
        linkedTasksOpenSuffix: '',
        linkedTasksHint: '点击查看，选中即在任务面板打开',
        linkedTasksEmpty: '这段对话还没有关联任务',
        linkedTasksEmptyHint: '在任务面板任意一行点「关联」，或打开任务详情选负责会话',
        currentBadge: '本对话',
        currentBadgeHint: '这条任务关联了主区正开着的对话',
        selectionMenuLabel: '选中文字的操作',
        selectionCopy: '复制选中文字',
        selectionCopied: '已复制',
        selectionCopyFailed: '复制失败，可以按 Ctrl+C',
        selectionAdd: '添加为子任务',
        selectionPick: '添加到哪条任务下',
        selectionAdded: '已添加为子任务',
        selectionBusy: '正在添加…',
        selectionReading: '正在读取任务板…',
        selectionMore: '在任务面板里看其余任务',
      },
      en: {
        title: 'Task board',
        tab: 'Tasks',
        subtitle: 'You assign and drive; a Session only executes',
        empty: 'No tasks yet',
        emptyHint: 'Type a title below and press Enter, or press + on a task to nest a subtask',
        loading: 'Reading tasks…',
        error: 'The change failed',
        retry: 'Retry',
        refresh: 'Refresh',
        autoOpen: 'Auto-open',
        autoOpenOffHint: 'Open the task board whenever a Session opens',
        autoOpenOnHint: 'On: the task board opens with every Session (click to turn off)',
        filterAll: 'All',
        filterOpen: 'Open',
        filterDone: 'Done',
        search: 'Search titles and notes',
        add: 'Add',
        newTask: 'New task, Enter to add',
        subtaskPlaceholder: 'Subtask title, Enter to add',
        status: 'Status',
        statusTodo: 'Todo',
        statusActive: 'In progress',
        statusBlocked: 'Blocked',
        statusDone: 'Done',
        priority: 'Priority',
        priorityHigh: 'High',
        priorityMedium: 'Medium',
        priorityLow: 'Low',
        due: 'Due',
        note: 'Progress note',
        notePlaceholder: 'Progress, blockers, next step',
        assignees: 'Sessions responsible',
        assigneesNone: 'Unassigned',
        unassign: 'Remove',
        pickSessions: 'Sessions',
        newSession: 'New Session',
        newSessionBusy: 'Creating…',
        newSessionHint: 'Pick a workspace and write the requirement; Send creates the Session, assigns it and opens it',
        newSessionWorkspace: 'Workspace',
        newSessionNoWorkspace: 'No workspace yet — add one in the left sidebar first',
        newSessionLoadingWorkspaces: 'Reading workspaces…',
        newSessionWorkspaceUnavailable: 'This window cannot read workspaces',
        newSessionPrompt: 'Requirement',
        newSessionPromptPlaceholder: 'Tell this Session what to do',
        newSessionSend: 'Send and create',
        newSessionRetry: 'Retry send',
        newSessionRetryHint: 'The Session was created; retrying continues assignment and sending without creating another',
        newSessionWorkspaceRequired: 'Pick a workspace first',
        newSessionPromptRequired: 'Write the requirement first',
        newSessionSendFailed: 'Sending the message failed',
        noSessionService: 'This window cannot create a Session',
        noSessions: 'No Session to assign',
        searchSessions: 'Search Sessions',
        save: 'Save',
        cancel: 'Cancel',
        delete: 'Delete',
        confirmDelete: 'Delete now',
        expand: 'Expand subtasks',
        collapse: 'Collapse subtasks',
        markDone: 'Mark done',
        markTodo: 'Back to todo',
        edit: 'Edit',
        linkCurrent: 'Link',
        linkedCurrent: 'Linked',
        linkCurrentHint: 'Link the open conversation to this task',
        linkedCurrentHint: 'The open conversation is already linked to this task',
        linkCurrentUnavailable: 'No conversation is open, so there is nothing to link',
        addSubtask: 'Add subtask',
        cancelSubtask: 'Cancel the new subtask',
        openSession: 'Open',
        overdue: 'Overdue',
        dueToday: 'Due today',
        updated: 'Updated',
        tasksCount: 'tasks',
        openCount: 'open',
        saving: 'Saving…',
        justNow: 'just now',
        minutesAgo: 'min ago',
        hoursAgo: 'h ago',
        daysAgo: 'd ago',
        removeSubtree: 'Its subtasks are removed too',
        noMatch: 'No task matches',
        noChannel: 'This window cannot read task data',
        move: 'Move',
        moveTo: 'Move under…',
        moveTop: 'Top level (no parent)',
        moveSearch: 'Search the target task',
        noMoveTarget: 'No other task to move under',
        moveTitle: 'Move task',
        detailTitle: 'Task detail',
        openDetail: 'Open details',
        close: 'Close',
        dialogHint: 'Esc or click outside to close',
        more: 'and',
        assigneeMore: 'and',
        taskCountSuffix: 'Sessions',
        sessionIdle: 'Idle',
        sessionRunning: 'Running',
        sessionFinished: 'Finished, not opened',
        sessionMissing: 'Session is not listed',
        busy: 'Working…',
        cardTitle: 'New task',
        cardHint: 'Nothing is written until you confirm',
        cardFieldTitle: 'Title',
        cardTitlePlaceholder: 'Task title, required',
        cardParent: 'Parent task',
        cardParentTop: 'Top level (no parent)',
        cardParentSearch: 'Search tasks',
        cardParentNone: 'No task to choose',
        cardSession: 'Session responsible',
        cardSessionCurrent: 'this conversation',
        cardCreate: 'Create',
        cardCreating: 'Creating…',
        cardCreated: 'Created',
        cardCreatedHint: 'Change its status in the board; the agent can only ask you to confirm a done card',
        cardOpenBoard: 'Open the board',
        cardCanceled: 'Canceled — nothing was created.',
        cardTitleRequired: 'Add a title first',
        cardOld: 'was: ',
        editCardTitle: 'Confirm these task changes?',
        editCardHint: 'The agent suggests these changes; nothing changes until you press “Confirm changes”.',
        editCardReason: 'Reason for change',
        editCardEmpty: '(empty)',
        editCardNone: 'Not set',
        editCardUnchanged: 'No changes left to save',
        editCardConfirm: 'Confirm changes',
        editCardConfirming: 'Saving…',
        editCardConfirmed: 'Changes saved',
        editCardConfirmedHint: 'The changes are now in the task board.',
        editCardCanceled: 'Changes canceled',
        editCardCanceledHint: 'The task is unchanged.',
        editCardTitleRequired: 'Add a title first',
        editCardNoChanges: 'Every field is back to its original value; nothing to save.',
        doneCardTitle: 'Mark this task as done?',
        doneCardHint: 'The agent suggests this is finished. Nothing changes until you press “Mark done”.',
        doneCardReason: 'Recommendation reason',
        doneCardConfirm: 'Mark done',
        doneCardConfirming: 'Marking…',
        doneCardConfirmed: 'Marked done',
        doneCardConfirmedHint: 'The task status is now Done.',
        doneCardAlreadyDone: 'Already done',
        doneCardAlreadyDoneHint: 'This task is already Done; no confirmation is needed.',
        doneCardCancel: 'Not yet',
        doneCardCanceled: 'Not marked done',
        doneCardCanceledHint: 'The task is unchanged and still open.',
        linkedTasksPeekTitle: 'Tasks in this conversation',
        linkedTasksPrefix: 'This conversation: ',
        linkedTasksSuffix: ' tasks',
        linkedTasksOpenPrefix: '',
        linkedTasksOpenSuffix: ' open',
        linkedTasksHint: 'Click to list them, then pick one to open it on the board',
        linkedTasksEmpty: 'No task holds this conversation yet',
        linkedTasksEmptyHint: 'Press Link on any board row, or assign Sessions in a task detail',
        currentBadge: 'This chat',
        currentBadgeHint: 'This task holds the conversation the main area shows',
        selectionMenuLabel: 'Selected text actions',
        selectionCopy: 'Copy selected text',
        selectionCopied: 'Copied',
        selectionCopyFailed: 'Copy failed — press Ctrl+C',
        selectionAdd: 'Add as subtask',
        selectionPick: 'Add under which task',
        selectionAdded: 'Added as a subtask',
        selectionBusy: 'Adding…',
        selectionReading: 'Reading the board…',
        selectionMore: 'See the rest on the board',
      },
    }

    /**
     * Create one snapshot source shared by the pane and its entry button.
     * @param initial - first state.
     * @returns a subscribe/getSnapshot pair plus a merge setter.
     */
    function createStore(initial) {
      let state = initial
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

    /**
     * Read one error's message.
     * @param error - caught value.
     * @returns readable text.
     */
    function messageOf(error) {
      if (error && typeof error.message === 'string') return error.message
      return String(error)
    }

    /**
     * Fold a selected passage into one addressable line. A task title is one
     * line in every list it appears in, so line breaks and runs of spaces
     * become single spaces; the untruncated passage is kept as the note.
     * @param text - raw selected text.
     * @param limit - longest line kept.
     * @returns the single-spaced line, with an ellipsis when it was cut.
     */
    function oneLineText(text, limit) {
      const flat = String(text).replace(/\s+/g, ' ').trim()
      if (flat.length <= limit) return flat
      return flat.slice(0, limit - 1) + '…'
    }

    /**
     * Element owning one selection endpoint.
     * @param node - node a Range starts or ends at.
     * @returns that element, or null.
     */
    function parentElementOf(node) {
      if (node === null || node === undefined) return null
      if (typeof node.closest === 'function') return node
      return node.parentElement ?? null
    }

    /**
     * The passage a right-click should act on: the live browser selection, when
     * it and the click sit in the same conversation column. The board reads the
     * selection itself rather than the conversation's text gesture, which only
     * fires for a point inside the highlight and only where a message declares
     * itself a text source.
     * @param target - element the right-click landed on.
     * @returns the selected text, or null to leave the right-click alone.
     */
    function selectedPassage(target) {
      try {
        const column = target.closest('[data-conversation-scroll]')
        if (column === null) return null
        const selection = window.getSelection()
        if (selection === null || selection === undefined || selection.rangeCount !== 1) return null
        const text = selection.toString()
        if (text.trim().length === 0) return null
        const range = selection.getRangeAt(0)
        const start = parentElementOf(range.startContainer)
        const end = parentElementOf(range.endContainer)
        if (start === null || end === null) return null
        // A selection left in the sidebar, the board or another pane must not
        // become a subtask of whichever conversation happens to be open.
        if (start.closest('[data-conversation-scroll]') !== column) return null
        if (end.closest('[data-conversation-scroll]') !== column) return null
        // The composer sits in the same column; a draft is not a passage.
        if (start.closest('[data-composer-seat]') !== null) return null
        if (end.closest('[data-composer-seat]') !== null) return null
        return text
      } catch {
        return null
      }
    }

    /**
     * Where the selection menu sits: at the pointer, kept inside the window.
     * @param point - captured viewport coordinates.
     * @returns absolute CSS offsets.
     */
    function menuPlace(point) {
      const width = typeof window === 'undefined' || !(window.innerWidth > 0) ? 0 : window.innerWidth
      const height = typeof window === 'undefined' || !(window.innerHeight > 0) ? 0 : window.innerHeight
      if (width === 0 || height === 0) return { left: point.x + 'px', top: point.y + 'px' }
      // The menu is at most 260px wide and never scrolls: its tallest shape is
      // the copy row plus a heading plus the offered task rows.
      const left = Math.max(8, Math.min(point.x, width - 268))
      const top = Math.max(8, Math.min(point.y, height - 300))
      return { left: left + 'px', top: top + 'px' }
    }

    /** localStorage prefix for the receipt one card writes after it created a task. */
    const CARD_RECEIPT_PREFIX = 'task-board:card:'

    /** Board snapshot a card falls back to when the shared store is unavailable. */
    const EMPTY_BOARD = { tasks: [], loadedAt: 0 }

    /** Subscription a card uses when the shared store is unavailable. */
    function noSubscribe() {
      return () => {}
    }

    /**
     * Read the receipt one card left after its task was created, so a remount
     * of the same tool call cannot offer to create it a second time.
     * @param key - storage key, or null when the call has no id.
     * @returns the created task identity, or null.
     */
    function readCardReceipt(key) {
      if (key === null) return null
      try {
        const raw = window.localStorage.getItem(key)
        if (raw === null) return null
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return null
        if (typeof parsed.id !== 'string' || typeof parsed.title !== 'string') return null
        return { id: parsed.id, title: parsed.title }
      } catch {
        // Storage can be unavailable or hold another format; the card just resets.
        return null
      }
    }

    /**
     * Remember that one card already created its task.
     * @param key - storage key, or null.
     * @param receipt - created task identity.
     */
    function writeCardReceipt(key, receipt) {
      if (key === null) return
      try {
        window.localStorage.setItem(key, JSON.stringify(receipt))
      } catch {
        // Without storage the card still disables its button after the click.
      }
    }

    /**
     * Read the prefill a propose tool call carries.
     * @param meta - persisted result metadata, when present.
     * @returns the editable draft.
     */
    function cardDraftOf(meta) {
      const source = meta !== null && typeof meta === 'object' ? meta : {}
      return {
        title: typeof source.title === 'string' ? source.title : '',
        priority: source.priority === 'high' || source.priority === 'low' ? source.priority : 'medium',
        due: typeof source.due === 'string' ? source.due : '',
        note: typeof source.note === 'string' ? source.note : '',
        parentId: typeof source.parentId === 'string' ? source.parentId : '',
        parentTitle: typeof source.parentTitle === 'string' ? source.parentTitle : '',
      }
    }

    /**
     * Read the before snapshot an edit proposal carries.
     * @param source - persisted base object.
     * @param fallback - top-level common values used when base is missing.
     * @returns normalized baseline fields.
     */
    function editBaseOf(source, fallback) {
      const base = source !== null && typeof source === 'object' ? source : {}
      const common = fallback !== null && typeof fallback === 'object' ? fallback : {}
      const priority = PRIORITIES.includes(base.priority)
        ? base.priority
        : (PRIORITIES.includes(common.priority) ? common.priority : 'medium')
      return {
        title: typeof base.title === 'string' ? base.title : (typeof common.title === 'string' ? common.title : ''),
        status: STATUSES.includes(base.status) ? base.status : 'todo',
        priority,
        due: typeof base.due === 'string' ? base.due : (typeof common.due === 'string' ? common.due : ''),
        note: typeof base.note === 'string' ? base.note : '',
        parentId: typeof base.parentId === 'string' ? base.parentId : '',
        parentTitle: typeof base.parentTitle === 'string' ? base.parentTitle : '',
      }
    }

    /**
     * Read the changed fields an edit proposal carries.
     * @param source - persisted changes object.
     * @returns only fields that are valid to change.
     */
    function editChangesOf(source) {
      const raw = source !== null && typeof source === 'object' ? source : {}
      const changes = {}
      if (typeof raw.title === 'string') changes.title = raw.title
      if (STATUSES.includes(raw.status)) changes.status = raw.status
      if (PRIORITIES.includes(raw.priority)) changes.priority = raw.priority
      if (typeof raw.due === 'string') changes.due = raw.due
      if (typeof raw.note === 'string') changes.note = raw.note
      if (typeof raw.parentId === 'string') {
        changes.parentId = raw.parentId
        changes.parentTitle = typeof raw.parentTitle === 'string' ? raw.parentTitle : ''
      }
      return changes
    }

    /**
     * Turn one edit proposal into the baseline and editable draft.
     * @param meta - persisted edit proposal metadata.
     * @returns base snapshot, changed field names and draft values.
     */
    function editDraftOf(meta) {
      const source = meta !== null && typeof meta === 'object' ? meta : {}
      const base = editBaseOf(source.base, source)
      const changes = editChangesOf(source.changes)
      return {
        base,
        changes,
        draft: {
          title: Object.hasOwn(changes, 'title') ? changes.title : base.title,
          status: Object.hasOwn(changes, 'status') ? changes.status : base.status,
          priority: Object.hasOwn(changes, 'priority') ? changes.priority : base.priority,
          due: Object.hasOwn(changes, 'due') ? changes.due : base.due,
          note: Object.hasOwn(changes, 'note') ? changes.note : base.note,
          parentId: Object.hasOwn(changes, 'parentId') ? changes.parentId : base.parentId,
          parentTitle: Object.hasOwn(changes, 'parentId') ? changes.parentTitle : base.parentTitle,
        },
      }
    }

    /**
     * Build the PATCH payload for the edited draft. Only fields the proposal
     * selected and the draft actually changed from its baseline are sent, so
     * confirming cannot overwrite unrelated fields changed in the panel.
     * @param base - baseline snapshot.
     * @param draft - current draft values.
     * @param changes - changed field names selected by the proposal.
     * @returns the PATCH fields.
     */
    function editPatchOf(base, draft, changes) {
      const patch = {}
      if (Object.hasOwn(changes, 'title')) {
        const title = draft.title.trim()
        if (title !== base.title) patch.title = title
      }
      if (Object.hasOwn(changes, 'status') && draft.status !== base.status) patch.status = draft.status
      if (Object.hasOwn(changes, 'priority') && draft.priority !== base.priority) patch.priority = draft.priority
      if (Object.hasOwn(changes, 'due')) {
        const due = draft.due.trim()
        if (due !== base.due) patch.due = due === '' ? null : due
      }
      if (Object.hasOwn(changes, 'note') && draft.note !== base.note) patch.note = draft.note
      if (Object.hasOwn(changes, 'parentId')) {
        const next = draft.parentId.length > 0 ? draft.parentId : null
        const before = base.parentId.length > 0 ? base.parentId : null
        if (next !== before) patch.parentId = next
      }
      return patch
    }

    /**
     * Label one field on an edit confirmation card.
     * @param t - dictionary lookup.
     * @param field - task field name.
     * @returns the localized label.
     */
    function editFieldLabel(t, field) {
      if (field === 'title') return t('cardFieldTitle')
      if (field === 'parentId') return t('cardParent')
      return t(field)
    }

    /**
     * Show the baseline value of one field beside its proposed replacement.
     * @param t - dictionary lookup.
     * @param field - task field name.
     * @param base - baseline snapshot.
     * @returns human-readable original value.
     */
    function editOldText(t, field, base) {
      if (field === 'status') return t('status' + base.status.charAt(0).toUpperCase() + base.status.slice(1))
      if (field === 'priority') return t('priority' + base.priority.charAt(0).toUpperCase() + base.priority.slice(1))
      if (field === 'due') return base.due === '' ? t('editCardNone') : base.due
      if (field === 'note') return base.note === '' ? t('editCardEmpty') : base.note
      if (field === 'parentId') return parentValueLabel(base.parentId, base.parentTitle, [], t)
      return base.title
    }

    /**
     * Resolve the title of the Session a card belongs to.
     * @param readSessions - Session reader from the injected face.
     * @param sessionId - Session the card was offered from.
     * @returns the title, or an empty string when it cannot be resolved.
     */
    function sessionTitleOf(readSessions, sessionId) {
      if (typeof readSessions !== 'function' || sessionId.length === 0) return ''
      try {
        const row = readSessions().find(candidate => candidate.id === sessionId)
        return row === undefined ? '' : row.title
      } catch {
        return ''
      }
    }

    /**
     * Label a parent id, preferring a known title when there is one.
     * @param parentId - parent task id, or an empty string for the top level.
     * @param parentTitle - parent title captured with the proposal.
     * @param parents - picker rows.
     * @param t - translator.
     * @returns the visible label.
     */
    function parentValueLabel(parentId, parentTitle, parents, t) {
      if (parentId.length === 0) return t('cardParentTop')
      if (parentTitle.length > 0) return parentTitle
      const row = parents.find(candidate => candidate.id === parentId)
      return row === undefined ? parentId : row.title
    }

    /** Wire name of the Host tool that offers a new-task card. */
    const PROPOSE_TOOL = 'task_board_propose'
    /** Wire name of the Host tool that offers an edit-confirmation card. */
    const PROPOSE_EDIT_TOOL = 'task_board_propose_edit'
    /** Wire name of the Host tool that offers a completion-confirmation card. */
    const PROPOSE_DONE_TOOL = 'task_board_propose_done'
    /** Turn-data key this plugin publishes for the end-of-turn card. */
    const PROPOSAL_KEY = 'taskBoard'

    /**
     * Fold this session's task-card proposals per Turn. The engine publishes the
     * value under `turn.data`, so the tail card survives reloads and replays and
     * appears after the assistant's closing message rather than at the tool call.
     */
    const proposalDefinition = {
      kind: PROPOSAL_KEY,
      match(event) {
        if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
        if (event.type === 'tool/call'
          && (event.data.name === PROPOSE_TOOL || event.data.name === PROPOSE_EDIT_TOOL
            || event.data.name === PROPOSE_DONE_TOOL)) {
          return { id: String(event.data.turn), role: 'update' }
        }
        if (event.type === 'tool/result') return { id: String(event.data.turn), role: 'update' }
        return null
      },
      start(_context, match) {
        return { turn: match.event.data.turn, calls: new Set(), proposals: [] }
      },
      update(context, match) {
        const state = context.state
        if (match.event.type === 'tool/call') {
          const calls = new Set(state.calls)
          calls.add(String(match.event.data.callId))
          return Object.assign({}, state, { calls })
        }
        if (match.event.type !== 'tool/result') return state
        const message = match.event.data.message
        if (message === undefined || message === null || message.isError === true) return state
        const callId = message.source === undefined ? '' : String(message.source.callId)
        if (!state.calls.has(callId)) return state
        const meta = match.event.data.meta
        if (meta === null || typeof meta !== 'object') return state
        const common = {
          callId,
          title: typeof meta.title === 'string' ? meta.title : '',
          priority: typeof meta.priority === 'string' ? meta.priority : 'medium',
          due: typeof meta.due === 'string' ? meta.due : '',
        }
        const proposal = meta.kind === 'complete'
          ? Object.assign(common, {
              kind: 'complete',
              taskId: typeof meta.taskId === 'string' ? meta.taskId : '',
              status: typeof meta.status === 'string' ? meta.status : 'todo',
              reason: typeof meta.reason === 'string' ? meta.reason : '',
            })
          : meta.kind === 'edit'
            ? Object.assign(common, {
                kind: 'edit',
                taskId: typeof meta.taskId === 'string' ? meta.taskId : '',
                base: editBaseOf(meta.base, common),
                changes: editChangesOf(meta.changes),
                reason: typeof meta.reason === 'string' ? meta.reason : '',
              })
            : Object.assign(common, {
                kind: 'create',
                note: typeof meta.note === 'string' ? meta.note : '',
                parentId: typeof meta.parentId === 'string' ? meta.parentId : '',
                parentTitle: typeof meta.parentTitle === 'string' ? meta.parentTitle : '',
              })
        const known = state.proposals.findIndex(item => item.callId === callId)
        const proposals = state.proposals.slice()
        if (known >= 0) proposals[known] = proposal
        else proposals.push(proposal)
        return Object.assign({}, state, { proposals })
      },
      buildLocationData(context, scope, previous) {
        if (scope !== 'turn' || context.state === undefined) return null
        const state = context.state
        if (previous !== null && previous.kind === 'turn' && previous.turn === state.turn
          && previous.key === PROPOSAL_KEY && previous.value.proposals === state.proposals) {
          return previous
        }
        return { kind: 'turn', turn: state.turn, key: PROPOSAL_KEY, value: { proposals: state.proposals } }
      },
    }

    /**
     * Read today's local date as `YYYY-MM-DD`.
     * @returns the date key.
     */
    function todayKey() {
      const date = new Date()
      const pad = value => String(value).padStart(2, '0')
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    }

    /** Glyphs drawn inline; the host's icon package is not importable here. */
    function BoardGlyph({ size }) {
      const edge = size || 15
      return h('svg', {
        width: edge, height: edge, viewBox: '0 0 16 16', fill: 'none',
        'aria-hidden': true, focusable: 'false', style: { display: 'block' },
      }, [
        h('rect', { key: 'a', x: 2, y: 2.6, width: 12, height: 2, rx: 1, fill: 'currentColor', opacity: 0.45 }),
        h('rect', { key: 'b', x: 2, y: 7, width: 8.4, height: 2, rx: 1, fill: 'currentColor' }),
        h('rect', { key: 'c', x: 2, y: 11.4, width: 10.4, height: 2, rx: 1, fill: 'currentColor', opacity: 0.45 }),
      ])
    }

    function ChevronGlyph({ open }) {
      return h('svg', {
        width: 10, height: 10, viewBox: '0 0 10 10', fill: 'none', 'aria-hidden': true,
        style: { display: 'block', transform: open ? 'rotate(90deg)' : 'none', transition: 'transform 120ms ease' },
      }, h('path', { d: 'M3.4 1.8L6.6 5l-3.2 3.2', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function CheckGlyph() {
      return h('svg', {
        width: 10, height: 10, viewBox: '0 0 10 10', fill: 'none',
        'aria-hidden': true, style: { display: 'block' },
      }, h('path', { d: 'M1.8 5.2l2.1 2.1L8.2 3', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function PlusGlyph() {
      return h('svg', {
        width: 11, height: 11, viewBox: '0 0 12 12', fill: 'none',
        'aria-hidden': true, style: { display: 'block' },
      }, h('path', { d: 'M6 1.6v8.8M1.6 6h8.8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }))
    }

    function RefreshGlyph() {
      return h('svg', {
        width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
        'aria-hidden': true, focusable: 'false', style: { display: 'block' },
      }, h('path', {
        d: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.4V5.2h-2.8',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
      }))
    }

    function PinGlyph() {
      return h('svg', {
        width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
        'aria-hidden': true, focusable: 'false', style: { display: 'block' },
      }, [
        h('path', {
          key: 'head',
          d: 'M5.4 2.6h5.2l-.9 4 1.9 1.7H4.4l1.9-1.7-.9-4z',
          stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round',
        }),
        h('path', {
          key: 'stem',
          d: 'M8 8.3v4.1',
          stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round',
        }),
      ])
    }

    function CloseGlyph() {
      return h('svg', {
        width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
        'aria-hidden': true, focusable: 'false', style: { display: 'block' },
      }, h('path', {
        d: 'M4 4l8 8M12 4l-8 8',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
      }))
    }

    /** Theme-token styles; every color comes from the host palette. */
    const CSS = [
      // The pane is three regions stacked in one full-height column: a fixed
      // top (title, quick add, filters), the task list as the only scroll area,
      // and a fixed footer. The pane itself never scrolls, so the header and
      // footer stay put while the rows move under them.
      // The right sidebar mounts this into a scroll container of its own and
      // gives the tab body exactly that height, so the pane has to be exactly
      // its box: `height:100%` plus padding under the default content-box
      // sizing would be 32px taller than the slot and show up as a second
      // scrollbar in the host's tab body.
      // The list scrolls one way only: sideways there is nothing to reach, so a
      // row that cannot fit is clipped by its own rules below instead of
      // turning the board into a horizontal scrollbar.
      // `position: relative` makes the pane the containing block of every
      // absolutely positioned descendant it draws (the screen-reader-only
      // `.tsk-sr` markers are 1px boxes). Unpositioned, their containing block
      // was the host's tab body, outside the pane: they escaped its clipping
      // and pushed that outer body into a scrollbar of its own, right beside
      // ours — the second bar.
      '.tsk-pane{position:relative;box-sizing:border-box;height:100%;max-height:100%;min-height:0;overflow:hidden;display:flex;flex-direction:column;gap:6px;padding:10px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:13px;}',
      // Every element this plugin draws sizes itself border-box, so a `width:100%`
      // field with padding can never overhang its row either.
      '.tsk-pane *,.tsk-sel *,.tsk-dialog *{box-sizing:border-box;}',
      '.tsk-head{flex:none;display:flex;align-items:center;gap:6px;}',
      '.tsk-head-main{display:flex;flex-direction:column;gap:1px;flex:1;min-width:0;}',
      '.tsk-title{font-size:14px;line-height:20px;font-weight:600;margin:0;}',
      '.tsk-sub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;}',
      '.tsk-icon-btn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}',
      '.tsk-icon-btn[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);}',
      '.tsk-icon-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}',
      '.tsk-quick{flex:none;display:flex;align-items:center;gap:6px;}',
      '.tsk-quick .tsk-input{flex:1 1 auto;min-width:0;}',
      '.tsk-quick[data-tsk-draft]{margin:1px 0 3px;}',
      '.tsk-input{width:100%;height:26px;padding:0 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;}',
      '.tsk-input:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}',
      '.tsk-btn{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;}',
      '.tsk-btn:hover{background:var(--dsw-alias-bg-layer-2);}',
      '.tsk-btn.is-primary{border-color:transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-overlay);font-weight:600;}',
      '.tsk-btn.is-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);}',
      '.tsk-btn:disabled{opacity:.55;cursor:default;}',
      '.tsk-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}',
      '.tsk-toolbar{flex:none;display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
      '.tsk-seg{display:inline-flex;padding:2px;border-radius:7px;background:var(--dsw-alias-bg-layer-2);}',
      '.tsk-seg button{padding:2px 8px;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;cursor:pointer;}',
      '.tsk-seg button[aria-pressed="true"]{background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-weight:600;}',
      '.tsk-search{flex:1;min-width:70px;height:24px;padding:0 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;}',
      '.tsk-search:focus{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}',
      // The middle region takes whatever height is left after the fixed header
      // and footer, and is the pane's only vertical scroll container. `min-height:0`
      // is what lets a flex child shrink below its content and scroll instead of
      // pushing the footer out of the pane.
      '.tsk-body{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;display:flex;flex-direction:column;gap:1px;min-width:0;}',
      // Rows keep their natural height in the scrolling column, so a long list
      // overflows into the list's scrollbar instead of squeezing the rows.
      '.tsk-node{flex:none;display:block;min-width:0;}',
      '.tsk-row{position:relative;display:flex;align-items:center;gap:5px;min-height:28px;padding:2px 4px;border-radius:6px;min-width:0;}',
      '.tsk-row:hover{background:var(--dsw-alias-bg-layer-2);}',
      // The row's controls appear on hover, so the row takes the same background
      // whenever they are on screen: that lets them cover the row's right end
      // (see `.tsk-actions`) without a seam where they sit.
      '.tsk-row:focus-within{background:var(--dsw-alias-bg-layer-2);}',
      '.tsk-row.is-editing{background:var(--dsw-alias-bg-layer-2);}',
      '.tsk-twist{flex:none;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;}',
      '.tsk-twist.is-empty{cursor:default;}',
      '.tsk-check{flex:none;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;padding:0;border:1.5px solid var(--dsw-alias-border-l2);border-radius:50%;background:transparent;color:var(--dsw-alias-bg-overlay);cursor:pointer;}',
      '.tsk-check.is-done{border-color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-primary);}',
      '.tsk-check:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}',
      '.tsk-label{flex:1;min-width:0;border:0;padding:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;}',
      '.tsk-row.is-done .tsk-label{color:var(--dsw-alias-label-secondary);text-decoration:line-through;}',
      '.tsk-chip{flex:none;padding:0 4px;border-radius:4px;font-size:10px;line-height:15px;white-space:nowrap;color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1);}',
      '.tsk-chip.is-active{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary);}',
      '.tsk-chip.is-blocked{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);}',
      '.tsk-chip.is-high{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);}',
      '.tsk-chip.is-low{opacity:.7;}',
      '.tsk-chip.is-overdue{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);}',
      '.tsk-chip.is-soon{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary);}',
      '.tsk-progress{flex:none;font-size:10px;color:var(--dsw-alias-label-secondary);}',
      // Row controls ride on top of the row instead of holding a slice of it:
      // held in flow, the five buttons are ~140px the row can never give back,
      // and a narrow side bar then scrolls sideways by the few pixels they
      // overhang. On top they cost no width, the title keeps the whole row, and
      // the row's own background makes them readable over the chips they cover.
      '.tsk-actions{position:absolute;right:2px;top:50%;transform:translateY(-50%);display:flex;gap:1px;padding:1px 3px 1px 12px;border-radius:6px;background:var(--dsw-alias-bg-layer-2);visibility:hidden;}',
      '.tsk-row:hover .tsk-actions,.tsk-row:focus-within .tsk-actions{visibility:visible;}',
      '.tsk-action{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 4px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:10.5px;cursor:pointer;}',
      '.tsk-action:hover{background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);}',
      '.tsk-action:disabled{opacity:.5;cursor:default;}',
      '.tsk-action:disabled:hover{background:transparent;color:var(--dsw-alias-label-secondary);}',
      '.tsk-action.is-linked{cursor:default;color:var(--dsw-alias-state-success-primary);}',
      '.tsk-action.is-linked:hover{background:transparent;color:var(--dsw-alias-state-success-primary);}',
      '.tsk-action.is-danger{color:var(--dsw-alias-state-error-primary);}',
      '.tsk-assignee-lines{display:flex;flex-direction:column;gap:0;margin:0 0 3px;}',
      '.tsk-assignee-line{display:flex;align-items:center;gap:5px;width:100%;padding:1px 6px;border:0;border-radius:5px;background:transparent;font:inherit;font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);text-align:left;cursor:pointer;}',
      '.tsk-assignee-line:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}',
      '.tsk-assignee-line:disabled{cursor:default;opacity:.65;}',
      '.tsk-assignee-dot{flex:none;box-sizing:border-box;width:6px;height:6px;border:1.5px solid var(--dsw-alias-label-secondary);border-radius:50%;background:transparent;}',
      '.tsk-assignee-dot.is-running{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);animation:tsk-dot-pulse 1.1s ease-in-out infinite;}',
      '.tsk-assignee-dot.is-finished{border-color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-primary);}',
      '.tsk-assignee-dot.is-missing{border-color:var(--dsw-alias-state-idle-primary);background:var(--dsw-alias-state-idle-primary);}',
      '@keyframes tsk-dot-pulse{0%,100%{opacity:1;}50%{opacity:.2;}}',
      '@media (prefers-reduced-motion: reduce){.tsk-assignee-dot.is-running{animation:none;}}',
      '.tsk-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;white-space:nowrap;clip:rect(0 0 0 0);}',
      '.tsk-assignee-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.tsk-assignee-more{padding:0 6px 1px;font-size:10px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-dialog-layer{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;}',
      '.tsk-dialog-mask{position:absolute;inset:var(--dsh-frame-chrome-top,0px) 0 0;pointer-events:none;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur);}',
      '.tsk-dialog{position:relative;z-index:1;display:flex;flex-direction:column;width:min(560px,100%);max-height:min(720px,calc(100vh - 48px));border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font-size:13px;overflow:hidden;}',
      '.tsk-dialog.is-narrow{width:min(440px,100%);}',
      '.tsk-dialog-head{display:flex;align-items:flex-start;gap:10px;padding:18px 20px 10px;}',
      '.tsk-dialog-head-main{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0;}',
      '.tsk-dialog-title{margin:0;font-size:16px;line-height:24px;font-weight:500;}',
      '.tsk-dialog-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-dialog-body{display:flex;flex-direction:column;gap:9px;min-height:0;padding:2px 20px 4px;overflow-y:auto;overscroll-behavior:contain;}',
      '.tsk-dialog-foot{display:flex;align-items:center;gap:8px;padding:12px 20px 16px;}',
      '.tsk-dialog-foot .tsk-btn{height:30px;padding:0 14px;font-size:12.5px;}',
      '.tsk-dialog .tsk-icon-btn{width:28px;height:28px;}',
      '.tsk-dialog-meta{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-form{display:flex;flex-direction:column;gap:9px;}',
      '.tsk-form-grid{display:flex;gap:8px;flex-wrap:wrap;}',
      '.tsk-field{display:flex;flex-direction:column;gap:2px;min-width:82px;}',
      '.tsk-field-label{font-size:10px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-select,.tsk-date{height:24px;padding:0 5px;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;}',
      '.tsk-textarea{width:100%;min-height:46px;padding:5px 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;resize:vertical;}',
      '.tsk-dialog .tsk-textarea{min-height:72px;font-size:12px;}',
      '.tsk-dialog .tsk-input{height:32px;font-size:13px;}',
      '.tsk-dialog .tsk-select,.tsk-dialog .tsk-date{height:30px;font-size:12px;}',
      '.tsk-dialog .tsk-field-label{font-size:11px;}',
      '.tsk-assignees{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
      '.tsk-assignee-rows{display:flex;flex-direction:column;gap:3px;}',
      '.tsk-assignee-row{display:flex;align-items:center;gap:6px;width:100%;padding:3px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:5px;background:var(--dsw-alias-bg-overlay);font-size:11.5px;}',
      '.tsk-assignee-empty{font-size:11px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-picker{margin-top:3px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-overlay);max-height:220px;overflow-y:auto;padding:6px;}',
      '.tsk-move-list{display:flex;flex-direction:column;gap:1px;}',
      '.tsk-picker-head{font-size:10px;color:var(--dsw-alias-label-secondary);padding:0 2px 5px;}',
      '.tsk-newsession{margin-top:4px;padding:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-overlay);display:flex;flex-direction:column;gap:7px;}',
      '.tsk-newsession .tsk-select{width:100%;}',
      '.tsk-newsession .tsk-textarea{min-height:64px;}',
      '.tsk-workspace-path{font-size:10px;line-height:14px;color:var(--dsw-alias-label-secondary);word-break:break-all;}',
      '.tsk-newsession-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px;}',
      '.tsk-picker-row{display:flex;align-items:center;gap:5px;width:100%;padding:3px 5px;border:0;border-radius:5px;background:transparent;text-align:left;font:inherit;font-size:11.5px;color:var(--dsw-alias-label-primary);cursor:pointer;}',
      '.tsk-picker-row:hover{background:var(--dsw-alias-bg-layer-2);}',
      '.tsk-picker-row span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.tsk-state{padding:16px 10px;text-align:center;font-size:11.5px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-state-title{font-size:12.5px;color:var(--dsw-alias-label-primary);margin-bottom:3px;}',
      '.tsk-state.is-error .tsk-state-title{color:var(--dsw-alias-state-error-primary);}',
      '.tsk-error{margin:0 0 4px;padding:5px 7px;border-radius:6px;font-size:11px;color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);}',
      '.tsk-pane>.tsk-error{flex:none;}',
      '.tsk-foot{flex:none;display:flex;align-items:center;justify-content:space-between;gap:6px;padding-top:2px;font-size:10.5px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-link{padding:1px 3px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11px;cursor:pointer;}',
      '.tsk-link:hover{background:var(--dsw-alias-bg-layer-2);}',
      '.tsk-link:disabled{opacity:.55;cursor:default;}',
      '.tsk-footer{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer;}',
      '.tsk-footer:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}',
      '.tsk-footer:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}',
      '.tsk-footer-icon{position:relative;display:inline-flex;align-items:center;}',
      '.tsk-count-badge{position:absolute;top:-3px;right:-5px;min-width:14px;padding:0 3px;border-radius:7px;font-size:10px;font-weight:600;line-height:14px;text-align:center;color:var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-overlay);}',
      '.tsk-tail{display:flex;flex-direction:column;gap:8px;padding:4px 0;}',
      '.tsk-card{margin:4px 0;padding:11px 12px;max-width:560px;display:flex;flex-direction:column;gap:9px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12.5px;}',
      '.tsk-card-head{display:flex;flex-direction:column;gap:2px;}',
      '.tsk-card-title{font-size:13px;font-weight:600;line-height:18px;}',
      '.tsk-card-hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-card-fields{display:flex;flex-direction:column;gap:7px;}',
      '.tsk-card-row{display:flex;gap:8px;flex-wrap:wrap;}',
      '.tsk-card-field{display:flex;flex-direction:column;gap:3px;flex:1;min-width:120px;}',
      '.tsk-card-label{font-size:10.5px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-card-old{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word;max-height:64px;overflow:auto;}',
      '.tsk-card-input,.tsk-card-select,.tsk-card-date{height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;}',
      '.tsk-card-textarea{min-height:52px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;resize:vertical;}',
      '.tsk-card-input:focus-visible,.tsk-card-select:focus-visible,.tsk-card-date:focus-visible,.tsk-card-textarea:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}',
      '.tsk-card-parent{font-size:11px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-card-parent-trigger{display:flex;align-items:center;justify-content:flex-start;text-align:left;cursor:pointer;}',
      '.tsk-card-task{display:flex;flex-direction:column;gap:5px;padding:8px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-overlay);}',
      '.tsk-card-task-row{display:flex;align-items:center;flex-wrap:wrap;gap:5px;min-width:0;}',
      '.tsk-card-task-title{font-size:12.5px;font-weight:600;line-height:18px;word-break:break-word;}',
      '.tsk-card-reason{font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word;}',
      '.tsk-picker-row.is-selected{color:var(--dsw-alias-brand-primary);font-weight:600;}',
      '.tsk-card-actions{display:flex;align-items:center;justify-content:flex-end;gap:7px;}',
      '.tsk-card-actions .tsk-btn{height:28px;padding:0 12px;}',
      '.tsk-card-state{display:flex;flex-direction:column;gap:3px;}',
      '.tsk-card-state-title{font-size:12.5px;font-weight:600;}',
      '.tsk-card-state-title.is-created{color:var(--dsw-alias-state-success-primary);}',
      '.tsk-card-detail{font-size:11.5px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word;}',
      '.tsk-head-chip{display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 7px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;line-height:1;cursor:pointer;}',
      '.tsk-head-chip:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}',
      '.tsk-head-chip[aria-expanded="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2);}',
      '.tsk-head-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}',
      '.tsk-head-chip-icon{display:inline-flex;align-items:center;}',
      '.tsk-head-chip-count{font-variant-numeric:tabular-nums;font-weight:600;}',
      '.tsk-peek-layer{position:fixed;inset:0;z-index:900;}',
      '.tsk-peek{position:absolute;display:flex;flex-direction:column;width:min(320px,calc(100vw - 24px));max-height:min(360px,calc(100vh - 24px));border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);overflow:hidden;color:var(--dsw-alias-label-primary);font-size:12.5px;}',
      '.tsk-peek-head{display:flex;align-items:center;gap:6px;padding:9px 8px 7px 10px;}',
      '.tsk-peek-title{flex:1;min-width:0;margin:0;font-size:12px;font-weight:600;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.tsk-peek-count{flex:none;font-size:10.5px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-peek-list{display:flex;flex-direction:column;gap:1px;padding:0 6px 6px;overflow-y:auto;overscroll-behavior:contain;}',
      '.tsk-peek-row{display:flex;align-items:center;gap:6px;width:100%;padding:5px 6px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;}',
      '.tsk-peek-row:hover{background:var(--dsw-alias-bg-base);}',
      '.tsk-peek-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}',
      '.tsk-peek-dot{flex:none;box-sizing:border-box;width:7px;height:7px;border:1.5px solid var(--dsw-alias-border-l2);border-radius:50%;}',
      '.tsk-peek-dot.is-active{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);}',
      '.tsk-peek-dot.is-blocked{border-color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-primary);}',
      '.tsk-peek-dot.is-done{border-color:var(--dsw-alias-state-success-primary);background:var(--dsw-alias-state-success-primary);}',
      '.tsk-peek-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;}',
      '.tsk-peek-row.is-done .tsk-peek-name{color:var(--dsw-alias-label-secondary);text-decoration:line-through;}',
      '.tsk-peek-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:6px 10px 9px;border-top:1px solid var(--dsw-alias-border-l1);}',
      '.tsk-peek-empty{padding:8px 10px 12px;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-chip.is-here{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);}',
      '.tsk-sel{position:fixed;z-index:905;display:flex;flex-direction:column;gap:1px;min-width:184px;max-width:100%;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-primary);font-size:12px;}',
      '.tsk-sel-row{display:flex;align-items:center;gap:6px;width:100%;padding:5px 7px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer;}',
      '.tsk-sel-row:hover:not(:disabled){background:var(--dsw-alias-bg-base);}',
      '.tsk-sel-row:disabled{opacity:.6;cursor:default;}',
      '.tsk-sel-row:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px;}',
      '.tsk-sel-row.is-stacked{flex-direction:column;align-items:flex-start;gap:1px;}',
      '.tsk-sel-name{display:block;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.tsk-sel-sub{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-sel-row.is-done .tsk-sel-name{color:var(--dsw-alias-label-secondary);text-decoration:line-through;}',
      '.tsk-sel-note{padding:3px 7px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);}',
      '.tsk-sel-sep{height:1px;margin:3px 2px;background:var(--dsw-alias-border-l1);}',
      '.tsk-sel-list{display:flex;flex-direction:column;gap:1px;}',
      '.tsk-sel-reply{padding:5px 7px;border-radius:6px;font-size:11.5px;line-height:16px;color:var(--dsw-alias-state-success-primary);word-break:break-word;}',
      '.tsk-sel-reply.is-failure{color:var(--dsw-alias-state-error-primary);}',
      '.tsk-sel-reply-detail{display:block;color:var(--dsw-alias-label-secondary);}',
    ].join('')

    return {
      inject: ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'sidebarRightTabs', 'sidebarRight', 'layout', 'uiConversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT), 'task-board: dictionaries')
        ctx.effect(() => {
          if (typeof document === 'undefined' || document.head === null) return () => {}
          const element = document.createElement('style')
          element.setAttribute('data-dsh-plugin', 'task-board')
          element.textContent = CSS
          document.head.appendChild(element)
          return () => { element.remove() }
        }, 'task-board: styles')

        const translate = ctx.locale.bind(NS)
        const t = (key) => {
          try {
            const value = translate(key)
            if (typeof value === 'string' && value.length > 0) return value
          } catch {
            // A missing namespace still falls back to the built-in copy.
          }
          return DICT.en[key] !== undefined ? DICT.en[key] : key
        }

        const store = createStore({
          status: 'idle',
          error: null,
          tasks: [],
          loadedAt: 0,
          autoOpen: readAutoOpen(),
          filter: 'open',
          query: '',
          collapsed: [],
          editingId: null,
          editing: null,
          pickerId: null,
          pickerQuery: '',
          moveId: null,
          moveQuery: '',
          confirmId: null,
          newTitle: '',
          draftParentId: null,
          draftTitle: '',
          busy: false,
          creating: false,
          newSessionFor: null,
          newSessionWorkspace: '',
          newSessionPrompt: '',
          newSessionCreated: null,
          newSessionError: null,
          /** The conversation-header popover: `{ sessionId, top, right }` while open. */
          peek: null,
          /** The selection menu: `{ at, text, sessionId, x, y }` while open. */
          selection: null,
        })

        /** The Session list the assignee picker offers. */
        const sessionsSource = ctx.sessions && ctx.sessions.list ? ctx.sessions.list : undefined
        /** The Workspace list the new-Session form offers. */
        const workspacesSource = ctx.workspaces && ctx.workspaces.list ? ctx.workspaces.list : undefined

        /** The one board read in flight, shared by every caller that overlaps it. */
        let loadInFlight = null

        /**
         * Where the board's task list is scrolled to. The right column mounts
         * its tab body per Session, so switching conversations replaces the DOM
         * and its scroll offset with it; the offset therefore lives outside the
         * component and a freshly mounted list returns to it.
         */
        let listScrollTop = 0

        /**
         * Take over one scroll container: put it back where the last one stood,
         * then keep the offset current so the next mount can do the same.
         * @param node - the task list's scroll container, or null when there is none.
         * @returns cleanup that stops listening.
         */
        function bindPaneScroll(node) {
          if (node === null || node === undefined) return () => {}
          if (listScrollTop > 0 && typeof node.scrollTop === 'number') node.scrollTop = listScrollTop
          const remember = () => {
            if (typeof node.scrollTop !== 'number') return
            // Short content clamps the offset to zero on its own; that is not
            // the user scrolling, so it must not erase where they were.
            if (typeof node.scrollHeight === 'number'
              && typeof node.clientHeight === 'number'
              && node.scrollHeight <= node.clientHeight) return
            listScrollTop = node.scrollTop
          }
          if (typeof node.addEventListener !== 'function') return remember
          node.addEventListener('scroll', remember, { passive: true })
          return () => {
            remember()
            if (typeof node.removeEventListener === 'function') node.removeEventListener('scroll', remember)
          }
        }

        /**
         * Name one Session the way the board shows it: the durable title, then
         * the raw id.
         * @param row - Session list row.
         * @param id - that row's Session id, used when no title is published.
         * @returns the display title.
         */
        function sessionRowTitle(row, id) {
          if (typeof row.displayTitle === 'string' && row.displayTitle.length > 0) return row.displayTitle
          if (typeof row.title === 'string' && row.title.length > 0) return row.title
          return id
        }

        /**
         * Whether one list row is a conversation a task may hold: listed, not a
         * subagent of another conversation, and no longer a blank draft.
         * @param row - Session list row.
         * @returns true when that row can be an assignee.
         */
        function linkableSession(row) {
          return row !== null && row !== undefined && row.origin !== 'subagent' && row.blank !== true
        }

        /**
         * Read every Session a task may hold: listed, not a subagent of another
         * conversation, and no longer a blank draft. The full list matters even
         * when it is long — an assignee is stored by id, and looking it up in a
         * "recent 80" slice would make older linked Sessions read as missing,
         * leaving their rows disabled and their titles replaced by raw ids.
         * @returns newest first, without subagent or blank rows.
         */
        function readSessions() {
          try {
            const snapshot = sessionsSource === undefined ? undefined : sessionsSource.getSnapshot()
            if (snapshot === undefined || snapshot === null) return []
            const rows = []
            for (const id of Object.keys(snapshot.byId || {})) {
              const row = snapshot.byId[id]
              if (!linkableSession(row)) continue
              rows.push({
                id,
                title: sessionRowTitle(row, id),
                cwd: typeof row.cwd === 'string' && row.cwd.length > 0 ? row.cwd : undefined,
                updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : 0,
              })
            }
            rows.sort((left, right) => right.updatedAt - left.updatedAt)
            return rows
          } catch {
            return []
          }
        }

        /**
         * The conversation the main area is showing right now. The shell keeps
         * the displayed Session retained, so exactly one listed row carries
         * `retainedBy.mainView`; the board reads that counter rather than
         * keeping a second copy of the user's navigation state.
         * @returns that Session's id and title, or null when nothing linkable is open.
         */
        function readCurrentSession() {
          try {
            const snapshot = sessionsSource === undefined ? undefined : sessionsSource.getSnapshot()
            if (snapshot === undefined || snapshot === null) return null
            const rows = snapshot.byId || {}
            for (const id of Object.keys(rows)) {
              const row = rows[id]
              const retained = row === null || row === undefined ? undefined : row.retainedBy
              if (retained === null || retained === undefined || !(retained.mainView > 0)) continue
              if (!linkableSession(row)) continue
              return { id, title: sessionRowTitle(row, id) }
            }
            return null
          } catch {
            return null
          }
        }

        /**
         * Keep the last two path segments, so Workspace rows that share a title
         * still read apart inside the narrow select.
         * @param path - absolute directory path.
         * @returns the short suffix.
         */
        function pathTail(path) {
          if (typeof path !== 'string' || path.length === 0) return ''
          const parts = path.split(/[\\/]+/).filter(Boolean)
          if (parts.length === 0) return path
          return parts.slice(-2).join('/')
        }

        /**
         * Read the Workspaces a new Session may join.
         * @returns rows plus the list lifecycle.
         */
        function readWorkspaces() {
          try {
            const snapshot = workspacesSource === undefined ? undefined : workspacesSource.getSnapshot()
            if (workspacesSource === undefined) return { rows: [], phase: 'unavailable' }
            if (snapshot === undefined || snapshot === null || !Array.isArray(snapshot.items)) {
              return { rows: [], phase: 'pending' }
            }
            const rows = []
            for (const item of snapshot.items) {
              if (item === null || typeof item !== 'object') continue
              if (typeof item.workspaceId !== 'string' || item.workspaceId.length === 0) continue
              const path = typeof item.path === 'string' ? item.path : ''
              const title = typeof item.title === 'string' && item.title.length > 0 ? item.title : pathTail(path)
              rows.push({
                id: item.workspaceId,
                title: title.length > 0 ? title : item.workspaceId,
                path,
                sessionIds: Array.isArray(item.sessionIds) ? item.sessionIds : [],
              })
            }
            return { rows, phase: snapshot.phase === 'ready' ? 'ready' : 'loading' }
          } catch {
            return { rows: [], phase: 'error' }
          }
        }

        /**
         * Read the Workspace the last new Session used.
         * @returns its id, or an empty string.
         */
        function readLastWorkspace() {
          try {
            const value = window.localStorage.getItem(LAST_WORKSPACE_KEY)
            return typeof value === 'string' ? value : ''
          } catch {
            return ''
          }
        }

        /**
         * Remember the Workspace a new Session used.
         * @param workspaceId - chosen Workspace.
         */
        function writeLastWorkspace(workspaceId) {
          try {
            window.localStorage.setItem(LAST_WORKSPACE_KEY, workspaceId)
          } catch {
            // Without storage the form still preselects from the Session list.
          }
        }

        /**
         * Read the auto-open preference. The board opens with each Session
         * unless the user turned that off, so a fresh install needs no click.
         * @returns whether every Session should start with the board shown.
         */
        function readAutoOpen() {
          try {
            const stored = window.localStorage.getItem(AUTO_OPEN_KEY)
            return stored === null ? true : stored === '1'
          } catch {
            return true
          }
        }

        /**
         * Persist the auto-open preference.
         * @param enabled - whether every Session should start with the board shown.
         */
        function writeAutoOpen(enabled) {
          try {
            window.localStorage.setItem(AUTO_OPEN_KEY, enabled ? '1' : '0')
          } catch {
            // A blocked store keeps the in-memory choice for this page.
          }
        }

        /**
         * Choose the Workspace a task's new Session should start in: the
         * Workspace of an existing assignee, the last Workspace used, the
         * Workspace of the newest Session, then the first listed.
         * @param taskId - task the Session is for.
         * @param rows - Workspace rows.
         * @returns a Workspace id, or an empty string when none exists.
         */
        function preferredWorkspaceId(taskId, rows) {
          if (rows.length === 0) return ''
          const current = store.getSnapshot()
          const task = current.tasks.find(row => row.id === taskId)
          const sessions = readSessions()
          if (task !== undefined && Array.isArray(task.assignees)) {
            for (const id of task.assignees) {
              // Workspace membership is authoritative and survives Session rows
              // whose cwd has not been refreshed yet.
              const owner = rows.find(row => row.sessionIds.includes(id))
              if (owner !== undefined) return owner.id
              const session = sessions.find(row => row.id === id)
              if (session === undefined || session.cwd === undefined) continue
              const match = rows.find(row => row.path === session.cwd)
              if (match !== undefined) return match.id
            }
          }
          const last = readLastWorkspace()
          if (rows.some(row => row.id === last)) return last
          const newest = sessions.find(row => row.cwd !== undefined)
          if (newest !== undefined) {
            const match = rows.find(row => row.path === newest.cwd)
            if (match !== undefined) return match.id
          }
          return rows[0].id
        }

        /**
         * Resolve the Workspace the form should use: the stored choice while it
         * still exists, otherwise the task's preferred Workspace.
         * @param taskId - task the Session is for.
         * @param rows - Workspace rows.
         * @param stored - Workspace id held by the form.
         * @returns the effective Workspace id.
         */
        function effectiveWorkspaceId(taskId, rows, stored) {
          if (rows.some(row => row.id === stored)) return stored
          return preferredWorkspaceId(taskId, rows)
        }

        /**
         * Call one route of this plugin and return its JSON payload.
         * @param path - absolute route path.
         * @param method - HTTP method.
         * @param body - JSON body, omitted for reads and deletes.
         * @returns the parsed payload.
         */
        async function call(path, method, body) {
          if (typeof fetch !== 'function') throw new Error(t('noChannel'))
          const init = { method, headers: HEADERS, cache: 'no-store' }
          if (body !== undefined) init.body = JSON.stringify(body)
          const response = await fetch(path, init)
          let payload = {}
          try {
            payload = await response.json()
          } catch {
            payload = {}
          }
          if (!response.ok) throw new Error(payload.error || ('HTTP ' + response.status))
          return payload
        }

        /**
         * Run one mutation with the busy flag and a surfaced failure.
         * @param operation - work that talks to the Host.
         */
        async function mutate(operation) {
          if (store.getSnapshot().busy) return
          store.set({ busy: true, error: null })
          try {
            await operation()
          } catch (error) {
            store.set({ error: messageOf(error) })
          } finally {
            store.set({ busy: false })
          }
        }

        /**
         * Read the whole board from the Host. Calls that overlap share one
         * request: the pane and the conversation-header chip both ask when a
         * Session opens, and one board should mean one read.
         */
        async function load() {
          if (loadInFlight === null) {
            const run = readBoard()
            loadInFlight = run
            run.then(() => { loadInFlight = null }, () => { loadInFlight = null })
          }
          await loadInFlight
        }

        /** One board read, with the status and error the pane surfaces. */
        async function readBoard() {
          const current = store.getSnapshot()
          store.set({ status: current.tasks.length === 0 ? 'loading' : 'ready', error: null })
          try {
            const payload = await call(ENDPOINT, 'GET')
            store.set({
              status: 'ready',
              tasks: Array.isArray(payload.tasks) ? payload.tasks : [],
              loadedAt: Date.now(),
              error: null,
            })
          } catch (error) {
            const before = store.getSnapshot()
            store.set({
              status: before.tasks.length === 0 ? 'error' : 'ready',
              error: messageOf(error),
              loadedAt: Date.now(),
            })
          }
        }

        /**
         * Create one task or subtask.
         * @param fields - submitted fields; `parentId` nests it.
         */
        async function create(fields) {
          await mutate(async () => {
            const payload = await call(ENDPOINT, 'POST', fields)
            store.set({ tasks: Array.isArray(payload.tasks) ? payload.tasks : [], loadedAt: Date.now() })
          })
        }

        /**
         * Create one task from a conversation card and refresh the shared board.
         * Kept out of `mutate` so the card can show the failure and retry.
         * @param fields - submitted task fields.
         * @returns the created task.
         */
        async function createFromCard(fields) {
          const payload = await call(ENDPOINT, 'POST', fields)
          store.set({
            tasks: Array.isArray(payload.tasks) ? payload.tasks : store.getSnapshot().tasks,
            loadedAt: Date.now(),
            error: null,
          })
          return payload.created
        }

        /**
         * Apply a user-confirmed edit from a conversation card and refresh the
         * shared board. The PATCH is the same write the task panel sends when
         * the user saves the detail dialog.
         * @param taskId - task the card points at.
         * @param patch - only the fields the user confirmed.
         * @returns the updated task.
         */
        async function editFromCard(taskId, patch) {
          const payload = await call(ENDPOINT + '/' + encodeURIComponent(taskId), 'PATCH', patch)
          store.set({
            tasks: Array.isArray(payload.tasks) ? payload.tasks : store.getSnapshot().tasks,
            loadedAt: Date.now(),
            error: null,
          })
          return payload.updated ?? store.getSnapshot().tasks.find(task => task.id === taskId)
        }

        /**
         * Mark one task done from a conversation card and refresh the shared
         * board. The card is the confirmation: this PATCH is the same write the
         * task panel sends when the user clicks the task's circle.
         * @param taskId - task the card points at.
         * @returns the updated task.
         */
        async function completeFromCard(taskId) {
          const payload = await call(ENDPOINT + '/' + encodeURIComponent(taskId), 'PATCH', { status: 'done' })
          store.set({
            tasks: Array.isArray(payload.tasks) ? payload.tasks : store.getSnapshot().tasks,
            loadedAt: Date.now(),
            error: null,
          })
          return payload.updated ?? store.getSnapshot().tasks.find(task => task.id === taskId)
        }

        /**
         * Turn a passage the user selected in a conversation into a subtask of
         * one task. One POST on the route the pane and the card already share;
         * kept out of `mutate` so the panel that asked can show the failure
         * itself. The subtask claims no Session: the parent already holds the
         * conversation, and assigning the excerpt would make every later
         * right-click ask which of the excerpts it belongs to.
         * @param input - the parent task and the passage.
         * @returns the created task.
         */
        async function createSelectionSubtask(input) {
          const payload = await call(ENDPOINT, 'POST', {
            title: oneLineText(input.text, SELECTION_TITLE),
            note: input.text,
            parentId: input.parentId,
          })
          store.set({
            tasks: Array.isArray(payload.tasks) ? payload.tasks : store.getSnapshot().tasks,
            loadedAt: Date.now(),
            error: null,
          })
          return payload.created
        }

        /**
         * Patch one task.
         * @param id - task to change.
         * @param patch - fields to change.
         */
        async function update(id, patch) {
          await mutate(async () => {
            const payload = await call(ENDPOINT + '/' + encodeURIComponent(id), 'PATCH', patch)
            store.set({ tasks: Array.isArray(payload.tasks) ? payload.tasks : [], loadedAt: Date.now() })
          })
        }

        /**
         * Delete one task and its subtree.
         * @param id - subtree root.
         */
        async function remove(id) {
          await mutate(async () => {
            const payload = await call(ENDPOINT + '/' + encodeURIComponent(id), 'DELETE')
            store.set({
              tasks: Array.isArray(payload.tasks) ? payload.tasks : [],
              loadedAt: Date.now(),
              confirmId: null,
            })
          })
        }

        /**
         * Begin editing one task.
         * @param task - task to edit.
         */
        function startEdit(task) {
          store.set({
            moveId: null,
            editingId: task.id,
            pickerId: null,
            confirmId: null,
            newSessionFor: null,
            newSessionWorkspace: '',
            newSessionPrompt: '',
            newSessionCreated: null,
            newSessionError: null,
            editing: {
              id: task.id,
              title: task.title,
              status: task.status,
              priority: task.priority,
              due: task.due,
              note: task.note,
              assignees: Array.isArray(task.assignees) ? task.assignees.slice() : [],
            },
          })
        }

        /** Close the editor without saving. */
        function cancelEdit() {
          store.set({
            editingId: null,
            editing: null,
            pickerId: null,
            newSessionFor: null,
            newSessionWorkspace: '',
            newSessionPrompt: '',
            newSessionCreated: null,
            newSessionError: null,
          })
        }

        /** Close whichever dialog is open, without saving or moving. */
        function closeDialog() {
          const current = store.getSnapshot()
          if (current.editing !== null) cancelEdit()
          else if (current.moveId !== null) cancelMove()
        }

        /**
         * Open the editor, or collapse it when that task is already open.
         * @param task - task whose editor toggles.
         */
        function toggleEdit(task) {
          if (store.getSnapshot().editingId === task.id) cancelEdit()
          else startEdit(task)
        }

        /**
         * Change the open editor form.
         * @param patch - fields to merge into the form.
         */
        function setForm(patch) {
          const current = store.getSnapshot().editing
          if (current === null) return
          store.set({ editing: Object.assign({}, current, patch) })
        }

        /** Save the open editor form. */
        async function saveEdit() {
          const form = store.getSnapshot().editing
          if (form === null) return
          await update(form.id, {
            title: form.title,
            status: form.status,
            priority: form.priority,
            due: form.due === '' ? null : form.due,
            note: form.note,
            assignees: form.assignees,
          })
          if (store.getSnapshot().error === null) {
            store.set({
              editingId: null,
              editing: null,
              pickerId: null,
              newSessionFor: null,
              newSessionWorkspace: '',
              newSessionPrompt: '',
              newSessionCreated: null,
              newSessionError: null,
            })
          }
        }

        /**
         * Mark one task done, or return it to todo.
         * @param task - task to toggle.
         */
        async function complete(task) {
          await update(task.id, { status: task.status === 'done' ? 'todo' : 'done' })
        }

        /**
         * Toggle one branch of the tree.
         * @param id - task whose children fold.
         */
        function toggleExpanded(id) {
          const current = store.getSnapshot().collapsed
          const next = current.indexOf(id) >= 0 ? current.filter(item => item !== id) : current.concat([id])
          store.set({ collapsed: next })
        }

        /**
         * Open the move picker of one task.
         * @param task - task to move.
         */
        function startMove(task) {
          const current = store.getSnapshot().moveId
          store.set({
            moveId: current === task.id ? null : task.id,
            moveQuery: '',
            editingId: null,
            editing: null,
            pickerId: null,
            confirmId: null,
            newSessionFor: null,
            newSessionWorkspace: '',
            newSessionPrompt: '',
            newSessionCreated: null,
            newSessionError: null,
          })
        }

        /** Close the move picker without moving anything. */
        function cancelMove() {
          store.set({ moveId: null, moveQuery: '' })
        }

        /**
         * Move one task under another task, or back to the top level.
         * @param taskId - task to move.
         * @param parentId - new parent, or null for the top level.
         */
        async function submitMove(taskId, parentId) {
          await update(taskId, { parentId })
          if (store.getSnapshot().error !== null) return
          const tasks = store.getSnapshot().tasks
          const byId = new Map(tasks.map(task => [task.id, task]))
          const reveal = new Set()
          let cursor = parentId
          while (cursor !== null && cursor !== undefined && !reveal.has(cursor)) {
            reveal.add(cursor)
            const parent = byId.get(cursor)
            cursor = parent === undefined ? undefined : parent.parentId
          }
          store.set({
            moveId: null,
            moveQuery: '',
            collapsed: store.getSnapshot().collapsed.filter(id => !reveal.has(id)),
          })
        }

        /**
         * Open the assignee picker for the task being edited.
         * @param id - task whose picker opens.
         */
        function togglePicker(id) {
          const current = store.getSnapshot().pickerId
          store.set({ pickerId: current === id ? null : id, pickerQuery: '' })
        }

        /**
         * Add or remove one Session from the open editor's assignees.
         * @param sessionId - Session to toggle.
         */
        function toggleAssignee(sessionId) {
          const form = store.getSnapshot().editing
          if (form === null) return
          const has = form.assignees.indexOf(sessionId) >= 0
          setForm({ assignees: has ? form.assignees.filter(item => item !== sessionId) : form.assignees.concat([sessionId]) })
        }

        /**
         * Begin a subtask under one task. The same row's + closes the draft it
         * opened, so a draft is never left behind by a second press.
         * @param parentId - parent task id.
         */
        function startSubtask(parentId) {
          const current = store.getSnapshot()
          if (current.draftParentId === parentId) {
            cancelSubtask()
            return
          }
          store.set({
            draftParentId: parentId,
            draftTitle: '',
            moveId: null,
            editingId: null,
            editing: null,
            pickerId: null,
            confirmId: null,
            newSessionFor: null,
            newSessionWorkspace: '',
            newSessionPrompt: '',
            newSessionCreated: null,
            newSessionError: null,
            collapsed: current.collapsed.filter(id => id !== parentId),
          })
        }

        /**
         * Drop the subtask draft without creating anything, whether the user
         * pressed + again, Esc, the × or clicked elsewhere.
         */
        function cancelSubtask() {
          if (store.getSnapshot().draftParentId === null) return
          store.set({ draftParentId: null, draftTitle: '' })
        }

        /** Create the subtask a draft row holds. */
        async function submitSubtask() {
          const current = store.getSnapshot()
          const title = current.draftTitle.trim()
          if (title.length === 0 || current.draftParentId === null) return
          await create({ title, parentId: current.draftParentId })
          if (store.getSnapshot().error === null) store.set({ draftParentId: null, draftTitle: '' })
        }

        /** Create a top-level task from the quick-add row. */
        async function submitNewTask() {
          const current = store.getSnapshot()
          const title = current.newTitle.trim()
          if (title.length === 0) return
          await create({ title })
          if (store.getSnapshot().error === null) store.set({ newTitle: '' })
        }

        /**
         * Open one assigned Session in the main area, where the real
         * conversation lives; the board stays on the right.
         * @param sessionId - Session to resume.
         */
        function openSession(sessionId) {
          try {
            ctx.uiWorkspace.openSession(sessionId)
          } catch (error) {
            console.error('[task-board] opening a Session failed:', error)
          }
        }

        /**
         * Read a business or transport failure for the pane.
         * @param error - caught value, or a Remote failure.
         * @returns readable text that keeps a stable code when one exists.
         */
        function failureText(error) {
          if (error !== null && typeof error === 'object') {
            const failure = error.rpcError !== undefined ? error.rpcError : error
            if (failure !== null && typeof failure === 'object') {
              const code = typeof failure.code === 'string' ? failure.code : ''
              const message = typeof failure.message === 'string' ? failure.message : ''
              if (code.length > 0 && message.length > 0) return code + ': ' + message
              if (message.length > 0) return message
            }
          }
          return messageOf(error)
        }

        /**
         * Open the new-Session form under the task being edited, or close it
         * when that task's form is already open.
         * @param taskId - task the new Session is for.
         */
        function startNewSession(taskId) {
          const current = store.getSnapshot()
          if (current.newSessionFor === taskId) {
            // The button toggles only an untouched form; typed text and a
            // created-but-unsent Session stay put until Cancel.
            if (current.newSessionPrompt.trim().length === 0 && current.newSessionCreated === null) cancelNewSession()
            return
          }
          const rows = readWorkspaces().rows
          store.set({
            newSessionFor: taskId,
            newSessionWorkspace: preferredWorkspaceId(taskId, rows),
            newSessionPrompt: '',
            newSessionCreated: null,
            newSessionError: null,
          })
        }

        /** Close the new-Session form without creating anything. */
        function cancelNewSession() {
          store.set({
            newSessionFor: null,
            newSessionWorkspace: '',
            newSessionPrompt: '',
            newSessionCreated: null,
            newSessionError: null,
          })
        }

        /**
         * Put one Session on a task without dropping the Sessions it already
         * has; the open editor form is kept in step so saving cannot remove it.
         * @param taskId - task that takes the Session.
         * @param sessionId - created Session.
         */
        async function assignSession(taskId, sessionId) {
          const current = store.getSnapshot()
          const storedTask = current.tasks.find(task => task.id === taskId)
          const fromStore = storedTask !== undefined && Array.isArray(storedTask.assignees) ? storedTask.assignees : []
          const form = current.editing
          // The open editor is the freshest view, including unsaved removals.
          const base = form !== null && form.id === taskId ? form.assignees : fromStore
          const assignees = Array.from(new Set([...base, sessionId]))
          const payload = await call(ENDPOINT + '/' + encodeURIComponent(taskId), 'PATCH', { assignees })
          store.set({
            tasks: Array.isArray(payload.tasks) ? payload.tasks : store.getSnapshot().tasks,
            loadedAt: Date.now(),
          })
          const next = store.getSnapshot().editing
          if (next !== null && next.id === taskId) setForm({ assignees })
        }

        /**
         * Put one Session on one task, keeping the Sessions that task already
         * has. One click, no dialog: the row action is the whole interaction.
         * The id arrives with the click, so it is exactly the conversation the
         * row was showing when the user pressed it; linking twice stays one
         * assignee.
         * @param taskId - task that takes the Session.
         * @param sessionId - the conversation the main area was showing.
         */
        async function linkCurrentSession(taskId, sessionId) {
          if (typeof sessionId !== 'string' || sessionId.length === 0) return
          await mutate(() => assignSession(taskId, sessionId))
        }

        /**
         * Send the first requirement into a Session.
         * @param sessionId - Session that receives the prompt.
         * @param text - requirement text, sent verbatim as one text block.
         * @returns when the Host accepted the prompt.
         */
        async function sendRequirement(sessionId, text) {
          const sessions = ctx.sessions
          if (sessions === undefined || typeof sessions.using !== 'function') {
            throw new Error(t('noSessionService'))
          }
          const result = await sessions.using(sessionId, { source: 'taskBoard' }, reference => (
            reference.binding.session.prompt([{ type: 'text', text }], 'queue')
          ))
          if (result === undefined || result.ok !== true) {
            const failure = result === undefined ? undefined : result.error
            throw new Error(failure === undefined ? t('newSessionSendFailed') : failureText(failure))
          }
        }

        /**
         * Create a Session in the chosen Workspace, assign it to the task, send
         * the requirement and open the conversation. A Session that was created
         * before a later step failed stays in the form so a retry reuses it.
         * @param taskId - task that takes the new Session.
         */
        async function submitNewSession(taskId) {
          const current = store.getSnapshot()
          if (current.creating) return
          const workspaceId = effectiveWorkspaceId(taskId, readWorkspaces().rows, current.newSessionWorkspace)
          const text = current.newSessionPrompt.trim()
          if (workspaceId.length === 0) {
            store.set({ newSessionError: t('newSessionWorkspaceRequired') })
            return
          }
          if (text.length === 0 && current.newSessionCreated === null) {
            store.set({ newSessionError: t('newSessionPromptRequired') })
            return
          }
          store.set({ creating: true, newSessionError: null })
          let sessionId = current.newSessionCreated
          try {
            if (sessionId === null) {
              const sessions = ctx.sessions
              if (sessions === undefined || typeof sessions.create !== 'function') {
                throw new Error(t('noSessionService'))
              }
              sessionId = await sessions.create({ workspaceId })
              store.set({ newSessionCreated: sessionId })
            }
            await assignSession(taskId, sessionId)
            if (text.length > 0) await sendRequirement(sessionId, text)
            writeLastWorkspace(workspaceId)
            store.set({
              creating: false,
              newSessionFor: null,
              newSessionWorkspace: '',
              newSessionPrompt: '',
              newSessionCreated: null,
              newSessionError: null,
            })
            openSession(sessionId)
          } catch (error) {
            store.set({ creating: false, newSessionError: failureText(error) })
          }
        }

        /**
         * Show the board pane in the right sidebar, making room for it when the
         * layout exposes that control.
         */
        function openBoard() {
          try {
            if (ctx.layout !== undefined && typeof ctx.layout.openRightbar === 'function') {
              ctx.layout.openRightbar(true, false)
            }
            ctx.sidebarRight.openTab(TAB_KIND)
            return true
          } catch (error) {
            console.error('[task-board] opening the board tab failed:', error)
            return false
          }
        }

        /**
         * Turn the per-Session auto-open preference on or off. Turning it on
         * shows the board right away, so the switch has a visible effect even
         * before the next Session starts.
         */
        function toggleAutoOpen() {
          const next = !store.getSnapshot().autoOpen
          writeAutoOpen(next)
          store.set({ autoOpen: next })
          if (next) openBoard()
        }

        /**
         * Open the "tasks in this conversation" popover under the control that
         * asked for it. The anchor comes from that control's own rectangle, so
         * the list appears where the eye already is rather than at a corner.
         * @param sessionId - conversation whose tasks to list.
         * @param event - the click that opened it, for the anchor rectangle.
         */
        function openPeek(sessionId, event) {
          const target = event === undefined || event === null ? undefined : event.currentTarget
          const rect = target !== undefined && target !== null && typeof target.getBoundingClientRect === 'function'
            ? target.getBoundingClientRect()
            : null
          const width = typeof window === 'undefined' || typeof window.innerWidth !== 'number' ? 1280 : window.innerWidth
          const height = typeof window === 'undefined' || typeof window.innerHeight !== 'number' ? 800 : window.innerHeight
          const right = rect === null
            ? 12
            : Math.max(12, Math.round(Math.min(width - rect.right, width - 24)))
          const top = rect === null
            ? 56
            : Math.max(12, Math.round(Math.min(rect.bottom + 6, height - 96)))
          store.set({ peek: { sessionId, top, right } })
        }

        /** Close the popover without touching the board. */
        function closePeek() {
          store.set({ peek: null })
        }

        /**
         * Go from one popover row to that task: the board pane comes back and
         * the task opens its detail dialog, so the click ends where the row in
         * the board would have taken the user.
         * @param task - task the row stands for.
         */
        function openTaskFromPeek(task) {
          store.set({ peek: null })
          openBoard()
          startEdit(task)
        }

        /**
         * Close the selection menu.
         */
        function closeSelection() {
          if (store.getSnapshot().selection !== null) store.set({ selection: null })
        }

        const face = () => ({
          store,
          t,
          load,
          create,
          createFromCard,
          editFromCard,
          completeFromCard,
          createSelectionSubtask,
          update,
          remove,
          complete,
          startEdit,
          toggleEdit,
          cancelEdit,
          closeDialog,
          startMove,
          cancelMove,
          submitMove,
          setForm,
          saveEdit,
          toggleExpanded,
          togglePicker,
          toggleAssignee,
          startSubtask,
          cancelSubtask,
          submitSubtask,
          submitNewTask,
          openSession,
          linkCurrentSession,
          startNewSession,
          cancelNewSession,
          submitNewSession,
          openBoard,
          toggleAutoOpen,
          openPeek,
          closePeek,
          openTaskFromPeek,
          closeSelection,
          bindPaneScroll,
          readSessions,
          readCurrentSession,
          sessionsSource,
          readWorkspaces,
          workspacesSource,
        })

        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID,
          kind: TAB_KIND,
          priority: 'builtin',
          title: () => t('tab'),
          guide: [{
            id: 'task-board',
            order: 25,
            title: () => t('title'),
            description: () => t('subtitle'),
            icon: BoardGlyph,
          }],
        }), 'task-board: right-pane page type')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          locale: NS,
          inject: face,
        }, BoardPane)), 'task-board: right-pane body')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab.title',
          key: TAB_ID,
          locale: NS,
          inject: face,
        }, BoardTabTitle)), 'task-board: right-pane chip title')

        ctx.effect(() => ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'task-board',
          order: 6,
          locale: NS,
          inject: face,
        }, OpenButton)), 'task-board: entry button')

        // The detail and move dialogs live at frame level, not inside the pane:
        // a dialog must not widen, scroll or reflow the task rows around it.
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-task-board/dialog',
          locale: NS,
          inject: face,
        }, DialogLayer)), 'task-board: dialogs')

        ctx.effect(() => ctx.uiConversation.events.register(proposalDefinition), 'task-board: proposal turn data')

        ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'dsh-task-board',
          locale: NS,
          inject: face,
        }, ProposalTail)), 'task-board: end-of-turn cards')

        // The other direction of the row's "assigned Sessions": while reading a
        // conversation, its header reports which tasks hold it. The chip stays
        // out of the way for conversations no task holds.
        ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'dsh-task-board/linked-tasks',
          order: 20,
          locale: NS,
          inject: face,
        }, LinkedTasksChip)), 'task-board: conversation header chip')

        // Right-clicking a passage the user selected in a conversation offers to
        // nest it under a task that conversation is already on. The board reads
        // the browser selection and paints its own menu at the pointer: the
        // conversation's own text gesture only fires for a point inside the
        // highlight and only where a message declares itself a text source, which
        // left ordinary right-clicks with the plain browser menu and nothing else.
        ctx.effect(() => {
          if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {}
          const open = (event) => {
            // A link, an image or a control answers this right-click itself.
            if (event.defaultPrevented) return
            if (typeof event.target.closest !== 'function') return
            if (event.target.closest(MENU_EXCLUDED) !== null) return
            const text = selectedPassage(event.target)
            if (text === null) return
            const current = readCurrentSession()
            if (current === null) return
            const state = store.getSnapshot()
            // An unread board cannot say whether this conversation is on a task,
            // so the menu opens on its "reading" line and fills in; an unread
            // board must not look like an unlinked one.
            if (state.loadedAt === 0) void load()
            else if (tasksForSession(state.tasks, current.id).length === 0) return
            event.preventDefault()
            store.set({
              selection: {
                // Fresh identity per opening, so the menu starts empty again.
                at: Date.now() + Math.random(),
                text,
                sessionId: current.id,
                x: event.clientX,
                y: event.clientY,
              },
            })
          }
          document.addEventListener('contextmenu', open)
          return () => { document.removeEventListener('contextmenu', open) }
        }, 'task-board: selection gesture')

        // The menu is frame-level: it must not be clipped by the conversation's
        // own scroll column, and it must cover the pointer's whole surroundings.
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-task-board/selection',
          locale: NS,
          inject: face,
        }, SelectionOverlay)), 'task-board: selection menu')

        // A Session starts with the right column collapsed. When the user asked
        // for it, expand it once per Session and show the board there. The retry
        // covers the moment between selecting a Session and its seat mounting:
        // openTab throws until the adopted store exists.
        ctx.effect(() => {
          const source = sessionsSource
          if (source === undefined || typeof source.subscribe !== 'function') return undefined
          let openedFor = ''
          let timer = null
          const attempt = (sessionId, tries) => {
            if (timer !== null) clearTimeout(timer)
            timer = setTimeout(() => {
              timer = null
              if (!readAutoOpen()) return
              const current = readCurrentSession()
              if (current === null || current.id !== sessionId) return
              if (openBoard()) {
                openedFor = sessionId
                return
              }
              if (tries > 0) attempt(sessionId, tries - 1)
            }, 350)
          }
          const check = () => {
            if (!readAutoOpen()) return
            const current = readCurrentSession()
            if (current === null || current.id === openedFor) return
            attempt(current.id, 3)
          }
          check()
          const dispose = source.subscribe(check)
          return () => {
            if (timer !== null) clearTimeout(timer)
            if (typeof dispose === 'function') dispose()
          }
        }, 'task-board: auto-open board')

        /**
         * Subscribe to the Session list when the shell exposes a source. Both
         * halves come from the same snapshot, so a link click and the assignee
         * lines under the rows can never disagree about what is on screen.
         * @returns the assignable Sessions and the conversation the main area shows.
         */
        function useSessionMirror(props) {
          const [mirror, setMirror] = useState(() => readMirror(props))
          useEffect(() => {
            const read = () => setMirror(readMirror(props))
            read()
            const source = props.sessionsSource
            if (source === undefined || typeof source.subscribe !== 'function') return undefined
            const dispose = source.subscribe(read)
            return typeof dispose === 'function' ? dispose : undefined
          }, [])
          return mirror
        }

        /**
         * Read both Session views in one pass.
         * @param props - slot props plus the injected face.
         * @returns the assignable Sessions and the open conversation.
         */
        function readMirror(props) {
          return { rows: props.readSessions(), current: props.readCurrentSession() }
        }

        /**
         * Read the Session status the shell hands every slot: who is running,
         * and who finished since the user last opened that conversation.
         * @param props - slot props.
         * @returns status by Session id, empty when the shell publishes none.
         */
        function useSessionStatuses(props) {
          const statuses = props.useSessionStatus(snapshot => snapshot)
          return statuses === undefined || statuses === null ? NO_SESSION_STATUS : statuses
        }

        /**
         * Subscribe to the Workspace list when the shell exposes a source.
         * @returns the current Workspaces offered by the new-Session form.
         */
        function useWorkspaces(props) {
          const [snapshot, setSnapshot] = useState(() => props.readWorkspaces())
          useEffect(() => {
            const read = () => setSnapshot(props.readWorkspaces())
            read()
            const source = props.workspacesSource
            if (source === undefined || typeof source.subscribe !== 'function') return undefined
            const dispose = source.subscribe(read)
            return typeof dispose === 'function' ? dispose : undefined
          }, [])
          return snapshot
        }

        /**
         * Label one Workspace in the select: the title plus its distinguishing
         * path tail when the title itself does not carry the folder name.
         * @param row - Workspace row.
         * @returns the option text.
         */
        function workspaceOptionLabel(row) {
          const parts = row.path.split(/[\\/]+/).filter(Boolean)
          const last = parts.length === 0 ? '' : parts[parts.length - 1]
          if (last.length === 0 || row.title === last) return row.title
          return row.title + ' · ' + pathTail(row.path)
        }

        /**
         * Render the new-Session form under the editor: choose a Workspace, write
         * the requirement, then create on send.
         * @param props - pane props.
         * @param state - board state.
         * @param workspaces - Workspace rows and lifecycle.
         * @returns the form element.
         */
        function renderNewSession(props, state, workspaces) {
          const rows = workspaces.rows
          const created = state.newSessionCreated !== null
          const chosen = effectiveWorkspaceId(state.newSessionFor, rows, state.newSessionWorkspace)
          const selected = rows.find(row => row.id === chosen)
          const ready = rows.length > 0 && chosen.length > 0
          return h('div', { key: 'newSession', className: 'tsk-newsession' }, [
            h('div', { key: 'head', className: 'tsk-picker-head' }, props.t('newSessionHint')),
            h('div', { key: 'workspace', className: 'tsk-field' }, [
              h('span', { key: 'label', className: 'tsk-field-label' }, props.t('newSessionWorkspace')),
              h('select', {
                key: 'select',
                className: 'tsk-select',
                value: chosen,
                disabled: created || state.creating === true,
                'aria-label': props.t('newSessionWorkspace'),
                onChange: event => props.store.set({ newSessionWorkspace: event.target.value, newSessionError: null }),
              }, rows.length === 0
                ? [h('option', { key: 'none', value: '' },
                  props.t(workspaces.phase === 'ready'
                    ? 'newSessionNoWorkspace'
                    : (workspaces.phase === 'error' || workspaces.phase === 'unavailable'
                      ? 'newSessionWorkspaceUnavailable'
                      : 'newSessionLoadingWorkspaces')))]
                : rows.map(row => h('option', { key: row.id, value: row.id, title: row.path },
                  workspaceOptionLabel(row)))),
              selected !== undefined && selected.path.length > 0
                ? h('div', { key: 'path', className: 'tsk-workspace-path' }, selected.path)
                : null,
            ]),
            h('div', { key: 'prompt', className: 'tsk-field' }, [
              h('span', { key: 'label', className: 'tsk-field-label' }, props.t('newSessionPrompt')),
              h('textarea', {
                key: 'text',
                className: 'tsk-textarea',
                value: state.newSessionPrompt,
                maxLength: PROMPT_LIMIT,
                placeholder: props.t('newSessionPromptPlaceholder'),
                'aria-label': props.t('newSessionPrompt'),
                autoFocus: true,
                disabled: state.creating === true,
                onChange: event => props.store.set({ newSessionPrompt: event.target.value, newSessionError: null }),
              }),
            ]),
            created
              ? h('div', { key: 'retry', className: 'tsk-workspace-path' }, props.t('newSessionRetryHint'))
              : null,
            state.newSessionError !== null
              ? h('div', { key: 'error', className: 'tsk-error' }, String(state.newSessionError))
              : null,
            h('div', { key: 'actions', className: 'tsk-newsession-actions' }, [
              created
                ? h('button', {
                  key: 'open', type: 'button', className: 'tsk-link',
                  onClick: () => props.openSession(state.newSessionCreated),
                }, props.t('openSession'))
                : null,
              h('button', {
                key: 'cancel', type: 'button', className: 'tsk-btn',
                disabled: state.creating === true,
                onClick: props.cancelNewSession,
              }, props.t('cancel')),
              h('button', {
                key: 'send', type: 'button', className: 'tsk-btn is-primary',
                disabled: state.creating === true || !ready || state.newSessionPrompt.trim().length === 0,
                onClick: () => void props.submitNewSession(state.newSessionFor),
              }, state.creating === true
                ? props.t('newSessionBusy')
                : (created ? props.t('newSessionRetry') : props.t('newSessionSend'))),
            ]),
          ])
        }

        /**
         * Group tasks by parent and sort every sibling list.
         * @param tasks - all tasks.
         * @returns children by parent id, with `''` for roots.
         */
        function groupTasks(tasks) {
          const ids = new Set(tasks.map(task => task.id))
          const groups = new Map()
          for (const task of tasks) {
            const key = task.parentId !== null && ids.has(task.parentId) ? task.parentId : ''
            if (!groups.has(key)) groups.set(key, [])
            groups.get(key).push(task)
          }
          const priorityRank = { high: 0, medium: 1, low: 2 }
          for (const list of groups.values()) {
            list.sort((left, right) => {
              const done = (left.status === 'done' ? 1 : 0) - (right.status === 'done' ? 1 : 0)
              if (done !== 0) return done
              const rank = (priorityRank[left.priority] ?? 1) - (priorityRank[right.priority] ?? 1)
              if (rank !== 0) return rank
              const dueLeft = left.due === null ? '9999-12-31' : left.due
              const dueRight = right.due === null ? '9999-12-31' : right.due
              if (dueLeft !== dueRight) return dueLeft < dueRight ? -1 : 1
              return right.updatedAt - left.updatedAt
            })
          }
          return { groups, ids }
        }

        /**
         * List every task as a selectable parent, parents before their children.
         * @param tasks - all tasks.
         * @returns rows with a title and a depth for indentation.
         */
        function parentChoices(tasks) {
          const { groups } = groupTasks(tasks)
          const rows = []
          const seen = new Set()
          const walk = (key, depth) => {
            const list = groups.get(key)
            if (list === undefined) return
            for (const task of list) {
              if (seen.has(task.id)) continue
              seen.add(task.id)
              rows.push({ id: task.id, title: task.title, depth })
              walk(task.id, depth + 1)
            }
          }
          walk('', 0)
          return rows
        }

        /**
         * Decide which tasks stay visible under the current filter and query.
         * @param tasks - all tasks.
         * @param state - board state.
         * @returns ids to render.
         */
        function visibleIds(tasks, state) {
          const { groups } = groupTasks(tasks)
          const parentOf = new Map(tasks.map(task => [task.id, task.parentId]))
          const query = state.query.trim().toLowerCase()
          const matches = (task) => {
            if (state.filter === 'open' && task.status === 'done') return false
            if (state.filter === 'done' && task.status !== 'done') return false
            if (query.length === 0) return true
            const haystack = (task.title + ' ' + (task.note || '')).toLowerCase()
            return haystack.indexOf(query) >= 0
          }
          const keep = new Set()
          const visit = (task) => {
            for (const child of groups.get(task.id) ?? []) visit(child)
            if (matches(task)) keep.add(task.id)
          }
          for (const root of groups.get('') ?? []) visit(root)
          for (const id of Array.from(keep)) {
            let parent = parentOf.get(id)
            while (parent !== null && parent !== undefined && !keep.has(parent)) {
              keep.add(parent)
              parent = parentOf.get(parent)
            }
          }
          return keep
        }

        /**
         * Every task that holds one Session — the reverse of the assignee lines
         * under a row, so the relation also reads from the conversation side.
         * @param tasks - the whole board.
         * @param sessionId - the conversation to look up.
         * @returns the linked tasks, unfinished first, then priority, due, recency.
         */
        function tasksForSession(tasks, sessionId) {
          if (typeof sessionId !== 'string' || sessionId.length === 0) return []
          const linked = tasks.filter(task => (
            Array.isArray(task.assignees) && task.assignees.indexOf(sessionId) >= 0
          ))
          const priorityRank = { high: 0, medium: 1, low: 2 }
          return linked.sort((left, right) => {
            const done = (left.status === 'done' ? 1 : 0) - (right.status === 'done' ? 1 : 0)
            if (done !== 0) return done
            const rank = (priorityRank[left.priority] ?? 1) - (priorityRank[right.priority] ?? 1)
            if (rank !== 0) return rank
            const dueLeft = left.due === null ? '9999-12-31' : left.due
            const dueRight = right.due === null ? '9999-12-31' : right.due
            if (dueLeft !== dueRight) return dueLeft < dueRight ? -1 : 1
            return right.updatedAt - left.updatedAt
          })
        }

        /**
         * One line of copy for a conversation's linked tasks: how many hold it,
         * and how many of those still need work.
         * @param t - dictionary lookup.
         * @param linked - that conversation's tasks.
         * @returns readable text for a title or an accessible name.
         */
        function linkedTasksLabel(t, linked) {
          const open = linked.filter(task => task.status !== 'done').length
          const total = t('linkedTasksPrefix') + linked.length + t('linkedTasksSuffix')
          return open === linked.length
            ? total
            : total + ' · ' + t('linkedTasksOpenPrefix') + open + t('linkedTasksOpenSuffix')
        }

        /**
         * Count direct children and how many are done.
         * @param groups - children by parent id.
         * @param id - parent id.
         * @returns the counts.
         */
        function childCounts(groups, id) {
          const children = groups.get(id) ?? []
          let done = 0
          for (const child of children) if (child.status === 'done') done += 1
          return { total: children.length, done }
        }

        /**
         * List every task the given task may move under, in tree order.
         * @param groups - children by parent id.
         * @param taskId - task being moved.
         * @returns candidate rows with their nesting depth.
         */
        function moveCandidates(groups, taskId) {
          const blocked = new Set([taskId])
          const collect = (id) => {
            for (const child of groups.get(id) ?? []) {
              blocked.add(child.id)
              collect(child.id)
            }
          }
          collect(taskId)
          const rows = []
          const walk = (parentId, depth) => {
            for (const task of groups.get(parentId) ?? []) {
              if (blocked.has(task.id)) continue
              rows.push({ id: task.id, title: task.title, depth })
              walk(task.id, depth + 1)
            }
          }
          walk('', 0)
          return rows
        }

        /**
         * Searchable parent selector shared by the new-task and edit cards.
         * @param props - translator, candidate rows, current choice and pick callback.
         * @returns trigger button plus picker when open.
         */
        function ParentPicker(props) {
          const t = props.t
          const [picking, setPicking] = useState(false)
          const [query, setQuery] = useState('')
          const search = query.trim().toLowerCase()
          const visible = props.rows.filter(row => search.length === 0 || row.title.toLowerCase().indexOf(search) >= 0)

          /** Apply one choice and close the picker. */
          function pick(id, title) {
            props.onPick(id, title)
            setPicking(false)
            setQuery('')
          }

          return [
            h('button', {
              key: 'trigger',
              type: 'button',
              className: 'tsk-card-input tsk-card-parent-trigger',
              'aria-expanded': picking,
              'aria-label': t('cardParent'),
              onClick: () => setPicking(value => !value),
            }, h('span', { key: 'value' }, parentValueLabel(props.valueId, props.valueTitle, props.rows, t))),
            picking === false ? null : h('div', { key: 'picker', className: 'tsk-picker' }, [
              h('input', {
                key: 'search',
                className: 'tsk-input',
                value: query,
                placeholder: t('cardParentSearch'),
                'aria-label': t('cardParentSearch'),
                onChange: event => setQuery(event.target.value),
              }),
              h('button', {
                key: 'top',
                type: 'button',
                className: 'tsk-picker-row' + (props.valueId.length === 0 ? ' is-selected' : ''),
                onClick: () => pick('', ''),
              }, h('span', { key: 'title' }, t('cardParentTop'))),
              visible.length === 0
                ? h('div', { key: 'none', className: 'tsk-state' }, t('cardParentNone'))
                : null,
              ...visible.map(row => h('button', {
                key: row.id,
                type: 'button',
                className: 'tsk-picker-row' + (props.valueId === row.id ? ' is-selected' : ''),
                style: { paddingLeft: (5 + Math.min(row.depth, MAX_INDENT) * 10) + 'px' },
                onClick: () => pick(row.id, row.title),
              }, h('span', { key: 'title', title: row.title }, row.title))),
            ]),
          ]
        }

        /**
         * The "new task" card. The agent only prefills it; the click on 「创建」 is
         * what writes, so the assistant never claims a task exists by itself.
         * @param props - the folded proposal, card identity and injected face.
         * @returns the card.
         */
        function TaskCardView(props) {
          const meta = props.meta
          const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
          const sessionTitle = typeof props.sessionTitle === 'string' ? props.sessionTitle : ''
          const receiptKey = typeof props.callId === 'string' && props.callId.length > 0
            ? CARD_RECEIPT_PREFIX + props.callId
            : null
          const [draft, setDraft] = useState(() => cardDraftOf(meta))
          const [created, setCreated] = useState(() => readCardReceipt(receiptKey))
          const [canceled, setCanceled] = useState(false)
          const [busy, setBusy] = useState(false)
          const [error, setError] = useState(null)
          const t = props.t
          const store = props.store === undefined || props.store === null ? null : props.store
          const board = useSyncExternalStore(
            store === null ? noSubscribe : store.subscribe,
            store === null ? () => EMPTY_BOARD : store.getSnapshot,
          )

          // The parent picker needs the current board; read it once when stale.
          useEffect(() => {
            if (store === null || typeof props.load !== 'function') return
            if (board.loadedAt === 0 || Date.now() - board.loadedAt > STALE_MS) void props.load()
          }, [])

          /**
           * Change one draft field.
           * @param patch - fields to merge into the draft.
           */
          function edit(patch) {
            setDraft(current => Object.assign({}, current, patch))
          }

          /** Create the task the card describes. */
          async function submit() {
            if (busy) return
            const title = draft.title.trim()
            if (title.length === 0) {
              setError(t('cardTitleRequired'))
              return
            }
            if (typeof props.createFromCard !== 'function') {
              setError(t('noChannel'))
              return
            }
            setBusy(true)
            setError(null)
            try {
              const fields = { title, priority: draft.priority, note: draft.note }
              if (draft.due.length > 0) fields.due = draft.due
              if (draft.parentId.length > 0) fields.parentId = draft.parentId
              // The card belongs to this conversation, so the new task starts
              // assigned to the Session that offered it.
              if (sessionId.length > 0) fields.assignees = [sessionId]
              const task = await props.createFromCard(fields)
              const receipt = { id: task.id, title: task.title }
              writeCardReceipt(receiptKey, receipt)
              setCreated(receipt)
            } catch (failure) {
              setError(messageOf(failure))
            } finally {
              setBusy(false)
            }
          }

          const rows = []
          if (created !== null) {
            const details = [h('div', { key: 'detail', className: 'tsk-card-detail' }, t('cardCreatedHint'))]
            if (sessionId.length > 0) {
              details.push(h('div', { key: 'session', className: 'tsk-card-detail' },
                t('cardSession') + ' · ' + (sessionTitle.length > 0 ? sessionTitle : t('cardSessionCurrent'))))
            }
            rows.push(h('div', { key: 'state', className: 'tsk-card-state' }, [
              h('div', { key: 'title', className: 'tsk-card-state-title is-created' }, t('cardCreated') + ' · ' + created.title),
              ...details,
            ]))
            if (typeof props.openBoard === 'function') {
              rows.push(h('div', { key: 'actions', className: 'tsk-card-actions' },
                h('button', { type: 'button', className: 'tsk-btn', onClick: () => props.openBoard() }, t('cardOpenBoard'))))
            }
            return h('div', { className: 'tsk-card' }, rows)
          }
          if (canceled) {
            rows.push(h('div', { key: 'state', className: 'tsk-card-state' },
              h('div', { key: 'title', className: 'tsk-card-state-title' }, t('cardCanceled'))))
            return h('div', { className: 'tsk-card' }, rows)
          }

          // A proposed parent that the board no longer lists still appears, so
          // the card never silently drops back to the top level.
          const parents = parentChoices(board.tasks)
          if (draft.parentId.length > 0 && !parents.some(row => row.id === draft.parentId)) {
            parents.unshift({
              id: draft.parentId,
              title: draft.parentTitle.length > 0 ? draft.parentTitle : draft.parentId,
              depth: 0,
            })
          }
          rows.push(h('div', { key: 'head', className: 'tsk-card-head' }, [
            h('div', { key: 'title', className: 'tsk-card-title' }, t('cardTitle')),
            h('div', { key: 'hint', className: 'tsk-card-hint' }, t('cardHint')),
          ]))
          rows.push(h('div', { key: 'fields', className: 'tsk-card-fields' }, [
            h('label', { key: 'title', className: 'tsk-card-field' }, [
              h('span', { key: 'label', className: 'tsk-card-label' }, t('cardFieldTitle')),
              h('input', {
                key: 'input',
                className: 'tsk-card-input',
                type: 'text',
                value: draft.title,
                placeholder: t('cardTitlePlaceholder'),
                'aria-label': t('cardTitlePlaceholder'),
                onChange: event => edit({ title: event.target.value }),
              }),
            ]),
            h('div', { key: 'row', className: 'tsk-card-row' }, [
              h('label', { key: 'priority', className: 'tsk-card-field' }, [
                h('span', { key: 'label', className: 'tsk-card-label' }, t('priority')),
                h('select', {
                  key: 'select',
                  className: 'tsk-card-select',
                  value: draft.priority,
                  onChange: event => edit({ priority: event.target.value }),
                }, PRIORITIES.map(priority => h('option', { key: priority, value: priority },
                  t('priority' + priority.charAt(0).toUpperCase() + priority.slice(1))))),
              ]),
              h('label', { key: 'due', className: 'tsk-card-field' }, [
                h('span', { key: 'label', className: 'tsk-card-label' }, t('due')),
                h('input', {
                  key: 'input',
                  className: 'tsk-card-date',
                  type: 'date',
                  value: draft.due,
                  onChange: event => edit({ due: event.target.value }),
                }),
              ]),
            ]),
            h('label', { key: 'note', className: 'tsk-card-field' }, [
              h('span', { key: 'label', className: 'tsk-card-label' }, t('note')),
              h('textarea', {
                key: 'input',
                className: 'tsk-card-textarea',
                value: draft.note,
                placeholder: t('notePlaceholder'),
                'aria-label': t('note'),
                onChange: event => edit({ note: event.target.value }),
              }),
            ]),
            h('div', { key: 'parent', className: 'tsk-card-field' }, [
              h('span', { key: 'label', className: 'tsk-card-label' }, t('cardParent')),
              h(ParentPicker, {
                key: 'picker',
                t,
                rows: parents,
                valueId: draft.parentId,
                valueTitle: draft.parentTitle,
                onPick: (id, title) => edit({ parentId: id, parentTitle: title }),
              }),
            ]),
            sessionId.length === 0
              ? null
              : h('div', { key: 'session', className: 'tsk-card-parent' },
                t('cardSession') + ' · ' + (sessionTitle.length > 0 ? sessionTitle : t('cardSessionCurrent'))),
          ]))
          if (error !== null) rows.push(h('div', { key: 'error', className: 'tsk-error' }, error))
          rows.push(h('div', { key: 'actions', className: 'tsk-card-actions' }, [
            h('button', {
              key: 'cancel',
              type: 'button',
              className: 'tsk-btn',
              onClick: () => setCanceled(true),
            }, t('cancel')),
            h('button', {
              key: 'create',
              type: 'button',
              className: 'tsk-btn is-primary',
              disabled: busy || draft.title.trim().length === 0,
              onClick: () => { void submit() },
            }, busy ? t('cardCreating') : t('cardCreate')),
          ]))
          return h('div', { className: 'tsk-card' }, rows)
        }

        /**
         * The "confirm edit" card. The agent only proposes changes; the click
         * on 「确认修改」 PATCHes the same route the detail dialog saves through.
         * Only the fields the proposal selected are editable and submitted.
         * @param props - the folded edit proposal, card identity and injected face.
         * @returns the card.
         */
        function EditCardView(props) {
          const meta = props.meta
          const t = props.t
          const store = props.store === undefined || props.store === null ? null : props.store
          const board = useSyncExternalStore(
            store === null ? noSubscribe : store.subscribe,
            store === null ? () => EMPTY_BOARD : store.getSnapshot,
          )
          const receiptKey = typeof props.callId === 'string' && props.callId.length > 0
            ? CARD_RECEIPT_PREFIX + props.callId
            : null
          const [initial] = useState(() => editDraftOf(meta))
          const base = initial.base
          const changes = initial.changes
          const [draft, setDraft] = useState(initial.draft)
          const [receipt, setReceipt] = useState(() => readCardReceipt(receiptKey))
          const [canceled, setCanceled] = useState(false)
          const [busy, setBusy] = useState(false)
          const [error, setError] = useState(null)

          useEffect(() => {
            if (store === null || typeof props.load !== 'function') return
            if (board.loadedAt === 0 || Date.now() - board.loadedAt > STALE_MS) void props.load()
          }, [])

          const live = store === null ? null : (board.tasks.find(task => task.id === meta.taskId) ?? null)
          const title = live !== null && typeof live.title === 'string' ? live.title : base.title
          const status = live !== null && STATUSES.includes(live.status) ? live.status : base.status
          const priority = live !== null && PRIORITIES.includes(live.priority) ? live.priority : base.priority
          const due = live !== null
            ? (typeof live.due === 'string' && live.due.length > 0 ? live.due : null)
            : (base.due.length > 0 ? base.due : null)
          const reason = typeof meta.reason === 'string' ? meta.reason : ''
          const patch = editPatchOf(base, draft, changes)
          const patchCount = Object.keys(patch).length
          const rows = []
          const openBoard = typeof props.openBoard === 'function'
            ? h('div', { key: 'actions', className: 'tsk-card-actions' },
              h('button', { type: 'button', className: 'tsk-btn', onClick: () => props.openBoard() }, t('cardOpenBoard')))
            : null

          /**
           * Change one draft field.
           * @param next - fields to merge into the draft.
           */
          function edit(next) {
            setDraft(current => Object.assign({}, current, next))
          }

          /** Send the confirmed changes through the same task route the panel uses. */
          async function submit() {
            if (busy) return
            const nextTitle = draft.title.trim()
            if (Object.hasOwn(changes, 'title') && nextTitle.length === 0) {
              setError(t('editCardTitleRequired'))
              return
            }
            const outgoing = editPatchOf(base, draft, changes)
            if (Object.keys(outgoing).length === 0) {
              setError(t('editCardNoChanges'))
              return
            }
            if (typeof props.editFromCard !== 'function') {
              setError(t('noChannel'))
              return
            }
            setBusy(true)
            setError(null)
            try {
              const task = await props.editFromCard(meta.taskId, outgoing)
              const saved = {
                id: typeof task?.id === 'string' ? task.id : meta.taskId,
                title: typeof task?.title === 'string' ? task.title : (outgoing.title ?? title),
              }
              writeCardReceipt(receiptKey, saved)
              setReceipt(saved)
            } catch (failure) {
              setError(messageOf(failure))
            } finally {
              setBusy(false)
            }
          }

          if (receipt !== null) {
            rows.push(h('div', { key: 'state', className: 'tsk-card-state' }, [
              h('div', { key: 'title', className: 'tsk-card-state-title is-created' }, t('editCardConfirmed') + ' · ' + receipt.title),
              h('div', { key: 'detail', className: 'tsk-card-detail' }, t('editCardConfirmedHint')),
            ]))
            if (openBoard !== null) rows.push(openBoard)
            return h('div', { className: 'tsk-card' }, rows)
          }
          if (canceled) {
            rows.push(h('div', { key: 'state', className: 'tsk-card-state' }, [
              h('div', { key: 'title', className: 'tsk-card-state-title' }, t('editCardCanceled')),
              h('div', { key: 'detail', className: 'tsk-card-detail' }, t('editCardCanceledHint')),
            ]))
            return h('div', { className: 'tsk-card' }, rows)
          }

          rows.push(h('div', { key: 'head', className: 'tsk-card-head' }, [
            h('div', { key: 'title', className: 'tsk-card-title' }, t('editCardTitle')),
            h('div', { key: 'hint', className: 'tsk-card-hint' }, t('editCardHint')),
          ]))
          rows.push(h('div', { key: 'task', className: 'tsk-card-task' }, [
            h('div', { key: 'row', className: 'tsk-card-task-row' }, [
              h('span', { key: 'title', className: 'tsk-card-task-title' }, title),
              statusChip(props, status),
              priorityChip(props, priority),
              dueChip(props, { status, due }, Date.now()),
            ]),
            reason.length === 0
              ? null
              : h('div', { key: 'reason', className: 'tsk-card-reason' }, t('editCardReason') + '：' + reason),
          ]))

          /** One label, its baseline value and the editable replacement control. */
          const fieldBlock = (field, control) => h('label', { key: field, className: 'tsk-card-field' }, [
            h('span', { key: 'label', className: 'tsk-card-label' }, editFieldLabel(t, field)),
            h('div', { key: 'old', className: 'tsk-card-old' }, t('cardOld') + editOldText(t, field, base)),
            control,
          ])
          const fields = []
          if (Object.hasOwn(changes, 'title')) {
            fields.push(fieldBlock('title', h('input', {
              className: 'tsk-card-input',
              type: 'text',
              value: draft.title,
              placeholder: t('cardTitlePlaceholder'),
              'aria-label': t('cardFieldTitle'),
              onChange: event => edit({ title: event.target.value }),
            })))
          }
          const factFields = []
          if (Object.hasOwn(changes, 'status')) {
            factFields.push(fieldBlock('status', h('select', {
              className: 'tsk-card-select',
              value: draft.status,
              'aria-label': t('status'),
              onChange: event => edit({ status: event.target.value }),
            }, STATUSES.map(value => h('option', { key: value, value },
              t('status' + value.charAt(0).toUpperCase() + value.slice(1)))))))
          }
          if (Object.hasOwn(changes, 'priority')) {
            factFields.push(fieldBlock('priority', h('select', {
              className: 'tsk-card-select',
              value: draft.priority,
              'aria-label': t('priority'),
              onChange: event => edit({ priority: event.target.value }),
            }, PRIORITIES.map(value => h('option', { key: value, value },
              t('priority' + value.charAt(0).toUpperCase() + value.slice(1)))))))
          }
          if (Object.hasOwn(changes, 'due')) {
            factFields.push(fieldBlock('due', h('input', {
              className: 'tsk-card-date',
              type: 'date',
              value: draft.due,
              'aria-label': t('due'),
              onChange: event => edit({ due: event.target.value }),
            })))
          }
          if (factFields.length > 0) {
            fields.push(h('div', { key: 'facts', className: 'tsk-card-row' }, factFields))
          }
          if (Object.hasOwn(changes, 'note')) {
            fields.push(fieldBlock('note', h('textarea', {
              className: 'tsk-card-textarea',
              value: draft.note,
              placeholder: t('notePlaceholder'),
              'aria-label': t('note'),
              onChange: event => edit({ note: event.target.value }),
            })))
          }
          if (Object.hasOwn(changes, 'parentId')) {
            const parents = moveCandidates(groupTasks(board.tasks).groups, meta.taskId)
            if (draft.parentId.length > 0 && !parents.some(row => row.id === draft.parentId)) {
              const fallback = draft.parentTitle.length > 0
                ? draft.parentTitle
                : (draft.parentId === base.parentId && base.parentTitle.length > 0 ? base.parentTitle : draft.parentId)
              parents.unshift({ id: draft.parentId, title: fallback, depth: 0 })
            }
            fields.push(h('div', { key: 'parentId', className: 'tsk-card-field' }, [
              h('span', { key: 'label', className: 'tsk-card-label' }, editFieldLabel(t, 'parentId')),
              h('div', { key: 'old', className: 'tsk-card-old' }, t('cardOld') + editOldText(t, 'parentId', base)),
              h(ParentPicker, {
                key: 'picker',
                t,
                rows: parents,
                valueId: draft.parentId,
                valueTitle: draft.parentTitle,
                onPick: (id, valueTitle) => edit({ parentId: id, parentTitle: valueTitle }),
              }),
            ]))
          }
          if (fields.length === 0) {
            rows.push(h('div', { key: 'nochange', className: 'tsk-card-hint' }, t('editCardUnchanged')))
          } else {
            rows.push(h('div', { key: 'fields', className: 'tsk-card-fields' }, fields))
          }
          if (fields.length > 0 && patchCount === 0) {
            rows.push(h('div', { key: 'unchanged', className: 'tsk-card-hint' }, t('editCardUnchanged')))
          }
          if (error !== null) rows.push(h('div', { key: 'error', className: 'tsk-error' }, error))
          const titleMissing = Object.hasOwn(changes, 'title') && draft.title.trim().length === 0
          rows.push(h('div', { key: 'actions', className: 'tsk-card-actions' }, [
            h('button', {
              key: 'cancel',
              type: 'button',
              className: 'tsk-btn',
              onClick: () => setCanceled(true),
            }, t('cancel')),
            h('button', {
              key: 'confirm',
              type: 'button',
              className: 'tsk-btn is-primary',
              disabled: busy || titleMissing || patchCount === 0,
              onClick: () => { void submit() },
            }, busy ? t('editCardConfirming') : t('editCardConfirm')),
          ]))
          return h('div', { className: 'tsk-card' }, rows)
        }

        /**
         * The "confirm done" card. The agent only suggests it; the click on
         * 「标为完成」 is the write — the same PATCH the panel's circle sends.
         * @param props - the folded completion proposal, card identity and face.
         * @returns the card.
         */
        function CompleteCardView(props) {
          const meta = props.meta
          const t = props.t
          const store = props.store === undefined || props.store === null ? null : props.store
          const board = useSyncExternalStore(
            store === null ? noSubscribe : store.subscribe,
            store === null ? () => EMPTY_BOARD : store.getSnapshot,
          )
          const receiptKey = typeof props.callId === 'string' && props.callId.length > 0
            ? CARD_RECEIPT_PREFIX + props.callId
            : null
          const [receipt, setReceipt] = useState(() => readCardReceipt(receiptKey))
          const [canceled, setCanceled] = useState(false)
          const [busy, setBusy] = useState(false)
          const [error, setError] = useState(null)

          useEffect(() => {
            if (store === null || typeof props.load !== 'function') return
            if (board.loadedAt === 0 || Date.now() - board.loadedAt > STALE_MS) void props.load()
          }, [])

          const live = store === null ? null : (board.tasks.find(task => task.id === meta.taskId) ?? null)
          const title = live !== null && typeof live.title === 'string'
            ? live.title
            : (typeof meta.title === 'string' ? meta.title : '')
          const status = live !== null ? live.status : (typeof meta.status === 'string' ? meta.status : 'todo')
          const priority = live !== null ? live.priority : (typeof meta.priority === 'string' ? meta.priority : 'medium')
          const dueValue = live !== null ? live.due : meta.due
          const due = typeof dueValue === 'string' && dueValue.length > 0 ? dueValue : null
          const reason = typeof meta.reason === 'string' ? meta.reason : ''
          const rows = []
          const openBoard = typeof props.openBoard === 'function'
            ? h('div', { key: 'actions', className: 'tsk-card-actions' },
              h('button', { type: 'button', className: 'tsk-btn', onClick: () => props.openBoard() }, t('cardOpenBoard')))
            : null

          /** Send the confirmation through the same task route the panel uses. */
          async function submit() {
            if (busy) return
            setBusy(true)
            setError(null)
            try {
              const task = await props.completeFromCard(meta.taskId)
              const saved = {
                id: typeof task?.id === 'string' ? task.id : meta.taskId,
                title: typeof task?.title === 'string' ? task.title : title,
              }
              writeCardReceipt(receiptKey, saved)
              setReceipt(saved)
            } catch (failure) {
              setError(messageOf(failure))
            } finally {
              setBusy(false)
            }
          }

          if (receipt !== null) {
            rows.push(h('div', { key: 'state', className: 'tsk-card-state' }, [
              h('div', { key: 'title', className: 'tsk-card-state-title is-created' }, t('doneCardConfirmed') + ' · ' + receipt.title),
              h('div', { key: 'detail', className: 'tsk-card-detail' }, t('doneCardConfirmedHint')),
            ]))
            if (openBoard !== null) rows.push(openBoard)
            return h('div', { className: 'tsk-card' }, rows)
          }
          if (live !== null && live.status === 'done') {
            rows.push(h('div', { key: 'state', className: 'tsk-card-state' }, [
              h('div', { key: 'title', className: 'tsk-card-state-title is-created' }, t('doneCardAlreadyDone') + ' · ' + title),
              h('div', { key: 'detail', className: 'tsk-card-detail' }, t('doneCardAlreadyDoneHint')),
            ]))
            if (openBoard !== null) rows.push(openBoard)
            return h('div', { className: 'tsk-card' }, rows)
          }
          if (canceled) {
            rows.push(h('div', { key: 'state', className: 'tsk-card-state' }, [
              h('div', { key: 'title', className: 'tsk-card-state-title' }, t('doneCardCanceled')),
              h('div', { key: 'detail', className: 'tsk-card-detail' }, t('doneCardCanceledHint')),
            ]))
            return h('div', { className: 'tsk-card' }, rows)
          }

          rows.push(h('div', { key: 'head', className: 'tsk-card-head' }, [
            h('div', { key: 'title', className: 'tsk-card-title' }, t('doneCardTitle')),
            h('div', { key: 'hint', className: 'tsk-card-hint' }, t('doneCardHint')),
          ]))
          rows.push(h('div', { key: 'task', className: 'tsk-card-task' }, [
            h('div', { key: 'row', className: 'tsk-card-task-row' }, [
              h('span', { key: 'title', className: 'tsk-card-task-title' }, title),
              statusChip(props, status),
              priorityChip(props, priority),
              dueChip(props, { status, due }, Date.now()),
            ]),
            reason.length === 0
              ? null
              : h('div', { key: 'reason', className: 'tsk-card-reason' }, t('doneCardReason') + '：' + reason),
          ]))
          if (error !== null) rows.push(h('div', { key: 'error', className: 'tsk-error' }, error))
          rows.push(h('div', { key: 'actions', className: 'tsk-card-actions' }, [
            h('button', {
              key: 'cancel',
              type: 'button',
              className: 'tsk-btn',
              onClick: () => setCanceled(true),
            }, t('doneCardCancel')),
            h('button', {
              key: 'confirm',
              type: 'button',
              className: 'tsk-btn is-primary',
              disabled: busy,
              onClick: () => { void submit() },
            }, busy ? t('doneCardConfirming') : t('doneCardConfirm')),
          ]))
          return h('div', { className: 'tsk-card' }, rows)
        }

        /**
         * The end of a Turn: one card per task the assistant offered there. The
         * cards sit after the closing message, so a confirmation looks like the
         * last thing in the conversation instead of a tool-call detail.
         * @param props - turn-tail owner props plus the injected face.
         * @returns the cards, or null when this Turn offered none.
         */
        function ProposalTail(props) {
          const turn = props.turn
          const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
          const sessionTitle = sessionTitleOf(props.readSessions, sessionId)
          const data = turn === undefined || turn === null || turn.data === undefined
            || typeof turn.data.get !== 'function'
            ? undefined
            : turn.data.get(PROPOSAL_KEY)
          const proposals = data !== undefined && data !== null && Array.isArray(data.proposals)
            ? data.proposals
            : []
          const cards = proposals.filter(proposal => (
            (proposal.kind !== 'complete' && proposal.kind !== 'edit') || proposal.taskId.length > 0
          ))
          if (cards.length === 0) return null
          return h('div', { className: 'tsk-tail' }, cards.map((proposal) => {
            if (proposal.kind === 'complete') {
              return h(CompleteCardView, {
                key: proposal.callId,
                meta: proposal,
                callId: proposal.callId,
                t: props.t,
                store: props.store,
                load: props.load,
                completeFromCard: props.completeFromCard,
                openBoard: props.openBoard,
              })
            }
            if (proposal.kind === 'edit') {
              return h(EditCardView, {
                key: proposal.callId,
                meta: proposal,
                callId: proposal.callId,
                t: props.t,
                store: props.store,
                load: props.load,
                editFromCard: props.editFromCard,
                openBoard: props.openBoard,
              })
            }
            return h(TaskCardView, {
              key: proposal.callId,
              meta: proposal,
              callId: proposal.callId,
              sessionId,
              sessionTitle,
              t: props.t,
              store: props.store,
              load: props.load,
              createFromCard: props.createFromCard,
              openBoard: props.openBoard,
            })
          }))
        }

        /**
         * The sidebar-foot button that reveals the board pane.
         * @param props - slot props plus the injected face.
         * @returns the button.
         */
        function OpenButton(props) {
          const state = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
          const open = state.tasks.filter(task => task.status !== 'done').length
          const wide = props.wide === true
          return h('button', {
            type: 'button',
            className: 'tsk-footer',
            title: props.t('title'),
            'aria-label': props.t('title'),
            onClick: openBoard,
          }, [
            h('span', { key: 'icon', className: 'tsk-footer-icon' },
              h(BoardGlyph, { size: 15 }),
              open > 0 && !wide
                ? h('span', { key: 'badge', className: 'tsk-count-badge' }, open > 99 ? '99+' : String(open))
                : null),
            wide ? h('span', { key: 'label' }, props.t('title')) : null,
          ])
        }

        /**
         * The chip text of the board tab.
         * @param props - slot props plus the injected face.
         * @returns the title span.
         */
        function BoardTabTitle(props) {
          const state = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
          const open = state.tasks.filter(task => task.status !== 'done').length
          return h('span', null, props.t('tab') + (open > 0 ? ' · ' + open : ''))
        }

        /**
         * The selection menu: copy the passage, or nest it under a task this
         * conversation is already on. The passage travels with the stored
         * selection, so acting on the menu cannot lose it.
         * @param props - the captured `selection` plus the injected face.
         * @returns the menu.
         */
        function SelectionPanel(props) {
          const t = props.t
          const state = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
          const selection = props.selection
          const text = selection.text
          const [busy, setBusy] = useState(false)
          const [reply, setReply] = useState(null)
          const linked = tasksForSession(state.tasks, selection.sessionId)

          useEffect(() => {
            // A finished action closes the menu on its own; a failure stays open
            // so the same passage can be tried again.
            if (reply === null || reply.ok !== true) return undefined
            const timer = setTimeout(() => { props.closeSelection() }, 1600)
            return () => clearTimeout(timer)
          }, [reply])

          const copy = () => {
            const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
            if (clipboard === undefined || clipboard === null || typeof clipboard.writeText !== 'function') {
              setReply({ ok: false, text: t('selectionCopyFailed'), detail: '' })
              return
            }
            void Promise.resolve(clipboard.writeText(text)).then(
              () => { setReply({ ok: true, text: t('selectionCopied'), detail: '' }) },
              () => { setReply({ ok: false, text: t('selectionCopyFailed'), detail: '' }) },
            )
          }

          const addUnder = (task) => {
            if (busy) return
            setBusy(true)
            setReply(null)
            props.createSelectionSubtask({ sessionId: selection.sessionId, parentId: task.id, text }).then(
              () => {
                setBusy(false)
                setReply({ ok: true, text: t('selectionAdded'), detail: task.title })
              },
              error => {
                setBusy(false)
                setReply({ ok: false, text: messageOf(error), detail: '' })
              },
            )
          }

          const replyBlock = reply === null ? null : h('div', {
            key: 'reply',
            className: 'tsk-sel-reply' + (reply.ok === true ? '' : ' is-failure'),
            role: 'status',
            'aria-live': 'polite',
          }, [
            h('span', { key: 'text' }, reply.text),
            reply.detail.length === 0
              ? null
              : h('span', { key: 'detail', className: 'tsk-sel-reply-detail' }, reply.detail),
          ])

          const menu = [h('button', {
            key: 'copy',
            type: 'button',
            className: 'tsk-sel-row',
            autoFocus: true,
            disabled: busy,
            onClick: copy,
          }, h('span', { className: 'tsk-sel-name' }, t('selectionCopy')))]
          if (busy) {
            menu.push(h('div', { key: 'busy', className: 'tsk-sel-note' }, t('selectionBusy')))
          } else if (state.loadedAt === 0) {
            // The gesture opened before the board had ever been read; the answer
            // arrives with the read and the rows take its place.
            menu.push(h('div', { key: 'reading', className: 'tsk-sel-note' }, t('selectionReading')))
          } else if (linked.length === 1) {
            menu.push(h('div', { key: 'sep', className: 'tsk-sel-sep' }))
            menu.push(h('button', {
              key: 'add',
              type: 'button',
              className: 'tsk-sel-row is-stacked',
              onClick: () => addUnder(linked[0]),
            }, [
              h('span', { key: 'label', className: 'tsk-sel-name' }, t('selectionAdd')),
              h('span', { key: 'task', className: 'tsk-sel-sub' }, linked[0].title),
            ]))
          } else if (linked.length > 1) {
            // Two or more tasks hold this conversation, so the one to nest under
            // is the user's call, not the first row's. The menu lists a short
            // page of them and hands the rest to the board instead of growing a
            // scrollbar of its own.
            menu.push(h('div', { key: 'sep', className: 'tsk-sel-sep' }))
            menu.push(h('div', { key: 'head', className: 'tsk-sel-note' }, t('selectionPick')))
            menu.push(h('div', { key: 'list', className: 'tsk-sel-list' }, linked.slice(0, SELECTION_ROWS).map(task => h('button', {
              key: task.id,
              type: 'button',
              className: 'tsk-sel-row' + (task.status === 'done' ? ' is-done' : ''),
              onClick: () => addUnder(task),
            }, h('span', { className: 'tsk-sel-name' }, task.title)))))
            if (linked.length > SELECTION_ROWS) {
              menu.push(h('button', {
                key: 'more',
                type: 'button',
                className: 'tsk-sel-row',
                onClick: () => {
                  props.closeSelection()
                  props.openBoard()
                },
              }, h('span', { className: 'tsk-sel-name' }, t('selectionMore'))))
            }
          } else {
            // The conversation lost its last task while the panel was open: say
            // so rather than leaving a menu with one unrelated row.
            menu.push(h('div', { key: 'none', className: 'tsk-sel-note' }, t('linkedTasksEmpty')))
          }

          return h('div', {
            className: 'tsk-sel',
            role: 'group',
            'aria-label': t('selectionMenuLabel'),
            'data-tsk-selection': 'true',
            style: props.style,
            // Without this the click clears the browser selection before the Host
            // answers, and the passage would be gone by the time it is stored.
            onPointerDown: event => event.preventDefault(),
          }, reply === null ? menu : reply.ok === true ? [replyBlock] : [replyBlock].concat(menu))
        }

        /**
         * Frame-level host of the selection menu: it places the menu at the
         * pointer, keeps it inside the window and owns dismissal. It draws no
         * backdrop — a full-viewport box laid over the whole app is exactly the
         * kind of thing that leaves stray scrollbars behind once it is gone.
         * @param props - injected face.
         * @returns the menu, or null while nothing is selected.
         */
        function SelectionOverlay(props) {
          const state = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
          const selection = state.selection
          const open = selection !== null

          useEffect(() => {
            if (!open) return undefined
            // Esc, a click anywhere else, or a scroll leaves the menu. A click
            // inside it is the menu's own business.
            const onPointer = (event) => {
              if (typeof event.target.closest !== 'function') return
              if (event.target.closest('[data-tsk-selection]') !== null) return
              props.closeSelection()
            }
            const onKey = (event) => { if (event.key === 'Escape') props.closeSelection() }
            const onScroll = () => { props.closeSelection() }
            document.addEventListener('pointerdown', onPointer, true)
            window.addEventListener('keydown', onKey)
            document.addEventListener('scroll', onScroll, true)
            return () => {
              document.removeEventListener('pointerdown', onPointer, true)
              window.removeEventListener('keydown', onKey)
              document.removeEventListener('scroll', onScroll, true)
            }
          }, [open])

          if (selection === null) return null
          return h(SelectionPanel, Object.assign({
            // Fresh identity per opening, so the menu starts empty again.
            key: selection.at,
            selection,
            style: menuPlace({ x: selection.x, y: selection.y }),
          }, props))
        }

        /**
         * The conversation-header chip: how many tasks hold the conversation the
         * main area is showing. It reads the same board snapshot as the pane, so
         * linking from a row shows up here at once.
         * @param props - slot props (a Session scope adds `sessionId`) plus the injected face.
         * @returns the chip, or null when this conversation is on no task.
         */
        function LinkedTasksChip(props) {
          const state = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
          const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''

          useEffect(() => {
            const current = props.store.getSnapshot()
            // A popover belongs to the conversation that opened it; switching
            // conversations must not leave a list behind for the old one.
            if (current.peek !== null && current.peek.sessionId !== sessionId) props.closePeek()
            // Only the first read of the page: an open board refreshes itself on
            // its own remount, and one conversation switch must not cost two
            // reads.
            if (current.loadedAt === 0) void props.load()
          }, [sessionId])

          if (sessionId.length === 0) return null
          // Nothing is claimed until the board has actually been read: an empty
          // chip would say "no tasks" before the answer is known.
          if (state.loadedAt === 0) return null
          const linked = tasksForSession(state.tasks, sessionId)
          if (linked.length === 0) return null

          const open = state.peek !== null && state.peek.sessionId === sessionId
          const label = linkedTasksLabel(props.t, linked)
          const titles = linked.slice(0, 3).map(task => task.title).join(' / ')
          return h('button', {
            type: 'button',
            className: 'tsk-head-chip',
            title: label + '\n' + titles + '\n' + props.t('linkedTasksHint'),
            'aria-label': label,
            'aria-haspopup': 'dialog',
            'aria-expanded': open,
            'data-tsk-head-chip': 'true',
            onClick: (event) => {
              if (open) props.closePeek()
              else props.openPeek(sessionId, event)
            },
          }, [
            h('span', { key: 'icon', className: 'tsk-head-chip-icon' }, h(BoardGlyph, { size: 13 })),
            h('span', { key: 'count', className: 'tsk-head-chip-count' }, String(linked.length)),
          ])
        }

        /**
         * The popover behind the header chip: the tasks that hold one
         * conversation, each a step away from its detail. It draws at frame
         * level because the header clips its own overflow.
         * @param props - injected face.
         * @param state - board state; `peek` carries the anchor.
         * @returns the popover layer.
         */
        function renderLinkedTasksPeek(props, state) {
          const peek = state.peek
          const linked = tasksForSession(state.tasks, peek.sessionId)
          const now = Date.now()
          return h('div', {
            key: 'peek-layer',
            className: 'tsk-peek-layer',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) props.closePeek()
            },
          }, [
            h('div', {
              key: 'peek',
              className: 'tsk-peek',
              role: 'dialog',
              'aria-label': linkedTasksLabel(props.t, linked),
              style: { top: peek.top + 'px', right: peek.right + 'px' },
              onMouseDown: (event) => event.stopPropagation(),
            }, [
              h('div', { key: 'head', className: 'tsk-peek-head' }, [
                h('h3', { key: 'title', className: 'tsk-peek-title' }, props.t('linkedTasksPeekTitle')),
                h('span', { key: 'count', className: 'tsk-peek-count' }, String(linked.length)),
                h('button', {
                  key: 'close', type: 'button', className: 'tsk-icon-btn',
                  title: props.t('close'), 'aria-label': props.t('close'),
                  onClick: () => props.closePeek(),
                }, h(CloseGlyph)),
              ]),
              linked.length === 0
                ? h('div', { key: 'empty', className: 'tsk-peek-empty' }, [
                  h('div', { key: 'line' }, props.t('linkedTasksEmpty')),
                  h('div', { key: 'hint' }, props.t('linkedTasksEmptyHint')),
                ])
                : h('div', { key: 'list', className: 'tsk-peek-list' }, linked.map((task, index) => h('button', {
                  key: task.id,
                  type: 'button',
                  className: 'tsk-peek-row' + (task.status === 'done' ? ' is-done' : ''),
                  // The list takes the focus like the detail dialog does, so a
                  // keyboard open lands on the first task instead of the header.
                  autoFocus: index === 0,
                  title: (task.note === '' ? task.title : task.title + ' — ' + task.note)
                    + '\n' + props.t('openDetail'),
                  onClick: () => props.openTaskFromPeek(task),
                }, [
                  h('span', { key: 'dot', className: 'tsk-peek-dot is-' + task.status }),
                  h('span', { key: 'name', className: 'tsk-peek-name' }, task.title),
                  statusChip(props, task.status),
                  priorityChip(props, task.priority),
                  dueChip(props, task, now),
                ]))),
              h('div', { key: 'foot', className: 'tsk-peek-foot' }, [
                h('button', {
                  key: 'board', type: 'button', className: 'tsk-btn',
                  onClick: () => { props.closePeek(); props.openBoard() },
                }, props.t('cardOpenBoard')),
              ]),
            ]),
          ])
        }

        /**
         * Draw one modal surface at frame level: mask, titled panel, scrolling
         * body and footer. Esc, the close button and a click on the mask all
         * close it, and the panel stops its own clicks from counting as mask
         * clicks.
         * @param props - injected face.
         * @param options - title, subtitle, body nodes, footer nodes and width.
         * @returns the overlay element.
         */
        function dialogSurface(props, options) {
          return h('div', {
            key: 'layer',
            className: 'tsk-dialog-layer',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) props.closeDialog()
            },
          }, [
            h('div', { key: 'mask', className: 'tsk-dialog-mask', 'aria-hidden': 'true' }),
            h('div', {
              key: 'dialog',
              className: 'tsk-dialog' + (options.narrow === true ? ' is-narrow' : ''),
              role: 'dialog',
              'aria-modal': 'true',
              'aria-labelledby': DIALOG_TITLE_ID,
              onMouseDown: (event) => event.stopPropagation(),
              // Keep Tab inside the dialog: the mask blocks the pointer, and
              // focus must not walk into the page behind it.
              onKeyDown: (event) => {
                if (event.key !== 'Tab') return
                const items = Array.prototype.filter.call(
                  event.currentTarget.querySelectorAll('button, input, select, textarea, a[href]'),
                  node => node.disabled !== true,
                )
                if (items.length === 0) return
                if (event.shiftKey && document.activeElement === items[0]) {
                  event.preventDefault()
                  items[items.length - 1].focus()
                } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
                  event.preventDefault()
                  items[0].focus()
                }
              },
            }, [
              h('div', { key: 'head', className: 'tsk-dialog-head' }, [
                h('div', { key: 'main', className: 'tsk-dialog-head-main' }, [
                  h('h2', { key: 'title', className: 'tsk-dialog-title', id: DIALOG_TITLE_ID }, options.title),
                  options.subtitle === undefined
                    ? null
                    : h('span', { key: 'sub', className: 'tsk-dialog-sub', title: options.subtitle }, options.subtitle),
                ]),
                h('button', {
                  key: 'close', type: 'button', className: 'tsk-icon-btn',
                  title: props.t('close'), 'aria-label': props.t('close'),
                  onClick: () => props.closeDialog(),
                }, h(CloseGlyph)),
              ]),
              h('div', { key: 'body', className: 'tsk-dialog-body' }, options.body),
              h('div', { key: 'foot', className: 'tsk-dialog-foot' }, options.foot),
            ]),
          ])
        }

        /**
         * The modal layer. The task detail and the move picker both render here,
         * outside the pane, so opening either never widens or scrolls the rows
         * around it and the rest of the board stays exactly where it was.
         * @param props - slot props plus the injected face.
         * @returns the open dialog, or null when none is open.
         */
        function DialogLayer(props) {
          const state = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
          const { rows: sessions } = useSessionMirror(props)
          const statuses = useSessionStatuses(props)
          const workspaces = useWorkspaces(props)
          const detail = state.editing !== null && state.editingId !== null
          const moving = !detail && state.moveId !== null
          const peeking = !detail && !moving && state.peek !== null && state.peek !== undefined

          useEffect(() => {
            if (!detail && !moving && !peeking) return undefined
            const onKeyDown = (event) => {
              if (event.key !== 'Escape') return
              if (detail || moving) props.closeDialog()
              else props.closePeek()
            }
            window.addEventListener('keydown', onKeyDown)
            return () => window.removeEventListener('keydown', onKeyDown)
          }, [detail, moving, peeking])

          if (detail) return renderDetailDialog(props, state, sessions, workspaces, statuses)
          if (moving) return renderMoveDialog(props, state)
          if (peeking) return renderLinkedTasksPeek(props, state)
          return null
        }

        /**
         * Render the detail dialog of the task being edited.
         * @param props - injected face.
         * @param state - board state.
         * @param sessions - assignable Sessions.
         * @param workspaces - Workspaces offered by the new-Session form.
         * @param statuses - Session status by id, for the assignee dots.
         * @returns the dialog element.
         */
        function renderDetailDialog(props, state, sessions, workspaces, statuses) {
          const form = state.editing
          const task = state.tasks.find(row => row.id === form.id)
          const counts = childCounts(groupTasks(state.tasks).groups, form.id)
          const assigned = form.assignees.map((id) => {
            const found = sessions.find(session => session.id === id)
            const missing = found === undefined
            return {
              id,
              title: missing ? id : found.title,
              missing,
              mode: sessionMode(statuses.get(id), missing),
            }
          })
          const meta = []
          if (task !== undefined && typeof task.updatedAt === 'number' && task.updatedAt > 0) {
            meta.push(props.t('updated') + ' ' + clock(task.updatedAt))
          }
          if (counts.total > 0) meta.push(counts.done + '/' + counts.total)

          const body = [h('div', { key: 'form', className: 'tsk-form' }, [
            h('input', {
              key: 'title',
              className: 'tsk-input',
              value: form.title,
              placeholder: props.t('newTask'),
              'aria-label': props.t('newTask'),
              autoFocus: true,
              onChange: event => props.setForm({ title: event.target.value }),
            }),
            h('div', { key: 'grid', className: 'tsk-form-grid' }, [
              field(props, 'status', h('select', {
                key: 'status', className: 'tsk-select', value: form.status,
                onChange: event => props.setForm({ status: event.target.value }),
              }, STATUSES.map(status => h('option', { key: status, value: status }, props.t('status' + status.charAt(0).toUpperCase() + status.slice(1)))))),
              field(props, 'priority', h('select', {
                key: 'priority', className: 'tsk-select', value: form.priority,
                onChange: event => props.setForm({ priority: event.target.value }),
              }, PRIORITIES.map(priority => h('option', { key: priority, value: priority }, props.t('priority' + priority.charAt(0).toUpperCase() + priority.slice(1)))))),
              field(props, 'due', h('input', {
                key: 'due', className: 'tsk-date', type: 'date', value: form.due === null ? '' : form.due,
                onChange: event => props.setForm({ due: event.target.value === '' ? null : event.target.value }),
              })),
            ]),
            h('div', { key: 'assignees', className: 'tsk-field' }, [
              h('span', { key: 'label', className: 'tsk-field-label' }, props.t('assignees')),
              h('div', { key: 'rows', className: 'tsk-assignee-rows' },
                assigned.length === 0
                  ? h('div', { key: 'none', className: 'tsk-assignee-empty' }, props.t('assigneesNone'))
                  : assigned.map(session => h('div', { key: session.id, className: 'tsk-assignee-row' }, [
                    ...statusDot(props, session.mode),
                    h('span', {
                      key: 'title',
                      className: 'tsk-assignee-name',
                      title: session.missing ? session.id : session.title,
                    }, session.title),
                    session.missing
                      ? null
                      : h('button', {
                        key: 'open', type: 'button', className: 'tsk-link',
                        onClick: () => props.openSession(session.id),
                      }, props.t('openSession')),
                    h('button', {
                      key: 'remove', type: 'button', className: 'tsk-link',
                      onClick: () => props.toggleAssignee(session.id),
                    }, props.t('unassign')),
                  ]))),
              h('div', { key: 'pickRow', className: 'tsk-assignees' }, [
                h('button', {
                  key: 'pick', type: 'button', className: 'tsk-link',
                  onClick: () => props.togglePicker(form.id),
                }, props.t('pickSessions')),
                h('button', {
                  key: 'new', type: 'button', className: 'tsk-link',
                  title: props.t('newSessionHint'),
                  'aria-expanded': state.newSessionFor === form.id,
                  disabled: state.creating === true,
                  onClick: () => props.startNewSession(form.id),
                }, '+ ' + props.t('newSession')),
              ]),
              state.pickerId === form.id ? renderPicker(props, state, sessions, form) : null,
              state.newSessionFor === form.id ? renderNewSession(props, state, workspaces) : null,
            ]),
            h('textarea', {
              key: 'note',
              className: 'tsk-textarea',
              value: form.note,
              placeholder: props.t('notePlaceholder'),
              'aria-label': props.t('note'),
              onChange: event => props.setForm({ note: event.target.value }),
            }),
          ])]
          if (state.error !== null) {
            body.unshift(h('div', { key: 'error', className: 'tsk-error' }, String(state.error)))
          }

          return dialogSurface(props, {
            title: props.t('detailTitle'),
            subtitle: props.t('dialogHint'),
            body,
            foot: [
              h('span', { key: 'meta', className: 'tsk-dialog-meta' }, meta.join(' · ')),
              h('button', {
                key: 'cancel', type: 'button', className: 'tsk-btn', onClick: props.cancelEdit,
              }, props.t('cancel')),
              h('button', {
                key: 'save', type: 'button', className: 'tsk-btn is-primary',
                disabled: state.busy || form.title.trim().length === 0,
                onClick: () => void props.saveEdit(),
              }, state.busy ? props.t('saving') : props.t('save')),
            ],
          })
        }

        /**
         * Render the move picker as a dialog: search, the top level, then every
         * task the subtree may move under.
         * @param props - injected face.
         * @param state - board state.
         * @returns the dialog element, or null when the task is gone.
         */
        function renderMoveDialog(props, state) {
          const task = state.tasks.find(row => row.id === state.moveId)
          if (task === undefined) return null
          const groups = groupTasks(state.tasks).groups
          const query = state.moveQuery.trim().toLowerCase()
          const rows = moveCandidates(groups, task.id)
            .filter(row => query.length === 0 || row.title.toLowerCase().indexOf(query) >= 0)
          const body = [
            h('input', {
              key: 'search',
              className: 'tsk-input',
              value: state.moveQuery,
              placeholder: props.t('moveSearch'),
              'aria-label': props.t('moveSearch'),
              autoFocus: true,
              onChange: event => props.store.set({ moveQuery: event.target.value }),
            }),
            h('div', { key: 'rows', className: 'tsk-move-list' }, [
              h('button', {
                key: 'top', type: 'button', className: 'tsk-picker-row',
                onClick: () => void props.submitMove(task.id, null),
              }, h('span', { key: 'title' }, props.t('moveTop'))),
              rows.length === 0
                ? h('div', { key: 'none', className: 'tsk-state' }, props.t('noMoveTarget'))
                : null,
              ...rows.map(row => h('button', {
                key: row.id,
                type: 'button',
                className: 'tsk-picker-row',
                style: { paddingLeft: (5 + Math.min(row.depth, MAX_INDENT) * 10) + 'px' },
                onClick: () => void props.submitMove(task.id, row.id),
              }, h('span', { key: 'title', title: row.title }, row.title))),
            ]),
          ]
          if (state.error !== null) {
            body.unshift(h('div', { key: 'error', className: 'tsk-error' }, String(state.error)))
          }
          return dialogSurface(props, {
            title: props.t('moveTitle'),
            subtitle: task.title,
            narrow: true,
            body,
            foot: [
              h('span', { key: 'meta', className: 'tsk-dialog-meta' }, props.t('moveTo')),
              h('button', {
                key: 'cancel', type: 'button', className: 'tsk-btn', onClick: props.cancelMove,
              }, props.t('cancel')),
            ],
          })
        }

        /**
         * The board pane shown in the right sidebar.
         * @param props - slot props plus the injected face.
         * @returns the pane.
         */
        function BoardPane(props) {
          const state = useSyncExternalStore(props.store.subscribe, props.store.getSnapshot)
          const { rows: sessions, current } = useSessionMirror(props)
          const statuses = useSessionStatuses(props)
          const scrollRef = useRef(null)
          // The right column owns one tab body per Session, so this component is
          // replaced whenever the conversation changes. The list scroll offset
          // is therefore kept outside it and handed back to the new DOM node.
          useEffect(() => props.bindPaneScroll(scrollRef.current), [])
          // Rows can arrive after the first pass (a fresh page load), and an
          // empty list clamps the offset to the top. Only that clamped, top
          // container needs the offset again: one the reader has already moved
          // is where they want it.
          useEffect(() => {
            const node = scrollRef.current
            if (node === null || node === undefined) return
            if (typeof node.scrollTop !== 'number') return
            if (node.scrollTop > 0 || listScrollTop <= 0) return
            node.scrollTop = listScrollTop
          }, [state.tasks.length])
          useEffect(() => {
            const current = props.store.getSnapshot()
            if (current.loadedAt === 0 || Date.now() - current.loadedAt > STALE_MS) void props.load()
          }, [])
          // A subtask draft is transient: Esc, or a click anywhere outside it
          // and outside the + that opened it, closes it, so it never stays open
          // once the user has moved on.
          useEffect(() => {
            if (state.draftParentId === null) return undefined
            const within = (target, selector) => target !== null
              && typeof target === 'object'
              && typeof target.closest === 'function'
              && target.closest(selector) !== null
            const closeOnOutsideClick = (event) => {
              if (within(event.target, '[data-tsk-draft]')) return
              if (within(event.target, '[data-tsk-add-subtask]')) return
              props.cancelSubtask()
            }
            const closeOnEscape = (event) => {
              if (event.key === 'Escape') props.cancelSubtask()
            }
            window.addEventListener('mousedown', closeOnOutsideClick)
            window.addEventListener('keydown', closeOnEscape)
            return () => {
              window.removeEventListener('mousedown', closeOnOutsideClick)
              window.removeEventListener('keydown', closeOnEscape)
            }
          }, [state.draftParentId])

          const now = Date.now()
          const { groups, ids } = groupTasks(state.tasks)
          const keep = visibleIds(state.tasks, state)
          const roots = (groups.get('') ?? []).filter(task => keep.has(task.id))
          const openCount = state.tasks.filter(task => task.status !== 'done').length
          /** Everything a row needs that is identical across the whole pass. */
          const context = { props, state, groups, ids, sessions, statuses, now, current }

          return h('div', { className: 'tsk-pane' }, [
            h('div', { key: 'head', className: 'tsk-head' }, [
              h('div', { key: 'main', className: 'tsk-head-main' }, [
                h('h2', { key: 'title', className: 'tsk-title' }, props.t('title')),
                h('span', { key: 'sub', className: 'tsk-sub' },
                  props.t('openCount') + ' ' + openCount + ' / ' + state.tasks.length + ' ' + props.t('tasksCount')),
              ]),
              h('button', {
                key: 'auto', type: 'button', className: 'tsk-icon-btn',
                'aria-pressed': state.autoOpen,
                title: props.t(state.autoOpen ? 'autoOpenOnHint' : 'autoOpenOffHint'),
                'aria-label': props.t('autoOpen'),
                onClick: () => props.toggleAutoOpen(),
              }, h(PinGlyph)),
              h('button', {
                key: 'refresh', type: 'button', className: 'tsk-icon-btn',
                title: props.t('refresh'), 'aria-label': props.t('refresh'),
                onClick: () => props.load(),
              }, h(RefreshGlyph)),
            ]),
            h('div', { key: 'quick', className: 'tsk-quick' }, [
              h('input', {
                key: 'input',
                className: 'tsk-input',
                value: state.newTitle,
                placeholder: props.t('newTask'),
                'aria-label': props.t('newTask'),
                onChange: event => props.store.set({ newTitle: event.target.value }),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') void props.submitNewTask()
                },
              }),
              h('button', {
                key: 'add', type: 'button', className: 'tsk-btn is-primary',
                disabled: state.newTitle.trim().length === 0 || state.busy,
                onClick: () => void props.submitNewTask(),
              }, props.t('add')),
            ]),
            h('div', { key: 'toolbar', className: 'tsk-toolbar' }, [
              h('div', { key: 'seg', className: 'tsk-seg' }, ['all', 'open', 'done'].map(filter => h('button', {
                key: filter,
                type: 'button',
                'aria-pressed': state.filter === filter,
                onClick: () => props.store.set({ filter }),
              }, props.t(filter === 'all' ? 'filterAll' : (filter === 'open' ? 'filterOpen' : 'filterDone'))))),
              h('input', {
                key: 'search',
                className: 'tsk-search',
                value: state.query,
                placeholder: props.t('search'),
                'aria-label': props.t('search'),
                onChange: event => props.store.set({ query: event.target.value }),
              }),
            ]),
            state.error !== null
              ? h('div', { key: 'error', className: 'tsk-error' }, String(state.error))
              : null,
            h('div', { key: 'body', className: 'tsk-body', ref: scrollRef }, [
              state.status === 'loading' && state.tasks.length === 0
                ? h('div', { key: 'loading', className: 'tsk-state' }, props.t('loading'))
                : null,
              state.status === 'error' && state.tasks.length === 0
                ? h('div', { key: 'failed', className: 'tsk-state is-error' }, [
                  h('div', { key: 'title', className: 'tsk-state-title' }, props.t('error')),
                  h('div', { key: 'detail' }, String(state.error || '')),
                  h('button', {
                    key: 'retry', type: 'button', className: 'tsk-link', onClick: () => props.load(),
                  }, props.t('retry')),
                ])
                : null,
              state.tasks.length === 0 && state.status === 'ready'
                ? h('div', { key: 'empty', className: 'tsk-state' }, [
                  h('div', { key: 'title', className: 'tsk-state-title' }, props.t('empty')),
                  h('div', { key: 'hint' }, props.t('emptyHint')),
                ])
                : null,
              roots.length === 0 && state.tasks.length > 0 && state.status === 'ready'
                ? h('div', { key: 'nomatch', className: 'tsk-state' }, props.t('noMatch'))
                : null,
              ...roots.map(task => renderNode(context, task, 0)),
            ]),
            h('div', { key: 'foot', className: 'tsk-foot' }, [
              h('span', { key: 'counts' },
                state.tasks.length + ' ' + props.t('tasksCount')
                + (state.loadedAt > 0 ? ' · ' + props.t('updated') + ' ' + clock(state.loadedAt) : '')
                + ' · v' + VERSION),
              state.busy
                ? h('span', { key: 'busy' }, props.t('saving'))
                : h('button', {
                  key: 'retry', type: 'button', className: 'tsk-link', onClick: () => props.load(),
                }, props.t('refresh')),
            ]),
          ])
        }

        /**
         * The row action that puts the open conversation on one task. It has
         * three states rather than three controls: a button while there is
         * something to link, the same slot spent on a quiet label once this task
         * already holds that conversation, and a disabled button when the main
         * area shows nothing the board may hold.
         * @param props - pane props, for the localized copy.
         * @param task - task the action belongs to.
         * @param current - the conversation the main area shows, when linkable.
         * @param busy - whether another board mutation is already running.
         * @returns the action element.
         */
        function linkAction(props, task, current, busy) {
          const linked = current !== null
            && Array.isArray(task.assignees)
            && task.assignees.indexOf(current.id) >= 0
          if (linked) {
            return h('span', {
              key: 'linked',
              className: 'tsk-action is-linked',
              title: props.t('linkedCurrentHint'),
            }, props.t('linkedCurrent'))
          }
          if (current === null) {
            return h('button', {
              key: 'link',
              type: 'button',
              className: 'tsk-action',
              title: props.t('linkCurrentUnavailable'),
              'aria-label': props.t('linkCurrent'),
              disabled: true,
            }, props.t('linkCurrent'))
          }
          return h('button', {
            key: 'link',
            type: 'button',
            className: 'tsk-action',
            title: props.t('linkCurrentHint'),
            'aria-label': props.t('linkCurrent'),
            disabled: busy,
            onClick: () => void props.linkCurrentSession(task.id, current.id),
          }, props.t('linkCurrent'))
        }

        /**
         * Render one task row, its draft row and its subtree. The row stays one
         * line: the detail and the move picker open as dialogs outside the pane.
         * @param context - board render context shared by every row of a pass.
         * @param task - task to render.
         * @param depth - nesting depth.
         * @returns the node element.
         */
        function renderNode(context, task, depth) {
          const { props, state, groups, ids, now, current } = context
          const children = (groups.get(task.id) ?? []).filter(child => ids.has(child.id))
          const counts = childCounts(groups, task.id)
          const expanded = state.collapsed.indexOf(task.id) < 0
          const done = task.status === 'done'
          const editing = state.editingId === task.id
          const indentation = 2 + Math.min(depth, MAX_INDENT) * 10
          const visibleChildren = expanded
            ? children.map(child => renderNode(context, child, depth + 1))
            : []

          return h('div', { key: task.id, className: 'tsk-node' }, [
            h('div', {
              key: 'row',
              className: 'tsk-row' + (done ? ' is-done' : '') + (editing ? ' is-editing' : ''),
              style: { paddingLeft: indentation + 'px' },
            }, [
              counts.total > 0
                ? h('button', {
                  key: 'twist', type: 'button', className: 'tsk-twist',
                  title: props.t(expanded ? 'collapse' : 'expand'),
                  'aria-label': props.t(expanded ? 'collapse' : 'expand'),
                  'aria-expanded': expanded,
                  onClick: () => props.toggleExpanded(task.id),
                }, h(ChevronGlyph, { open: expanded }))
                : h('span', { key: 'twist', className: 'tsk-twist is-empty' }),
              h('button', {
                key: 'check',
                type: 'button',
                className: 'tsk-check' + (done ? ' is-done' : ''),
                title: props.t(done ? 'markTodo' : 'markDone'),
                'aria-label': props.t(done ? 'markTodo' : 'markDone'),
                disabled: state.busy,
                onClick: () => void props.complete(task),
              }, done ? h(CheckGlyph) : null),
              h('button', {
                key: 'label', type: 'button', className: 'tsk-label',
                title: (task.note === '' ? task.title : (task.title + ' — ' + task.note))
                  + '\n' + props.t('openDetail'),
                'aria-haspopup': 'dialog',
                onClick: () => props.toggleEdit(task),
              }, task.title),
              current !== null
                && Array.isArray(task.assignees)
                && task.assignees.indexOf(current.id) >= 0
                ? h('span', {
                  key: 'here',
                  className: 'tsk-chip is-here',
                  title: props.t('currentBadgeHint'),
                }, props.t('currentBadge'))
                : null,
              done ? null : statusChip(props, task.status),
              priorityChip(props, task.priority),
              dueChip(props, task, now),
              counts.total > 0
                ? h('span', { key: 'progress', className: 'tsk-progress' }, counts.done + '/' + counts.total)
                : null,
              h('div', { key: 'actions', className: 'tsk-actions' }, [
                h('button', {
                  key: 'add', type: 'button', className: 'tsk-action',
                  title: props.t('addSubtask'), 'aria-label': props.t('addSubtask'),
                  'aria-expanded': state.draftParentId === task.id,
                  'data-tsk-add-subtask': 'true',
                  onClick: () => props.startSubtask(task.id),
                }, h(PlusGlyph)),
                h('button', {
                  key: 'move', type: 'button', className: 'tsk-action',
                  title: props.t('move'), 'aria-label': props.t('move'),
                  'aria-haspopup': 'dialog',
                  onClick: () => props.startMove(task),
                }, props.t('move')),
                h('button', {
                  key: 'edit', type: 'button', className: 'tsk-action',
                  title: props.t('edit'), 'aria-label': props.t('edit'),
                  onClick: () => props.toggleEdit(task),
                }, props.t('edit')),
                linkAction(props, task, current, state.busy),
                state.confirmId === task.id
                  ? h('button', {
                    key: 'confirm', type: 'button', className: 'tsk-action is-danger',
                    disabled: state.busy,
                    onClick: () => void props.remove(task.id),
                  }, props.t('confirmDelete'))
                  : h('button', {
                    key: 'delete', type: 'button', className: 'tsk-action',
                    title: counts.total > 0 ? props.t('removeSubtree') : props.t('delete'),
                    'aria-label': props.t('delete'),
                    onClick: () => props.store.set({ confirmId: task.id }),
                  }, props.t('delete')),
              ]),
            ]),
            assigneeLines(context, task, indentation),
            state.draftParentId === task.id
              ? h('div', {
                key: 'draft',
                className: 'tsk-quick',
                'data-tsk-draft': 'true',
                style: { paddingLeft: (indentation + 20) + 'px' },
                onKeyDown: (event) => {
                  if (event.key === 'Escape') props.cancelSubtask()
                },
              }, [
                h('input', {
                  key: 'input',
                  className: 'tsk-input',
                  value: state.draftTitle,
                  placeholder: props.t('subtaskPlaceholder'),
                  'aria-label': props.t('subtaskPlaceholder'),
                  autoFocus: true,
                  onChange: event => props.store.set({ draftTitle: event.target.value }),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') void props.submitSubtask()
                  },
                }),
                h('button', {
                  key: 'add', type: 'button', className: 'tsk-btn is-primary',
                  disabled: state.draftTitle.trim().length === 0 || state.busy,
                  onClick: () => void props.submitSubtask(),
                }, props.t('add')),
                h('button', {
                  key: 'cancel', type: 'button', className: 'tsk-icon-btn',
                  title: props.t('cancelSubtask'), 'aria-label': props.t('cancelSubtask'),
                  onClick: () => props.cancelSubtask(),
                }, h(CloseGlyph)),
              ])
              : null,
            visibleChildren.length > 0 ? visibleChildren : null,
          ])
        }

        /**
         * What one assignee's dot says. A Session the user can see running is
         * busy; one that finished while another conversation had the main area
         * stays marked until that conversation is opened again.
         * @param status - the Session's published status, when the shell knows it.
         * @param missing - the Session is no longer listed, so nothing is known.
         * @returns one of `SESSION_MODE_LABEL`'s keys.
         */
        function sessionMode(status, missing) {
          if (missing) return 'missing'
          if (status === undefined || status === null) return 'idle'
          if (status.running === true) return 'running'
          if (status.completionUnread === true) return 'finished'
          return 'idle'
        }

        /**
         * Render one Session's status dot plus the state named for screen
         * readers, since the dot itself carries no colour-independent text.
         * @param props - pane props, for the localized state label.
         * @param mode - what the dot shows.
         * @returns the dot and its hidden label.
         */
        function statusDot(props, mode) {
          return [
            h('span', { key: 'dot', className: 'tsk-assignee-dot is-' + mode, 'aria-hidden': 'true' }),
            h('span', { key: 'state', className: 'tsk-sr' }, props.t(SESSION_MODE_LABEL[mode])),
          ]
        }

        /**
         * Render the Sessions responsible for one task, one line each.
         * @param context - board render context (`props` and `statuses` are used).
         * @param task - task whose assignees render.
         * @param indentation - left inset of the owning row.
         * @returns the list, or null when the task has no assignee.
         */
        function assigneeLines(context, task, indentation) {
          const { props, sessions, statuses } = context
          if (!Array.isArray(task.assignees) || task.assignees.length === 0) return null
          const rows = task.assignees.map((id) => {
            const found = sessions.find(session => session.id === id)
            const missing = found === undefined
            return {
              id,
              title: missing ? id : found.title,
              missing,
              mode: sessionMode(statuses.get(id), missing),
            }
          })
          const shown = rows.slice(0, ASSIGNEE_LINES)
          const hidden = rows.length - shown.length
          return h('div', {
            key: 'assignees',
            className: 'tsk-assignee-lines',
            style: { paddingLeft: (indentation + 20) + 'px' },
          }, [
            ...shown.map((row) => {
              const label = row.title + ' · ' + props.t(SESSION_MODE_LABEL[row.mode])
              return h('button', {
                key: row.id,
                type: 'button',
                className: 'tsk-assignee-line',
                title: row.missing ? row.id : label,
                'aria-label': row.missing ? row.id : label,
                disabled: row.missing,
                onClick: () => props.openSession(row.id),
              }, [
                ...statusDot(props, row.mode),
                h('span', { key: 'name', className: 'tsk-assignee-name' }, row.title),
              ])
            }),
            hidden > 0
              ? h('span', { key: 'more', className: 'tsk-assignee-more' },
                props.t('assigneeMore') + ' ' + hidden + ' ' + props.t('taskCountSuffix'))
              : null,
          ])
        }

        /**
         * Render the Session picker inside the detail dialog.
         * @param props - pane props.
         * @param state - board state.
         * @param sessions - assignable Sessions.
         * @param form - open editor form.
         * @returns the picker element.
         */
        function renderPicker(props, state, sessions, form) {
          const query = state.pickerQuery.trim().toLowerCase()
          const rows = sessions.filter(session => query.length === 0 || session.title.toLowerCase().indexOf(query) >= 0)
          return h('div', { key: 'picker', className: 'tsk-picker' }, [
            h('input', {
              key: 'search',
              className: 'tsk-input',
              value: state.pickerQuery,
              placeholder: props.t('searchSessions'),
              'aria-label': props.t('searchSessions'),
              onChange: event => props.store.set({ pickerQuery: event.target.value }),
            }),
            rows.length === 0
              ? h('div', { key: 'none', className: 'tsk-state' }, props.t('noSessions'))
              : null,
            ...rows.map(session => h('label', { key: session.id, className: 'tsk-picker-row' }, [
              h('input', {
                key: 'box', type: 'checkbox',
                checked: form.assignees.indexOf(session.id) >= 0,
                onChange: () => props.toggleAssignee(session.id),
              }),
              h('span', { key: 'title', title: session.title }, session.title),
            ])),
          ])
        }

        /**
         * Label one form control.
         * @param props - pane props.
         * @param key - dictionary key of the label.
         * @param control - the control element.
         * @returns the labelled field.
         */
        function field(props, key, control) {
          return h('div', { key: key, className: 'tsk-field' }, [
            h('span', { key: 'label', className: 'tsk-field-label' }, props.t(key)),
            control,
          ])
        }

        /**
         * Render the status chip of one row.
         * @returns the chip, or null for a todo task.
         */
        function statusChip(props, status) {
          if (status === 'todo') return null
          const label = props.t('status' + status.charAt(0).toUpperCase() + status.slice(1))
          return h('span', { key: 'status', className: 'tsk-chip' + (status === 'active' ? ' is-active' : ' is-blocked') }, label)
        }

        /**
         * Render the priority chip of one row; medium stays implicit.
         * @returns the chip or null.
         */
        function priorityChip(props, priority) {
          if (priority === 'medium') return null
          return h('span', { key: 'priority', className: 'tsk-chip' + (priority === 'high' ? ' is-high' : ' is-low') },
            props.t('priority' + priority.charAt(0).toUpperCase() + priority.slice(1)))
        }

        /**
         * Render the due chip of one row.
         * @returns the chip or null.
         */
        function dueChip(props, task, now) {
          if (task.due === null) return null
          const today = todayKey()
          const late = task.status !== 'done' && task.due < today
          const soon = task.status !== 'done' && task.due === today
          const suffix = late ? props.t('overdue') : (soon ? props.t('dueToday') : task.due)
          return h('span', {
            key: 'due',
            className: 'tsk-chip' + (late ? ' is-overdue' : (soon ? ' is-soon' : '')),
            title: props.t('due') + ' ' + task.due,
          }, suffix)
        }

        /**
         * Format one timestamp as a short clock.
         * @param epoch - point in time.
         * @returns `hh:mm`.
         */
        function clock(epoch) {
          const date = new Date(epoch)
          const pad = value => String(value).padStart(2, '0')
          return pad(date.getHours()) + ':' + pad(date.getMinutes())
        }
      },
    }
  },
})
