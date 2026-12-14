/**
 * 读取侧的派生数据。所有列表都在这里算，store 只负责把它们包成 computed。
 */

import { dayKey, dayOfIso } from './clock'
import { isOpen, type TaskRecord, type Vault } from './schema'

/** 统一次序：置顶优先，其次手工/新建次序（允许跨优先级自由拖拽），同 rank 时高优先级靠前。 */
export function byRank(left: TaskRecord, right: TaskRecord): number {
  if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
  if (left.rank !== right.rank) return left.rank - right.rank
  return right.weight - left.weight
}

export function openTasks(vault: Vault): TaskRecord[] {
  return vault.tasks.filter(isOpen).sort(byRank)
}

export function inboxTasks(vault: Vault): TaskRecord[] {
  return vault.tasks.filter((task) => task.bucket === 'inbox').sort(byRank)
}

/** 今天：排到今天或过往未完成的（不自动下架），加上今天完成或今天排期且已完成的。 */
export function todayTasks(vault: Vault, today: string = dayKey()): TaskRecord[] {
  return vault.tasks
    .filter((task) => {
      if (task.bucket === 'plan') return task.plan.day !== null && task.plan.day <= today
      if (task.bucket === 'done') return task.plan.day === today || dayOfIso(task.trail.done) === today
      return false
    })
    .sort(byRank)
}

/** 过往日期遗留的未完成计划任务（非置顶、非每日固定），供次日打开时由用户选择保留或一键清除。 */
export function carryoverTasks(vault: Vault, today: string = dayKey()): TaskRecord[] {
  return vault.tasks
    .filter((task) => task.bucket === 'plan' && task.plan.day !== null && task.plan.day < today)
    .sort(byRank)
}

export function doneTasks(vault: Vault): TaskRecord[] {
  return vault.tasks
    .filter((task) => task.bucket === 'done')
    .sort((left, right) => (right.trail.done ?? '').localeCompare(left.trail.done ?? ''))
}

export function shelfTasks(vault: Vault): TaskRecord[] {
  return vault.tasks
    .filter((task) => task.bucket === 'shelf')
    .sort((left, right) => (right.trail.shelved ?? '').localeCompare(left.trail.shelved ?? ''))
}

export function trashTasks(vault: Vault): TaskRecord[] {
  return vault.tasks.filter((task) => task.bucket === 'trash')
}

export function openTodayCount(vault: Vault, today: string = dayKey()): number {
  return todayTasks(vault, today).filter((task) => task.bucket === 'plan').length
}

export function findTask(vault: Vault, id: string): TaskRecord | undefined {
  return vault.tasks.find((task) => task.id === id)
}
