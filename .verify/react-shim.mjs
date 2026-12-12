/**
 * A tiny React stand-in shared by the Client-side verification scripts.
 *
 * The plugin's browser bundle expects the host's React through
 * `window.__ModuleLoader__`. This module renders the same component tree
 * without a DOM: `mount()` returns a root whose `.tree` is plain
 * `{tag, props, children}` and `{text}` nodes, and state changes rerender the
 * whole root. It is enough to assert structure, props, copy and the requests a
 * click sends; layout and visuals still need the real page.
 */

/** Hooks read and write through the component instance being rendered. */
let activeInstance = null

export const React = {
  createElement(type, props, ...children) {
    return {
      type,
      props: props || {},
      children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false && child !== true),
    }
  },
  useState(initial) {
    const instance = activeInstance
    const index = instance.index++
    if (!(index in instance.hooks.states)) {
      instance.hooks.states[index] = typeof initial === 'function' ? initial() : initial
    }
    const set = next => {
      const value = typeof next === 'function' ? next(instance.hooks.states[index]) : next
      if (Object.is(value, instance.hooks.states[index])) return
      instance.hooks.states[index] = value
      instance.root.rerender()
    }
    return [instance.hooks.states[index], set]
  },
  useEffect(effect, deps) {
    const instance = activeInstance
    const index = instance.index++
    const stored = instance.hooks.effects[index]
    const changed = stored === undefined || deps === undefined || stored.deps === null
      || deps.some((dep, position) => !Object.is(dep, stored.deps[position]))
    if (!changed) return
    instance.hooks.effects[index] = { deps: deps === undefined ? null : deps.slice(), cleanup: stored === undefined ? null : stored.cleanup }
    instance.pendingEffects.push(() => {
      if (stored !== undefined && typeof stored.cleanup === 'function') stored.cleanup()
      const cleanup = effect()
      const slot = instance.hooks.effects[index]
      if (slot !== undefined) slot.cleanup = typeof cleanup === 'function' ? cleanup : null
    })
  },
  useSyncExternalStore(_subscribe, getSnapshot) {
    return getSnapshot()
  },
  useRef(initial) {
    const instance = activeInstance
    const index = instance.index++
    if (!(index in instance.hooks.refs)) instance.hooks.refs[index] = { current: initial }
    return instance.hooks.refs[index]
  },
}

/** Create one component instance with its own hook storage. */
function makeInstance(component, props, parent) {
  return {
    component,
    props,
    parent,
    root: null,
    hooks: { states: [], effects: [], refs: [] },
    children: new Map(),
    index: 0,
    pendingEffects: [],
    tree: null,
  }
}

/** Turn a vnode tree into plain nodes, reusing child instances across renders. */
export function toTree(vnode, parent, position) {
  if (vnode === null || vnode === undefined || vnode === false || vnode === true) return null
  if (Array.isArray(vnode)) {
    return vnode.map((child, index) => toTree(child, parent, index)).flat(Infinity).filter(node => node !== null)
  }
  if (typeof vnode === 'string' || typeof vnode === 'number') return { text: String(vnode) }
  if (typeof vnode.type === 'function') {
    const key = vnode.props !== undefined && vnode.props.key !== undefined ? String(vnode.props.key) : 'at:' + position
    let child = parent.children.get(key)
    if (child === undefined) {
      child = makeInstance(vnode.type, vnode.props, parent)
      child.root = parent.root === null ? parent : parent.root
      parent.children.set(key, child)
    } else {
      child.props = vnode.props
    }
    return renderInstance(child)
  }
  const children = (vnode.children || []).map((child, index) => toTree(child, parent, index)).flat(Infinity).filter(node => node !== null)
  return { tag: vnode.type, props: vnode.props, children }
}

/** Render one instance, running its pending effects. */
export function renderInstance(instance) {
  instance.index = 0
  instance.pendingEffects = []
  const previous = activeInstance
  activeInstance = instance
  let output
  try {
    output = instance.component(instance.props)
  } finally {
    activeInstance = previous
  }
  for (const run of instance.pendingEffects) run()
  return toTree(output, instance, 0)
}

/** Mount one component as a fresh root. */
export function mount(component, props) {
  const root = makeInstance(component, props, null)
  root.root = root
  root.rerender = () => {
    root.tree = renderInstance(root)
    return root.tree
  }
  root.rerender()
  return root
}

/** Walk a rendered tree, visiting every node. */
export function walk(node, visit) {
  if (node === null || node === undefined) return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  visit(node)
  if (Array.isArray(node.children)) for (const child of node.children) walk(child, visit)
}

/** Collect every element carrying one class. */
export function byClass(tree, className) {
  const found = []
  walk(tree, node => {
    if (node.tag === undefined || node.props === undefined) return
    const classes = typeof node.props.className === 'string' ? node.props.className.split(/\s+/) : []
    if (classes.includes(className)) found.push(node)
  })
  return found
}

/** Collect every element carrying one attribute. */
export function byAttribute(tree, name, value) {
  const found = []
  walk(tree, node => {
    if (node.tag === undefined || node.props === undefined) return
    if (!Object.hasOwn(node.props, name)) return
    if (value === undefined || node.props[name] === value) found.push(node)
  })
  return found
}

/** Flatten the text of a node. */
export function textOf(node) {
  if (node === null || node === undefined) return ''
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node.text !== undefined) return node.text
  return (node.children || []).map(textOf).join('')
}
