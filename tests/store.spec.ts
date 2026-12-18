import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/services/bridge', () => ({
  inDesktop: () => false,
  readVault: async () => null,
  writeVault: async () => undefined,
  snapshotVault: async () => null,
  exportVault: async () => 'ok.json',
  importVault: async () => null,
  applyDesktop: async () => undefined,
  broadcastChanged: async () => undefined,
}))

import { useTodoStore } from '@/store/todo'

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

describe('todo store', () => {
  it('starts empty and becomes ready after initialize', async () => {
    const store = useTodoStore()
    await store.initialize()
    expect(store.ready).toBe(true)
    expect(store.openTasks).toEqual([])
  })

  it('adds a task and exposes it as a view object', async () => {
    const store = useTodoStore()
    await store.initialize()
    const task = store.add('明天 交设计稿 #工作', 'main')
    expect(task).toMatchObject({ text: '交设计稿', bucket: 'plan', labels: ['工作'], day: expect.any(String) })
    expect(store.openTasks).toHaveLength(1)
    expect(store.todayTasks).toHaveLength(0)
  })

  it('returns null for blank input', async () => {
    const store = useTodoStore()
    await store.initialize()
    expect(store.add('   ', 'main')).toBeNull()
  })

  it('toggles a task through the reducer', async () => {
    const store = useTodoStore()
    await store.initialize()
    const task = store.add('写周报', 'main')!
    store.toggle(task.id)
    expect(store.doneTasks[0]).toMatchObject({ id: task.id, done: true })
    expect(store.openTasks).toHaveLength(0)
  })

  it('edits text, weight and schedule in one command', async () => {
    const store = useTodoStore()
    await store.initialize()
    const task = store.add('写周报', 'main')!
    store.edit(task.id, { text: '写月报', weight: 3, day: '2026-12-20', minute: 600 })
    expect(store.openTasks[0]).toMatchObject({ text: '写月报', weight: 3, day: '2026-12-20', minute: 600 })
  })

  it('moves a task between the inbox and today', async () => {
    const store = useTodoStore()
    await store.initialize()
    const task = store.add('写周报', 'main')!
    store.move(task.id, 'today')
    expect(store.todayTasks).toHaveLength(1)
    store.move(task.id, 'inbox')
    expect(store.todayTasks).toHaveLength(0)
    expect(store.inboxTasks).toHaveLength(1)
  })

  it('keeps a local cache after each change', async () => {
    const store = useTodoStore()
    await store.initialize()
    store.add('写周报', 'main')
    await store.persistNow()
    const cached = JSON.parse(localStorage.getItem('roster.vault.v2') ?? '{}')
    expect(cached.tasks).toHaveLength(1)
    expect(cached.schema).toContain('roster.vault/')
  })

  it('empties the trash and keeps the rest', async () => {
    const store = useTodoStore()
    await store.initialize()
    const keep = store.add('留下', 'main')!
    const gone = store.add('丢掉', 'main')!
    store.drop(gone.id)
    await store.clearTrash()
    expect(store.trashTasks).toHaveLength(0)
    expect(store.openTasks.map((task) => task.id)).toEqual([keep.id])
  })

  it('merges preference patches without touching tasks', async () => {
    const store = useTodoStore()
    await store.initialize()
    store.add('写周报', 'main')
    store.setPrefs({ theme: 'dark', accentColor: '#000000' })
    expect(store.prefs.theme).toBe('dark')
    expect(store.prefs.accentColor).toBe('#000000')
    expect(store.openTasks).toHaveLength(1)
  })
})

describe('bulk delete and trash retention', () => {
  it('drops several tasks with one command', async () => {
    const store = useTodoStore()
    await store.initialize()
    const a = store.add('一', 'main')!
    const b = store.add('二', 'main')!
    const c = store.add('三', 'main')!
    store.dropMany([a.id, b.id])
    expect(store.trashTasks.map((task) => task.id).sort()).toEqual([a.id, b.id].sort())
    expect(store.openTasks.map((task) => task.id)).toEqual([c.id])
  })

  it('purges expired trash as soon as the retention is shortened', async () => {
    const store = useTodoStore()
    await store.initialize()
    const task = store.add('旧事', 'main')!
    store.drop(task.id)
    const old = new Date(Date.now() - 10 * 86_400_000).toISOString()
    store.dispatch({
      type: 'replace',
      vault: {
        ...store.vault,
        tasks: store.vault.tasks.map((item) => ({ ...item, trail: { ...item.trail, dropped: old } })),
      },
    })
    expect(store.trashTasks).toHaveLength(1)
    store.setPrefs({ trashRetention: '1-day' })
    expect(store.trashTasks).toHaveLength(0)
    expect(store.prefs.trashRetention).toBe('1-day')
  })

  it('undoes single and batch deletions without reverting prefs', async () => {
    const store = useTodoStore()
    await store.initialize()
    const a = store.add('买牛奶', 'main')!
    const b = store.add('写周报', 'main')!

    store.drop(a.id)
    expect(store.openTasks.map((task) => task.id)).toEqual([b.id])
    expect(store.canUndo).toBe(true)
    expect(store.undoBanner).toContain('买牛奶')

    store.setPrefs({ floatingOpacity: 0.6 })
    expect(store.undo()).toBe(true)
    expect(store.openTasks.map((task) => task.id).sort()).toEqual([a.id, b.id].sort())
    expect(store.prefs.floatingOpacity).toBe(0.6)
    expect(store.undoBanner).toBeNull()

    store.dropMany([a.id, b.id])
    expect(store.openTasks).toHaveLength(0)
    expect(store.undo()).toBe(true)
    expect(store.openTasks).toHaveLength(2)
  })
})

describe('setZoom', () => {
  it('stores the clamped zoom without touching other preferences', async () => {
    const store = useTodoStore()
    await store.initialize()
    const before = { ...store.prefs }
    store.setZoom(1.2)
    expect(store.prefs.uiZoom).toBe(1.2)
    expect(store.prefs.quickCaptureShortcut).toBe(before.quickCaptureShortcut)
    store.setZoom(99)
    expect(store.prefs.uiZoom).toBe(1.6)
    store.setZoom(0.1)
    expect(store.prefs.uiZoom).toBe(0.8)
    // 等去抖落盘跑完，避免定时器在测试环境拆掉后才触发。
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
})
