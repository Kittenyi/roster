/**
 * 界面状态。所有修改都通过 `dispatch` 交给 reducer，
 * 这里只做三件事：缓存当前存档、去抖落盘、把记录投影成视图对象。
 */

import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { dayKey } from '@/core/clock'
import { readDraft } from '@/core/parse'
import { reduce, type Command, type EditPatch } from '@/core/reduce'
import {
  carryoverTasks as selectCarryover,
  doneTasks,
  inboxTasks,
  openTasks,
  openTodayCount as countOpenToday,
  shelfTasks,
  todayTasks,
  trashTasks,
} from '@/core/select'
import type { Bucket, Origin, Prefs, Repeat, TaskRecord, Vault, Weight } from '@/core/schema'
import { clampZoom } from '@/core/zoom'
import { archiveSettled, emptyVault, isLegacyArchive, purgeExpiredTrash, readVault, rollDailyTasks } from '@/core/vault'
import {
  applyDesktop,
  broadcastChanged,
  exportVault,
  importVault,
  inDesktop,
  readVault as readVaultFromDisk,
  snapshotVault,
  writeVault,
} from '@/services/bridge'

const CACHE_KEY = 'roster.vault.v2'
const SAVE_DELAY = 120
const MAX_UNDO = 20
const UNDO_BANNER_MS = 6000

interface UndoEntry {
  tasks: TaskRecord[]
  label: string
}

function summarizeUndo(vault: Vault, command: Command): { label: string; banner: boolean } | null {
  switch (command.type) {
    case 'drop': {
      const task = vault.tasks.find((item) => item.id === command.id)
      const name = task ? `「${task.text.slice(0, 14)}${task.text.length > 14 ? '…' : ''}」` : '1 条任务'
      return { label: `已删除 ${name}`, banner: true }
    }
    case 'drop-many':
      return { label: `已删除 ${command.ids.length} 条任务`, banner: true }
    case 'purge': {
      const task = vault.tasks.find((item) => item.id === command.id)
      const name = task ? `「${task.text.slice(0, 14)}${task.text.length > 14 ? '…' : ''}」` : '1 条任务'
      return { label: `已永久删除 ${name}`, banner: true }
    }
    case 'clear-trash':
      return { label: '已清空回收站', banner: true }
    case 'shelve': {
      const task = vault.tasks.find((item) => item.id === command.id)
      const name = task ? `「${task.text.slice(0, 14)}${task.text.length > 14 ? '…' : ''}」` : '1 条任务'
      return { label: `已归档 ${name}`, banner: true }
    }
    case 'toggle':
      return { label: '状态变更', banner: false }
    case 'edit':
      return { label: '任务编辑', banner: false }
    case 'move':
      return { label: '移动任务', banner: false }
    case 'pin':
      return { label: '置顶状态变更', banner: false }
    case 'repeat':
      return { label: '每日固定设置变更', banner: false }
    case 'keep-carryover':
      return { label: '保留过往未完成任务', banner: false }
    case 'clear-carryover': {
      const count = selectCarryover(vault).length
      return { label: `已清除 ${count || ''} 项过往未完成（已移入归档）`.replace('  ', ' '), banner: true }
    }
    default:
      return null
  }
}

/** 存档里原样的偏好块，用来判断读入时有没有被升级过。 */
function storedPrefs(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {}
  const source = raw as Record<string, unknown>
  const block = source.prefs ?? source.settings
  return block && typeof block === 'object' ? (block as Record<string, unknown>) : {}
}

/** 界面读取的投影：只带渲染需要的字段，不暴露 trail / plan 这类内部结构。 */
export interface TaskView {
  id: string
  text: string
  detail: string
  bucket: Bucket
  weight: Weight
  labels: string[]
  day: string | null
  minute: number | null
  pinned: boolean
  repeat: Repeat
  rank: number
  done: boolean
  created: string
  touched: string
  doneAt: string | null
  shelvedAt: string | null
  droppedAt: string | null
}

export function toView(task: TaskRecord): TaskView {
  return {
    id: task.id,
    text: task.text,
    detail: task.detail,
    bucket: task.bucket,
    weight: task.weight,
    labels: task.labels,
    day: task.plan.day,
    minute: task.plan.minute,
    pinned: task.pinned,
    repeat: task.repeat,
    rank: task.rank,
    done: task.bucket === 'done' || task.bucket === 'shelf',
    created: task.trail.created,
    touched: task.trail.touched,
    doneAt: task.trail.done,
    shelvedAt: task.trail.shelved,
    droppedAt: task.trail.dropped,
  }
}

export const useTodoStore = defineStore('todo', () => {
  const vault = ref<Vault>(emptyVault())
  const ready = ref(false)
  const error = ref<string | null>(null)
  const today = ref(dayKey())
  const undoStack = ref<UndoEntry[]>([])
  const undoBanner = ref<string | null>(null)
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let clockTimer: ReturnType<typeof setInterval> | null = null
  let bannerTimer: ReturnType<typeof setTimeout> | null = null
  let wakeBound = false

  const prefs = computed(() => vault.value.prefs)
  const canUndo = computed(() => undoStack.value.length > 0)
  const undoLabel = computed(() => undoStack.value[undoStack.value.length - 1]?.label ?? '')
  const todayKey = computed(() => today.value)
  const openList = computed(() => openTasks(vault.value).map(toView))
  const inboxList = computed(() => inboxTasks(vault.value).map(toView))
  const todayList = computed(() => todayTasks(vault.value, today.value).map(toView))
  const carryoverList = computed(() => selectCarryover(vault.value, today.value).map(toView))
  const doneList = computed(() => doneTasks(vault.value).map(toView))
  const shelfList = computed(() => shelfTasks(vault.value).map(toView))
  const trashList = computed(() => trashTasks(vault.value).map(toView))
  const openTodayCount = computed(() => countOpenToday(vault.value, today.value))

  function cacheLocally() {
    localStorage.setItem(CACHE_KEY, JSON.stringify(vault.value))
  }

  let importing = false
  async function importAgentTasks() {
    if (importing || saveTimer || !ready.value) return
    importing = true
    try {
      const { invoke } = await import('@tauri-apps/api/tauri')
      type Batch = { key: string; batch: { day: string; tasks: string[] } }
      const request = await invoke<Batch | null>('agent_queue', { ack: null })
      if (!request || saveTimer) return
      const { key, batch } = request
      if (!Array.isArray(batch.tasks) || !batch.tasks.length || batch.tasks.length > 50 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(batch.day)) return
      const disk = await readVaultFromDisk()
      if (saveTimer || (!disk && error.value)) return
      let next = disk ? readVault(disk) : vault.value
      for (const [i, raw] of [...batch.tasks.entries()].reverse()) {
        const id = 'agent-' + key + '-' + i
        if (next.tasks.some(t => t.id === id)) continue
        const draft = readDraft(raw, new Date(batch.day + 'T12:00:00'))
        if (!draft.text) draft.text = raw
        const added = reduce(next, { type: 'add', draft, origin: 'capture', day: batch.day })
        if (added === next) throw new Error('无效的任务')
        added.tasks[added.tasks.length - 1].id = id
        next = added
      }
      undoStack.value = []
      dismissUndoBanner()
      vault.value = next
      await persistNow()
      await invoke('agent_queue', { ack: key })
    } catch (cause) {
      console.error('册同步失败', cause)
    } finally {
      importing = false
    }
  }

  async function applyCloud(tasks: TaskRecord[]) {
    if (saveTimer || importing) throw Error("正在保存本地更改")
    undoStack.value = []
    dismissUndoBanner()
    vault.value = { ...vault.value, tasks }
    await persistNow()
  }

  function schedulePersist() {
    cacheLocally()
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void persistNow()
    }, SAVE_DELAY)
  }

  async function persistNow(notify = true) {
    vault.value = { ...vault.value, savedAt: new Date().toISOString() }
    cacheLocally()
    if (inDesktop()) await writeVault(vault.value)
    if (notify) await broadcastChanged(vault.value.tasks.length)
  }

  /** 跨天复活每日固定任务、归档到期的完成项、清掉过期的回收站记录；有变动才写盘。 */
  function sweep() {
    const next = purgeExpiredTrash(archiveSettled(rollDailyTasks(vault.value)))
    if (next === vault.value) return
    vault.value = next
    void persistNow(true)
  }

  function tickClock() {
    const key = dayKey()
    if (key !== today.value) today.value = key
    sweep()
  }

  function dismissUndoBanner() {
    undoBanner.value = null
    if (bannerTimer) {
      clearTimeout(bannerTimer)
      bannerTimer = null
    }
  }

  function showUndoBanner(label: string) {
    undoBanner.value = label
    if (bannerTimer) clearTimeout(bannerTimer)
    bannerTimer = setTimeout(() => {
      bannerTimer = null
      undoBanner.value = null
    }, UNDO_BANNER_MS)
  }

  function dispatch(command: Command) {
    const meta = summarizeUndo(vault.value, command)
    const previousTasks = meta ? vault.value.tasks : null
    const next = reduce(vault.value, command)
    if (next === vault.value) return
    if (meta && previousTasks) {
      const nextStack = [...undoStack.value, { tasks: previousTasks, label: meta.label }]
      undoStack.value = nextStack.length > MAX_UNDO ? nextStack.slice(nextStack.length - MAX_UNDO) : nextStack
      if (meta.banner) showUndoBanner(meta.label)
    }
    vault.value = next
    if (command.type !== 'replace') schedulePersist()
  }

  function undo(): boolean {
    const entry = undoStack.value[undoStack.value.length - 1]
    if (!entry) return false
    undoStack.value = undoStack.value.slice(0, -1)
    dismissUndoBanner()
    dispatch({ type: 'restore', tasks: entry.tasks })
    return true
  }

  async function initialize(force = false) {
    if (ready.value && !force) return
    error.value = null
    try {
      let loaded: unknown = null
      if (inDesktop()) loaded = await readVaultFromDisk()
      if (!loaded) {
        const cached = localStorage.getItem(CACHE_KEY)
        loaded = cached ? JSON.parse(cached) : null
      }
      const migrated = isLegacyArchive(loaded)
      const normalized = readVault(loaded)
      const next = purgeExpiredTrash(archiveSettled(rollDailyTasks(normalized)))
      // 偏好里旧默认热键会被翻译成新的一组，或跨天复活了每日固定任务，文件里也得跟着落盘。
      const prefsDrifted = JSON.stringify(storedPrefs(loaded)) !== JSON.stringify(next.prefs)
      const tasksRolled = next.tasks !== normalized.tasks
      vault.value = next
      ready.value = true
      cacheLocally()
      // 旧格式读进来只是内存里翻译过，得立刻写回新文件，否则关掉应用就白迁移了。
      if (migrated || prefsDrifted || tasksRolled) await persistNow(false)
      // 桌面层启动时只绑了 Rust 里的默认值，把存档里的偏好（热键、置顶、穿透）推过去。
      if (inDesktop()) {
        await applyDesktop(vault.value.prefs).catch((cause) => {
          error.value = cause instanceof Error ? cause.message : String(cause)
        })
      }
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      vault.value = emptyVault()
      ready.value = true
    }
    if (clockTimer) clearInterval(clockTimer)
    clockTimer = setInterval(tickClock, 15_000)
    if (!wakeBound && typeof window !== 'undefined') {
      wakeBound = true
      window.addEventListener('focus', tickClock)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') tickClock()
      })
    }
  }

  async function reloadFromDisk() {
    if (!inDesktop()) return
    const key = dayKey()
    if (key !== today.value) today.value = key
    const loaded = await readVaultFromDisk()
    const next = purgeExpiredTrash(archiveSettled(rollDailyTasks(readVault(loaded))))
    if (next.savedAt !== vault.value.savedAt || next.tasks !== vault.value.tasks) vault.value = next
  }

  /* ------------------------------- 命令封装 ------------------------------- */

  /** `day` 是没写日期时的落脚日：在今天视图里录入就排到今天，否则留在收集箱。 */
  function add(raw: string, origin: Origin = 'main', day: string | null = null): TaskView | null {
    const draft = readDraft(raw)
    if (!draft.text) return null
    const before = vault.value.tasks.length
    dispatch({ type: 'add', draft, origin, day })
    const created = vault.value.tasks[vault.value.tasks.length - 1]
    return vault.value.tasks.length > before && created ? toView(created) : null
  }

  const toggle = (id: string) => dispatch({ type: 'toggle', id })
  const edit = (id: string, patch: EditPatch) => dispatch({ type: 'edit', id, patch })
  const move = (id: string, to: 'inbox' | 'today') => dispatch({ type: 'move', id, to })
  const shelve = (id: string) => dispatch({ type: 'shelve', id })
  const drop = (id: string) => dispatch({ type: 'drop', id })
  const dropMany = (ids: string[]) => dispatch({ type: 'drop-many', ids })
  const revive = (id: string) => dispatch({ type: 'revive', id })
  const pin = (id: string) => dispatch({ type: 'pin', id })
  const setRepeat = (id: string, repeat: Repeat) => dispatch({ type: 'repeat', id, repeat })
  const toggleDaily = (id: string) => {
    const current = vault.value.tasks.find((item) => item.id === id)?.repeat ?? 'none'
    dispatch({ type: 'repeat', id, repeat: current === 'daily' ? 'none' : 'daily' })
  }
  const rank = (id: string, beforeId: string | null) => dispatch({ type: 'rank', id, beforeId })
  const keepCarryover = () => dispatch({ type: 'keep-carryover' })
  const clearCarryover = () => dispatch({ type: 'clear-carryover' })
  const purge = (id: string) => dispatch({ type: 'purge', id })

  async function clearTrash() {
    if (!trashList.value.length) return
    dispatch({ type: 'clear-trash' })
    await persistNow()
  }

  /** 只改缩放：不动桌面层（不重绑热键），照样走落盘与跨窗口广播。 */
  function setZoom(value: number) {
    const next = clampZoom(value)
    if (next === vault.value.prefs.uiZoom) return
    dispatch({ type: 'prefs', patch: { uiZoom: next } })
  }

  function setPrefs(patch: Partial<Prefs>) {
    dispatch({ type: 'prefs', patch })
    // 把保留期调短时，已经超期的不该再留在回收站里。
    sweep()
    void applyDesktop(vault.value.prefs).catch((cause) => {
      error.value = cause instanceof Error ? cause.message : String(cause)
    })
  }

  async function exportData() {
    return exportVault(vault.value)
  }

  async function importData() {
    const raw = await importVault()
    if (!raw) return false
    vault.value = purgeExpiredTrash(archiveSettled(rollDailyTasks(readVault(raw))))
    await persistNow()
    return true
  }

  async function backupData() {
    return snapshotVault(vault.value)
  }

  return {
    vault,
    ready,
    error,
    todayKey,
    prefs,
    canUndo,
    undoLabel,
    undoBanner,
    openTasks: openList,
    inboxTasks: inboxList,
    todayTasks: todayList,
    carryoverTasks: carryoverList,
    doneTasks: doneList,
    shelfTasks: shelfList,
    trashTasks: trashList,
    openTodayCount,
    initialize,
    reloadFromDisk,
    importAgentTasks,
    applyCloud,
    persistNow,
    dispatch,
    add,
    toggle,
    edit,
    move,
    shelve,
    drop,
    dropMany,
    revive,
    pin,
    setRepeat,
    toggleDaily,
    rank,
    keepCarryover,
    clearCarryover,
    purge,
    clearTrash,
    undo,
    dismissUndoBanner,
    setZoom,
    setPrefs,
    exportData,
    importData,
    backupData,
  }
})
