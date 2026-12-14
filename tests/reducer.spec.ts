import { describe, expect, it } from 'vitest'
import { readDraft } from '@/core/parse'
import { reduce, type Command } from '@/core/reduce'
import { emptyVault } from '@/core/vault'
import type { Vault } from '@/core/schema'

const now = new Date(2026, 11, 11, 9, 0, 0)

function withTasks(...lines: string[]): Vault {
  const built = lines.reduce<Vault>(
    (vault, line) => reduce(vault, { type: 'add', draft: readDraft(line, now), origin: 'main' }, now),
    emptyVault(now),
  )
  // 同一毫秒创建的记录次序相同，这里给一份明确的初始次序。
  return { ...built, tasks: built.tasks.map((task, index) => ({ ...task, rank: (index + 1) * 100 })) }
}

const first = (vault: Vault) => vault.tasks[0]

describe('add', () => {
  it('appends a record and never mutates the previous vault', () => {
    const before = emptyVault(now)
    const after = reduce(before, { type: 'add', draft: readDraft('写周报', now), origin: 'main' }, now)
    expect(before.tasks).toHaveLength(0)
    expect(after.tasks).toHaveLength(1)
    expect(after).not.toBe(before)
  })

  it('ignores blank input', () => {
    const vault = emptyVault(now)
    expect(reduce(vault, { type: 'add', draft: readDraft('  ', now), origin: 'main' }, now)).toBe(vault)
  })

  it('lands on the given day when the input carries no date', () => {
    const after = reduce(
      emptyVault(now),
      { type: 'add', draft: readDraft('买咖啡', now), origin: 'orb', day: '2026-12-11' },
      now,
    )
    expect(first(after)).toMatchObject({ bucket: 'plan', plan: { day: '2026-12-11', minute: null } })
  })

  it('lets a written date win over the given day', () => {
    const after = reduce(
      emptyVault(now),
      { type: 'add', draft: readDraft('明天 交稿', now), origin: 'main', day: '2026-12-11' },
      now,
    )
    expect(first(after).plan.day).toBe('2026-12-12')
  })
})

describe('toggle', () => {
  it('marks done and stamps the time', () => {
    const vault = withTasks('写周报')
    const done = reduce(vault, { type: 'toggle', id: first(vault).id }, now)
    expect(first(done)).toMatchObject({ bucket: 'done' })
    expect(first(done).trail.done).toBeTruthy()
    expect(first(done).rev).toBe(2)
  })

  it('restores back into the inbox when it never had a day', () => {
    const vault = withTasks('写周报')
    const done = reduce(vault, { type: 'toggle', id: first(vault).id }, now)
    const back = reduce(done, { type: 'toggle', id: first(vault).id }, now)
    expect(first(back)).toMatchObject({ bucket: 'inbox' })
    expect(first(back).trail.done).toBeNull()
  })

  it('archives immediately when the preference says so', () => {
    const vault = withTasks('写周报')
    vault.prefs = { ...vault.prefs, autoArchive: 'immediately' }
    const done = reduce(vault, { type: 'toggle', id: first(vault).id }, now)
    expect(first(done).bucket).toBe('shelf')
  })
})

describe('edit', () => {
  it('moves an inbox record to the plan bucket once a day is set', () => {
    const vault = withTasks('写周报')
    const edited = reduce(vault, { type: 'edit', id: first(vault).id, patch: { day: '2026-12-12' } }, now)
    expect(first(edited)).toMatchObject({ bucket: 'plan', plan: { day: '2026-12-12', minute: null } })
  })

  it('drops back to the inbox when the day is cleared', () => {
    const vault = withTasks('明天 交稿')
    const edited = reduce(vault, { type: 'edit', id: first(vault).id, patch: { day: null } }, now)
    expect(first(edited)).toMatchObject({ bucket: 'inbox', plan: { day: null, minute: null } })
  })

  it('clears the clock when the day goes away', () => {
    const vault = withTasks('明天 14:00 交稿')
    const edited = reduce(vault, { type: 'edit', id: first(vault).id, patch: { day: null } }, now)
    expect(first(edited).plan.minute).toBeNull()
  })

  it('updates weight and text but ignores an empty title', () => {
    const vault = withTasks('写周报')
    const edited = reduce(vault, { type: 'edit', id: first(vault).id, patch: { weight: 3, text: '   ' } }, now)
    expect(first(edited)).toMatchObject({ weight: 3, text: '写周报' })
  })

  it('leaves a settled record in place when only the day changes', () => {
    const vault = withTasks('写周报')
    const done = reduce(vault, { type: 'toggle', id: first(vault).id }, now)
    const edited = reduce(done, { type: 'edit', id: first(vault).id, patch: { day: '2026-12-20' } }, now)
    expect(first(edited).bucket).toBe('done')
    expect(first(edited).plan.day).toBe('2026-12-20')
  })
})

describe('move / shelve / drop / revive', () => {
  it('moves a record to today', () => {
    const vault = withTasks('写周报')
    const moved = reduce(vault, { type: 'move', id: first(vault).id, to: 'today' }, now)
    expect(first(moved)).toMatchObject({ bucket: 'plan', plan: { day: '2026-12-11' } })
  })

  it('moves a record back to the inbox', () => {
    const vault = withTasks('明天 交稿')
    const moved = reduce(vault, { type: 'move', id: first(vault).id, to: 'inbox' }, now)
    expect(first(moved)).toMatchObject({ bucket: 'inbox', plan: { day: null, minute: null } })
  })

  it('shelves and revives', () => {
    const vault = withTasks('写周报')
    const shelved = reduce(vault, { type: 'shelve', id: first(vault).id }, now)
    expect(first(shelved).bucket).toBe('shelf')
    expect(first(shelved).trail.shelved).toBeTruthy()
    expect(first(reduce(shelved, { type: 'revive', id: first(vault).id }, now)).bucket).toBe('inbox')
  })

  it('drops into the trash and purges one record', () => {
    const vault = withTasks('写周报')
    const dropped = reduce(vault, { type: 'drop', id: first(vault).id }, now)
    expect(first(dropped).bucket).toBe('trash')
    expect(reduce(dropped, { type: 'purge', id: first(vault).id }, now).tasks).toEqual([])
  })

  it('empties the whole trash', () => {
    const vault = withTasks('甲', '乙')
    const dropped = vault.tasks.reduce((acc, task) => reduce(acc, { type: 'drop', id: task.id }, now), vault)
    expect(reduce(dropped, { type: 'clear-trash' }, now).tasks).toEqual([])
  })
})

describe('pin and rank', () => {
  it('flips the pin flag', () => {
    const vault = withTasks('写周报')
    expect(first(reduce(vault, { type: 'pin', id: first(vault).id }, now)).pinned).toBe(true)
  })

  it('drops a record between its new neighbours', () => {
    const vault = withTasks('甲', '乙', '丙')
    const [a, b, c] = vault.tasks
    const moved = reduce(vault, { type: 'rank', id: c.id, beforeId: b.id }, now)
    const ranked = moved.tasks.find((task) => task.id === c.id)!
    expect(ranked.rank).toBeGreaterThan(a.rank)
    expect(ranked.rank).toBeLessThan(b.rank)
  })

  it('appends to the end when no neighbour is given', () => {
    const vault = withTasks('甲', '乙')
    const [a, b] = vault.tasks
    const moved = reduce(vault, { type: 'rank', id: a.id, beforeId: null }, now)
    expect(moved.tasks.find((task) => task.id === a.id)!.rank).toBeGreaterThan(b.rank)
  })

  it('reorders unpinned tasks cleanly even when pinned tasks have larger historical ranks', () => {
    let vault = emptyVault(now)
    vault = reduce(vault, { type: 'add', draft: readDraft('背单词', now), origin: 'main' }, now)
    vault = reduce(vault, { type: 'pin', id: vault.tasks[0].id }, now)
    vault = reduce(vault, { type: 'add', draft: readDraft('roversea', now), origin: 'main' }, now)
    vault = reduce(vault, { type: 'add', draft: readDraft('新任务', now), origin: 'main' }, now)
    const [, roversea, newest] = vault.tasks
    // Drag newest (currently first unpinned) after roversea (to the bottom)
    const moved = reduce(vault, { type: 'rank', id: newest.id, beforeId: null }, now)
    const unpinned = moved.tasks.filter((t) => !t.pinned).sort((x, y) => x.rank - y.rank)
    expect(unpinned.map((t) => t.text)).toEqual(['roversea', '新任务'])
    expect(unpinned[0].id).toBe(roversea.id)
  })
})

describe('prefs and replace', () => {
  it('merges a preference patch', () => {
    const vault = reduce(emptyVault(now), { type: 'prefs', patch: { theme: 'dark' } }, now)
    expect(vault.prefs.theme).toBe('dark')
    expect(vault.prefs.accentColor).toBe('#b5432a')
  })

  it('swaps the whole vault', () => {
    const replacement = withTasks('新的一页')
    expect(reduce(emptyVault(now), { type: 'replace', vault: replacement }, now)).toBe(replacement)
  })

  it('ignores an unknown command shape', () => {
    const vault = emptyVault(now)
    expect(reduce(vault, { type: 'nope' } as unknown as Command, now)).toBe(vault)
  })
})

describe('drop-many', () => {
  it('moves every given id into the trash in one command', () => {
    const vault = withTasks('一', '二', '三')
    const ids = vault.tasks.slice(0, 2).map((task) => task.id)
    const after = reduce(vault, { type: 'drop-many', ids }, now)
    expect(after.tasks.filter((task) => task.bucket === 'trash')).toHaveLength(2)
    expect(after.tasks[2].bucket).toBe('inbox')
    for (const task of after.tasks.slice(0, 2)) {
      expect(task.trail.dropped).toBeTruthy()
      expect(task.trail.touched).toBeTruthy()
      expect(task.rev).toBe(2)
    }
  })

  it('returns the same vault for an empty or already-trashed selection', () => {
    const vault = withTasks('一')
    expect(reduce(vault, { type: 'drop-many', ids: [] }, now)).toBe(vault)
    const trashed = reduce(vault, { type: 'drop', id: first(vault).id }, now)
    const again = reduce(trashed, { type: 'drop-many', ids: [first(vault).id] }, now)
    expect(again.tasks).toBe(trashed.tasks)
  })

  it('never mutates the previous vault', () => {
    const vault = withTasks('一', '二')
    const after = reduce(vault, { type: 'drop-many', ids: vault.tasks.map((task) => task.id) }, now)
    expect(vault.tasks.every((task) => task.bucket === 'inbox')).toBe(true)
    expect(after).not.toBe(vault)
  })
})

describe('carryover resolution', () => {
  const nextDay = new Date(2026, 11, 12, 9, 0, 0)

  it('keep-carryover moves overdue planned tasks to today', () => {
    let vault = emptyVault(now)
    vault = reduce(vault, { type: 'add', draft: readDraft('今天 昨日遗留', now), origin: 'main' }, now)
    const kept = reduce(vault, { type: 'keep-carryover' }, nextDay)
    expect(kept.tasks[0].bucket).toBe('plan')
    expect(kept.tasks[0].plan.day).toBe('2026-12-12')
  })

  it('clear-carryover shelves overdue planned tasks without deleting them', () => {
    let vault = emptyVault(now)
    vault = reduce(vault, { type: 'add', draft: readDraft('今天 昨日遗留', now), origin: 'main' }, now)
    vault = reduce(vault, { type: 'add', draft: readDraft('今天 今日新建', nextDay), origin: 'main' }, nextDay)
    const cleared = reduce(vault, { type: 'clear-carryover' }, nextDay)
    expect(cleared.tasks[0].bucket).toBe('shelf')
    expect(cleared.tasks[1].bucket).toBe('plan')
  })
})
