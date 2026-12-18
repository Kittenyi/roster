/**
 * 存档的读写边界：负责「从磁盘上拿到的任何东西」到 `Vault` 的转换。
 *
 * 历史版本（原浮光 Todo 的 version: 1 结构）在这里一次性翻译成新记录，
 * 之后所有代码只认 `TaskRecord`，不再出现两套字段。
 */

import { dayKey, dayOfIso, minuteOfIso, stamp } from './clock'
import {
  LEGACY_SCHEMA_PREFIXES,
  LIST_SEED,
  PREF_DEFAULTS,
  SCHEMA_FAMILY,
  SCHEMA_ID,
  type Bucket,
  type ListRecord,
  type Origin,
  type Prefs,
  type Repeat,
  type TaskRecord,
  type TrashRetention,
  type Vault,
  type Weight,
} from './schema'
import type { Draft } from './parse'
import { clampZoom } from './zoom'

const LEGACY_BUCKET: Record<string, Bucket> = {
  inbox: 'inbox',
  active: 'plan',
  completed: 'done',
  archived: 'shelf',
  deleted: 'trash',
}

const LEGACY_ORIGIN: Record<string, Origin> = {
  'quick-capture': 'capture',
  main: 'main',
  floating: 'orb',
  import: 'import',
}

const MAX_TASKS = 100_000

export function emptyVault(now: Date = new Date()): Vault {
  return {
    schema: SCHEMA_ID,
    savedAt: stamp(now),
    tasks: [],
    lists: LIST_SEED.map((list) => ({ ...list })),
    prefs: { ...PREF_DEFAULTS },
  }
}

/**
 * 新建一条记录。
 *
 * 落点按这个顺序定：输入里写的日期 → 当前视图给的落脚日 → 只写了时刻就排今天 → 收集箱。
 * `fallbackDay` 是给「今天」这类视图用的：在那儿录入的事情本来就属于那天，
 * 不该因为没写「今天」两个字就掉进收集箱、从眼前消失。
 */
export function makeTask(
  draft: Draft,
  origin: Origin,
  now: Date = new Date(),
  fallbackDay: string | null = null,
): TaskRecord | null {
  const body = draft.text.trim()
  if (!body) return null
  const day = draft.day ?? fallbackDay ?? (draft.repeat === 'daily' || draft.minute !== null ? dayKey(now) : null)
  const when = stamp(now)
  return {
    id: crypto.randomUUID(),
    text: body,
    detail: '',
    bucket: day ? 'plan' : 'inbox',
    weight: draft.weight,
    labels: draft.labels,
    plan: { day, minute: day ? draft.minute : null },
    rank: now.getTime(),
    pinned: draft.pinned,
    repeat: draft.repeat,
    origin,
    rev: 1,
    trail: { created: when, touched: when, done: null, shelved: null, dropped: null },
  }
}

function asText(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function asBool(value: unknown): boolean {
  return value === true
}

function asLabels(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((item): item is string => typeof item === 'string' && item.length > 0))]
}

function asBucket(value: unknown): Bucket {
  return value === 'inbox' || value === 'plan' || value === 'done' || value === 'shelf' || value === 'trash'
    ? value
    : 'inbox'
}

function asRepeat(value: unknown): Repeat {
  return value === 'daily' ? 'daily' : 'none'
}

function asWeight(value: unknown): Weight {
  const weight = Math.trunc(asNumber(value))
  if (weight <= 0) return 0
  return Math.min(weight, 3) as Weight
}

function asList(value: unknown, fallback: ListRecord): ListRecord {
  const item = (value ?? {}) as Record<string, unknown>
  return {
    id: asText(item.id, fallback.id),
    name: asText(item.name, fallback.name),
    tone: asText(item.tone ?? item.color, fallback.tone),
    glyph: asText(item.glyph ?? item.icon, fallback.glyph),
    order: asNumber(item.order ?? item.sortOrder, fallback.order),
    dropped: asBool(item.dropped) || Boolean(item.deletedAt),
  }
}

/** 原版记录 → 新记录。字段名、状态枚举、时间戳组织方式全部换掉。 */
function fromLegacyTask(value: unknown): TaskRecord | null {
  const item = (value ?? {}) as Record<string, unknown>
  const id = asText(item.id)
  const body = asText(item.title).trim()
  if (!id || !body) return null

  const due = asText(item.dueAt) || null
  const scheduled = asText(item.scheduledDate) || null
  const day = scheduled ?? dayOfIso(due)
  const minute = minuteOfIso(due)
  const status = asText(item.status)

  return {
    id,
    text: body,
    detail: asText(item.notes),
    bucket: LEGACY_BUCKET[status] ?? 'inbox',
    weight: asWeight(item.priority),
    labels: asLabels(item.tags),
    plan: { day, minute },
    rank: asNumber(item.sortOrder),
    pinned: asBool(item.pinned),
    repeat: asRepeat(item.repeat),
    origin: LEGACY_ORIGIN[asText(item.source)] ?? 'main',
    rev: Math.max(1, Math.trunc(asNumber(item.revision, 1))),
    trail: {
      created: asText(item.createdAt, stamp()),
      touched: asText(item.updatedAt, stamp()),
      done: asText(item.completedAt) || null,
      shelved: asText(item.archivedAt) || null,
      dropped: asText(item.deletedAt) || null,
    },
  }
}

function normalizeTask(value: unknown): TaskRecord | null {
  const item = (value ?? {}) as Record<string, unknown>
  const id = asText(item.id)
  const body = asText(item.text ?? item.title).trim()
  if (!id || !body) return null
  const plan = (item.plan ?? {}) as Record<string, unknown>
  const trail = (item.trail ?? {}) as Record<string, unknown>
  const when = stamp()
  return {
    id,
    text: body,
    detail: asText(item.detail ?? item.notes),
    bucket: asBucket(item.bucket),
    weight: asWeight(item.weight ?? item.priority),
    labels: asLabels(item.labels ?? item.tags),
    plan: {
      day: asText(plan.day ?? item.scheduledDate) || null,
      minute: typeof plan.minute === 'number' ? plan.minute : minuteOfIso(asText(item.dueAt) || null),
    },
    rank: asNumber(item.rank ?? item.sortOrder),
    pinned: asBool(item.pinned),
    repeat: asRepeat(item.repeat),
    origin: LEGACY_ORIGIN[asText(item.origin ?? item.source)] ?? (asText(item.origin, 'main') as Origin),
    rev: Math.max(1, Math.trunc(asNumber(item.rev ?? item.revision, 1))),
    trail: {
      created: asText(trail.created ?? item.createdAt, when),
      touched: asText(trail.touched ?? item.updatedAt, when),
      done: asText(trail.done ?? item.completedAt) || null,
      shelved: asText(trail.shelved ?? item.archivedAt) || null,
      dropped: asText(trail.dropped ?? item.deletedAt) || null,
    },
  }
}

function collectTasks(values: unknown[]): TaskRecord[] {
  const seen = new Set<string>()
  const tasks: TaskRecord[] = []
  for (const value of values.slice(0, MAX_TASKS)) {
    const task = normalizeTask(value)
    if (!task || seen.has(task.id)) continue
    seen.add(task.id)
    tasks.push(task)
  }
  return tasks
}

/**
 * 上一代的默认热键是 ⌘⇧ 一组，会和同时装着的老版本抢同一组组合键。
 * 这些值不是用户选的，是旧默认值，所以升级时直接换成本代默认的 ⌥⇧。
 */
const LEGACY_SHORTCUTS: Record<string, string> = {
  'CommandOrControl+Shift+Space': 'Alt+Shift+Space',
  'CmdOrCtrl+Shift+Space': 'Alt+Shift+Space',
  'CommandOrControl+Shift+T': 'Alt+Shift+T',
  'CmdOrCtrl+Shift+T': 'Alt+Shift+T',
  'CommandOrControl+Shift+O': 'Alt+Shift+O',
  'CmdOrCtrl+Shift+O': 'Alt+Shift+O',
  'CommandOrControl+Shift+L': 'Alt+Shift+L',
  'CmdOrCtrl+Shift+L': 'Alt+Shift+L',
}

const SHORTCUT_KEYS = ['quickCaptureShortcut', 'floatingShortcut', 'mainWindowShortcut', 'clickThroughShortcut'] as const

function normalizePrefs(value: unknown): Prefs {
  const source = (value ?? {}) as Record<string, unknown>
  const merged: Prefs = { ...PREF_DEFAULTS }
  for (const key of Object.keys(PREF_DEFAULTS) as Array<keyof Prefs>) {
    const candidate = source[key]
    if (candidate === undefined || typeof candidate !== typeof PREF_DEFAULTS[key]) continue
    ;(merged as unknown as Record<string, unknown>)[key] = candidate
  }
  for (const key of SHORTCUT_KEYS) {
    const current = merged[key]
    const upgraded = LEGACY_SHORTCUTS[current]
    if (upgraded) merged[key] = upgraded
  }
  // 手改存档或旧版本没有这个字段时，把缩放收回合法档位。
  merged.uiZoom = clampZoom(merged.uiZoom)
  return merged
}

function normalizeLists(value: unknown): ListRecord[] {
  if (!Array.isArray(value) || !value.length) return LIST_SEED.map((list) => ({ ...list }))
  return value.slice(0, 50).map((item, index) => asList(item, LIST_SEED[index] ?? LIST_SEED[0]))
}

/** 读到的是不是需要立刻写回新格式的旧存档：上一代 version: 1、改名前的标识，或旧版 schema 号。 */
export function isLegacyArchive(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false
  const source = raw as Record<string, unknown>
  if (typeof source.schema === 'string') {
    if (LEGACY_SCHEMA_PREFIXES.some((prefix) => (source.schema as string).startsWith(prefix))) return true
    return (source.schema as string).startsWith(SCHEMA_FAMILY) && source.schema !== SCHEMA_ID
  }
  return source.version === 1 || Array.isArray(source.tasks)
}

/** 磁盘内容 → Vault。无法识别的输入退化为空存档，不抛异常打断启动。 */
export function readVault(raw: unknown, now: Date = new Date()): Vault {
  if (!raw || typeof raw !== 'object') return emptyVault(now)
  const source = raw as Record<string, unknown>
  const tasks = Array.isArray(source.tasks) ? source.tasks : []
  const schema = typeof source.schema === 'string' ? source.schema : ''
  const isCurrent = schema.startsWith(SCHEMA_FAMILY)
    || LEGACY_SCHEMA_PREFIXES.some((prefix) => schema.startsWith(prefix))
  const isLegacy = source.version === 1 || (!isCurrent && tasks.length > 0)
  if (!isCurrent && !isLegacy) return emptyVault(now)

  return {
    schema: SCHEMA_ID,
    savedAt: asText(source.savedAt, stamp(now)),
    tasks: isCurrent ? collectTasks(tasks) : tasks.map(fromLegacyTask).filter((task): task is TaskRecord => task !== null),
    lists: normalizeLists(source.lists),
    prefs: normalizePrefs(source.prefs ?? source.settings),
  }
}

/**
 * 每日固定任务跨天自动复活：
 *
 * 1. 前一天（或更早）已勾选完成的每日任务，过了午夜 00:00 自动回到今天的待完成（bucket='plan', plan.day=today）；
 * 2. 前一天没来得及做的每日任务，日期也自动推进到今天，继续挂在今日待办里；
 * 3. 已丢进回收站（trash）的不复活。
 */
export function rollDailyTasks(vault: Vault, now: Date = new Date()): Vault {
  const today = dayKey(now)
  const when = stamp(now)
  let changed = false
  const tasks = vault.tasks.map((task) => {
    if (task.bucket === 'trash') return task

    // 置顶且尚未完成的计划任务跨天自动顺延在今日顶部，不被次日「一键清除」误清。
    if (task.repeat !== 'daily') {
      if (task.pinned && task.bucket === 'plan' && task.plan.day !== null && task.plan.day < today) {
        changed = true
        return {
          ...task,
          plan: { day: today, minute: task.plan.minute },
          rev: task.rev + 1,
          trail: { ...task.trail, touched: when },
        }
      }
      return task
    }

    if (task.bucket === 'done' || task.bucket === 'shelf') {
      const doneDay = dayOfIso(task.trail.done) ?? task.plan.day ?? ''
      if (doneDay >= today) return task
      changed = true
      return {
        ...task,
        bucket: 'plan' as Bucket,
        plan: { day: today, minute: task.plan.minute },
        rev: task.rev + 1,
        trail: { ...task.trail, done: null, shelved: null, touched: when },
      }
    }

    if ((task.plan.day ?? '') < today || task.bucket === 'inbox') {
      changed = true
      return {
        ...task,
        bucket: 'plan' as Bucket,
        plan: { day: today, minute: task.plan.minute },
        rev: task.rev + 1,
        trail: { ...task.trail, touched: when },
      }
    }

    return task
  })
  return changed ? { ...vault, tasks } : vault
}

/** 按偏好的归档策略，把已完成且到期该收起的记录挪到 shelf（每日固定任务除外，留待跨天复活）。 */
export function archiveSettled(vault: Vault, now: Date = new Date()): Vault {
  const policy = vault.prefs.autoArchive
  if (policy === 'never') return vault
  let changed = false
  const tasks = vault.tasks.map((task) => {
    if (task.repeat === 'daily' || task.bucket !== 'done' || !task.trail.done) return task
    const settledAt = new Date(task.trail.done).getTime()
    const shouldArchive = policy === 'immediately'
      || (policy === '7-days' && now.getTime() - settledAt >= 7 * 86_400_000)
      || (policy === 'next-day' && (dayOfIso(task.trail.done) ?? '') < dayKey(now))
    if (!shouldArchive) return task
    changed = true
    const when = stamp(now)
    return {
      ...task,
      bucket: 'shelf' as Bucket,
      rev: task.rev + 1,
      trail: { ...task.trail, shelved: when, touched: when },
    }
  })
  return changed ? { ...vault, tasks } : vault
}

/** 每个保留档位对应的天数，界面和清理逻辑共用这一份。 */
export const RETENTION_DAYS: Record<TrashRetention, number> = {
  '1-day': 1,
  '3-days': 3,
  '7-days': 7,
  '30-days': 30,
  '60-days': 60,
}

/**
 * 回收站到期自动清空。
 *
 * 只看 `trail.dropped`——那是「进回收站」这一刻盖的章，和完成/归档时间无关。
 * 返回同一个引用表示这次什么都没删，调用方可以据此决定要不要写盘。
 */
export function purgeExpiredTrash(vault: Vault, now: Date = new Date()): Vault {
  const days = RETENTION_DAYS[vault.prefs.trashRetention]
  if (!days) return vault
  const cutoff = now.getTime() - days * 86_400_000
  const tasks = vault.tasks.filter((task) => {
    if (task.bucket !== 'trash' || !task.trail.dropped) return true
    const dropped = new Date(task.trail.dropped).getTime()
    // 时间戳坏了就先留着，不因为格式问题悄悄删掉用户的数据。
    return Number.isNaN(dropped) || dropped > cutoff
  })
  return tasks.length === vault.tasks.length ? vault : { ...vault, tasks }
}
