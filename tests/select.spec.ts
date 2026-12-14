import { describe, expect, it } from 'vitest'
import { readDraft } from '@/core/parse'
import { reduce } from '@/core/reduce'
import { carryoverTasks, inboxTasks, openTasks, openTodayCount, todayTasks } from '@/core/select'
import { emptyVault } from '@/core/vault'
import type { Vault } from '@/core/schema'

const now = new Date(2026, 11, 11, 9, 0, 0)

function build(lines: string[]): Vault {
  const vault = lines.reduce<Vault>(
    (acc, line) => reduce(acc, { type: 'add', draft: readDraft(line, now), origin: 'main' }, now),
    emptyVault(now),
  )
  return { ...vault, tasks: vault.tasks.map((task, index) => ({ ...task, rank: (index + 1) * 100 })) }
}

describe('openTasks', () => {
  it('keeps inbox and planned records, sorted by rank', () => {
    const vault = build(['甲', '明天 乙', '丙'])
    expect(openTasks(vault).map((task) => task.text)).toEqual(['甲', '乙', '丙'])
  })

  it('puts pinned records first, respects manual rank across weights, and breaks equal-rank ties by weight', () => {
    const vault = build(['轻', '!!! 重', '置顶'])
    const equalRank = { ...vault, tasks: vault.tasks.map((t) => ({ ...t, rank: 100 })) }
    const pinned = reduce(equalRank, { type: 'pin', id: equalRank.tasks[2].id }, now)
    expect(openTasks(pinned).map((task) => task.text)).toEqual(['置顶', '重', '轻'])

    // Dragging lighter task above heavier task wins over priority weight
    const reordered = reduce(pinned, { type: 'rank', id: pinned.tasks[0].id, beforeId: pinned.tasks[1].id }, now)
    expect(openTasks(reordered).map((task) => task.text)).toEqual(['置顶', '轻', '重'])
  })

  it('skips settled and dropped records', () => {
    const vault = build(['甲', '乙'])
    const done = reduce(vault, { type: 'toggle', id: vault.tasks[0].id }, now)
    const dropped = reduce(done, { type: 'drop', id: vault.tasks[1].id }, now)
    expect(openTasks(dropped)).toEqual([])
  })
})

describe('inboxTasks', () => {
  it('only returns records without a plan', () => {
    const vault = build(['甲', '明天 乙'])
    expect(inboxTasks(vault).map((task) => task.text)).toEqual(['甲'])
  })
})

describe('todayTasks', () => {
  it('collects today’s planned work', () => {
    const vault = build(['今天 甲', '明天 乙', '丙'])
    expect(todayTasks(vault, '2026-12-11').map((task) => task.text)).toEqual(['甲'])
  })

  it('includes work finished today even when it was planned earlier', () => {
    const vault = build(['明天 乙'])
    const done = reduce(vault, { type: 'toggle', id: vault.tasks[0].id }, now)
    expect(todayTasks(done, '2026-12-11').map((task) => task.text)).toEqual(['乙'])
  })

  it('leaves out work finished on another day', () => {
    const vault = build(['明天 乙'])
    const done = reduce(vault, { type: 'toggle', id: vault.tasks[0].id }, now)
    expect(todayTasks(done, '2026-12-20')).toEqual([])
  })

  it('keeps unfinished work from previous days visible until user clears or keeps', () => {
    const vault = build(['今天 昨日未完成', '明天 今日待办'])
    expect(todayTasks(vault, '2026-12-12').map((t) => t.text)).toEqual(['昨日未完成', '今日待办'])
    expect(carryoverTasks(vault, '2026-12-12').map((t) => t.text)).toEqual(['昨日未完成'])
  })
})

describe('openTodayCount', () => {
  it('counts only unfinished work for the day', () => {
    const vault = build(['今天 甲', '今天 乙', '今天 丙'])
    const done = reduce(vault, { type: 'toggle', id: vault.tasks[0].id }, now)
    expect(openTodayCount(done, '2026-12-11')).toBe(2)
  })
})
