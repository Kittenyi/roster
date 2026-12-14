/**
 * 状态变更只有一个入口：`reduce(vault, command)`。
 *
 * 视图不直接改记录，store 也不散落十几个「顺手改一下」的方法；
 * 想加行为就加一个 command，然后在 reducer 里写清楚它对记录做了什么。
 * reducer 返回新对象，旧引用保持不变，方便回滚和测试。
 */

import { dayKey, stamp } from './clock'
import { makeTask } from './vault'
import { openTasks } from './select'
import type { Draft } from './parse'
import type { Bucket, Origin, Prefs, Repeat, TaskRecord, Vault, Weight } from './schema'

export interface EditPatch {
  text?: string
  detail?: string
  weight?: Weight
  day?: string | null
  minute?: number | null
  repeat?: Repeat
  pinned?: boolean
}

export type Command =
  | { type: 'add'; draft: Draft; origin: Origin; day?: string | null }
  | { type: 'toggle'; id: string }
  | { type: 'edit'; id: string; patch: EditPatch }
  | { type: 'move'; id: string; to: 'inbox' | 'today' }
  | { type: 'shelve'; id: string }
  | { type: 'drop'; id: string }
  | { type: 'drop-many'; ids: string[] }
  | { type: 'revive'; id: string }
  | { type: 'pin'; id: string }
  | { type: 'repeat'; id: string; repeat: Repeat }
  | { type: 'rank'; id: string; beforeId: string | null }
  | { type: 'purge'; id: string }
  | { type: 'clear-trash' }
  | { type: 'restore'; tasks: TaskRecord[] }
  | { type: 'prefs'; patch: Partial<Prefs> }
  | { type: 'replace'; vault: Vault }

function rewrite(vault: Vault, id: string, change: (task: TaskRecord, now: string) => TaskRecord, now: string): Vault {
  let touched = false
  const tasks = vault.tasks.map((task) => {
    if (task.id !== id) return task
    touched = true
    const next = change(task, now)
    return next === task ? task : { ...next, rev: task.rev + 1, trail: { ...next.trail, touched: now } }
  })
  return touched ? { ...vault, tasks } : vault
}

function settle(task: TaskRecord, bucket: Bucket, now: string): TaskRecord {
  if (bucket === 'done') return { ...task, bucket, trail: { ...task.trail, done: now, shelved: null } }
  if (bucket === 'shelf') return { ...task, bucket, trail: { ...task.trail, shelved: now } }
  if (bucket === 'trash') return { ...task, bucket, trail: { ...task.trail, dropped: now } }
  return { ...task, bucket }
}

function revive(task: TaskRecord): TaskRecord {
  return {
    ...task,
    bucket: task.plan.day ? 'plan' : 'inbox',
    trail: { ...task.trail, done: null, shelved: null, dropped: null },
  }
}

/** 在两个邻居之间取中点，避免整列表重排。 */
function rankBetween(vault: Vault, id: string, beforeId: string | null): number | null {
  const queue = openTasks(vault).filter((task) => task.id !== id)
  const index = beforeId ? queue.findIndex((task) => task.id === beforeId) : queue.length
  if (index < 0) return null
  const below = queue[index]?.rank
  const above = queue[index - 1]?.rank
  if (above !== undefined && below !== undefined) return above + (below - above) / 2
  if (below !== undefined) return below - 2000
  if (above !== undefined) return above + 2000
  return 0
}

export function reduce(vault: Vault, command: Command, at: Date = new Date()): Vault {
  const now = stamp(at)

  switch (command.type) {
    case 'add': {
      const task = makeTask(command.draft, command.origin, at, command.day ?? null)
      if (!task) return vault
      const minRank = vault.tasks.reduce((min, item) => Math.min(min, item.rank), task.rank)
      const topTask: TaskRecord = {
        ...task,
        rank: vault.tasks.length ? minRank - 1000 : task.rank,
      }
      return { ...vault, tasks: [...vault.tasks, topTask] }
    }

    case 'toggle':
      return rewrite(vault, command.id, (task) => {
        if (task.bucket === 'done' || task.bucket === 'shelf') return revive(task)
        const next = settle(task, 'done', now)
        // 每日固定任务当天勾完留在「今天已完成」，不立刻归档，等次日 00:00 自动回到待完成。
        if (task.repeat === 'daily') return next
        return vault.prefs.autoArchive === 'immediately' ? settle(next, 'shelf', now) : next
      }, now)

    case 'edit':
      return rewrite(vault, command.id, (task) => {
        const patch = command.patch
        const next: TaskRecord = { ...task }
        if (typeof patch.text === 'string' && patch.text.trim()) next.text = patch.text.trim()
        if (typeof patch.detail === 'string') next.detail = patch.detail
        if (typeof patch.weight === 'number') next.weight = patch.weight
        if (typeof patch.pinned === 'boolean') next.pinned = patch.pinned
        if (patch.repeat === 'none' || patch.repeat === 'daily') next.repeat = patch.repeat
        if (patch.day !== undefined || patch.minute !== undefined) {
          const day = patch.day !== undefined ? patch.day : task.plan.day
          const minute = patch.minute !== undefined ? patch.minute : task.plan.minute
          next.plan = { day, minute: day ? minute : null }
          // 只有还没落地的记录才跟着计划时间换 bucket，已完成的保持原位。
          if (task.bucket === 'inbox' || task.bucket === 'plan') {
            next.bucket = next.plan.day ? 'plan' : 'inbox'
          }
        }
        if (next.repeat === 'daily' && !next.plan.day && (next.bucket === 'inbox' || next.bucket === 'plan')) {
          next.plan = { day: dayKey(at), minute: next.plan.minute }
          next.bucket = 'plan'
        }
        return next
      }, now)

    case 'move':
      return rewrite(vault, command.id, (task) => {
        if (command.to === 'today') {
          return {
            ...task,
            bucket: task.bucket === 'done' || task.bucket === 'shelf' ? task.bucket : 'plan',
            plan: { day: dayKey(at), minute: task.plan.minute },
            trail: { ...task.trail, done: null, shelved: null, dropped: null },
          }
        }
        return {
          ...task,
          bucket: task.bucket === 'done' || task.bucket === 'shelf' ? task.bucket : 'inbox',
          plan: { day: null, minute: null },
          trail: { ...task.trail, done: null, shelved: null, dropped: null },
        }
      }, now)

    case 'shelve':
      return rewrite(vault, command.id, (task) => settle(task, 'shelf', now), now)

    case 'drop':
      return rewrite(vault, command.id, (task) => settle(task, 'trash', now), now)

    case 'drop-many': {
      const ids = new Set(command.ids)
      if (!ids.size) return vault
      let touched = false
      const tasks = vault.tasks.map((task) => {
        if (!ids.has(task.id) || task.bucket === 'trash') return task
        touched = true
        const next = settle(task, 'trash', now)
        return { ...next, rev: task.rev + 1, trail: { ...next.trail, touched: now } }
      })
      return touched ? { ...vault, tasks } : vault
    }

    case 'revive':
      return rewrite(vault, command.id, (task) => revive(task), now)

    case 'pin':
      return rewrite(vault, command.id, (task) => ({ ...task, pinned: !task.pinned }), now)

    case 'repeat':
      return rewrite(vault, command.id, (task) => {
        if (task.repeat === command.repeat) return task
        const next: TaskRecord = { ...task, repeat: command.repeat }
        // 设为每日固定时，若原本还在收集箱没排日期，直接挂到今天。
        if (command.repeat === 'daily' && !next.plan.day && (next.bucket === 'inbox' || next.bucket === 'plan')) {
          next.plan = { day: dayKey(at), minute: next.plan.minute }
          next.bucket = 'plan'
        }
        return next
      }, now)

    case 'rank': {
      const rank = rankBetween(vault, command.id, command.beforeId)
      if (rank === null) return vault
      return rewrite(vault, command.id, (task) => ({ ...task, rank }), now)
    }

    case 'purge':
      return { ...vault, tasks: vault.tasks.filter((task) => task.id !== command.id) }

    case 'clear-trash':
      return { ...vault, tasks: vault.tasks.filter((task) => task.bucket !== 'trash') }

    case 'restore':
      return { ...vault, tasks: command.tasks }

    case 'prefs':
      return { ...vault, prefs: { ...vault.prefs, ...command.patch } }

    case 'replace':
      return command.vault

    default:
      return vault
  }
}
