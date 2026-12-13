import { describe, expect, it } from 'vitest'
import { readDraft } from '@/core/parse'
import { SCHEMA_ID } from '@/core/schema'
import { archiveSettled, emptyVault, isLegacyArchive, makeTask, purgeExpiredTrash, readVault, RETENTION_DAYS, rollDailyTasks } from '@/core/vault'

const now = new Date(2026, 11, 11, 9, 0, 0)

describe('emptyVault', () => {
  it('carries the schema id and the two seed lists', () => {
    const vault = emptyVault(now)
    expect(vault.schema).toBe(SCHEMA_ID)
    expect(vault.tasks).toEqual([])
    expect(vault.lists.map((list) => list.id)).toEqual(['inbox', 'today'])
    expect(vault.prefs.autoArchive).toBe('next-day')
  })
})

describe('makeTask', () => {
  it('puts an undated task in the inbox', () => {
    const task = makeTask(readDraft('买咖啡', now), 'main', now)
    expect(task).toMatchObject({ text: '买咖啡', bucket: 'inbox', plan: { day: null, minute: null } })
  })

  it('plans a dated task for that day', () => {
    const task = makeTask(readDraft('明天 交稿', now), 'orb', now)
    expect(task?.bucket).toBe('plan')
    expect(task?.plan).toEqual({ day: '2026-12-12', minute: null })
  })

  it('assumes today when only a clock time is given', () => {
    const task = makeTask(readDraft('15:00 打电话', now), 'capture', now)
    expect(task?.plan).toEqual({ day: '2026-12-11', minute: 900 })
  })

  it('rejects empty input', () => {
    expect(makeTask(readDraft('   ', now), 'main', now)).toBeNull()
  })

  it('falls back to the view’s day when no date is written', () => {
    const task = makeTask(readDraft('买咖啡', now), 'orb', now, '2026-12-11')
    expect(task).toMatchObject({ bucket: 'plan', plan: { day: '2026-12-11', minute: null } })
  })

  it('keeps a written date even when a fallback day is given', () => {
    const task = makeTask(readDraft('明天 交稿', now), 'main', now, '2026-12-11')
    expect(task?.plan.day).toBe('2026-12-12')
  })
})

describe('readVault', () => {
  it('returns an empty vault for garbage', () => {
    expect(readVault(null, now).tasks).toEqual([])
    expect(readVault('nope', now).tasks).toEqual([])
  })

  it('reads a current-schema vault as is', () => {
    const vault = emptyVault(now)
    const task = makeTask(readDraft('保留我', now), 'main', now)!
    vault.tasks = [task]
    const restored = readVault(JSON.parse(JSON.stringify(vault)), now)
    expect(restored.tasks[0]).toMatchObject({ id: task.id, text: '保留我', bucket: 'inbox' })
  })

  it('translates the legacy version 1 layout', () => {
    const legacy = {
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z',
      settings: { autoArchive: 'never', accentColor: '#123456' },
      lists: [{ id: 'inbox', name: '收集箱', color: '#aaa', icon: 'inbox', sortOrder: 0, deletedAt: null }],
      tasks: [{
        id: 'legacy-1',
        title: '旧任务',
        notes: '备注',
        status: 'active',
        priority: 2,
        listId: 'today',
        tags: ['工作'],
        scheduledDate: '2026-12-05',
        dueAt: new Date(2026, 11, 5, 10, 30).toISOString(),
        completedAt: null,
        archivedAt: null,
        deletedAt: null,
        sortOrder: 42,
        pinned: true,
        source: 'quick-capture',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
        revision: 7,
      }],
    }

    const vault = readVault(legacy, now)
    expect(vault.tasks).toHaveLength(1)
    expect(vault.tasks[0]).toMatchObject({
      id: 'legacy-1',
      text: '旧任务',
      detail: '备注',
      bucket: 'plan',
      weight: 2,
      labels: ['工作'],
      rank: 42,
      pinned: true,
      origin: 'capture',
      rev: 7,
      plan: { day: '2026-12-05', minute: 630 },
    })
    expect(vault.prefs.autoArchive).toBe('never')
    expect(vault.prefs.accentColor).toBe('#123456')
    expect(vault.prefs.theme).toBe('system')
  })

  it('drops legacy tasks without id or title', () => {
    const vault = readVault({ version: 1, tasks: [{ id: '', title: '无主' }, { id: 'x', title: '  ' }] }, now)
    expect(vault.tasks).toEqual([])
  })

  it('ignores unknown pref keys and keeps defaults', () => {
    const vault = readVault({ schema: SCHEMA_ID, tasks: [], prefs: { nonsense: 1, theme: 'dark' } }, now)
    expect(vault.prefs.theme).toBe('dark')
    expect('nonsense' in vault.prefs).toBe(false)
  })

  it('moves the previous generation default hotkeys off ⌘⇧', () => {
    const vault = readVault(
      {
        schema: SCHEMA_ID,
        tasks: [],
        prefs: {
          quickCaptureShortcut: 'CommandOrControl+Shift+Space',
          floatingShortcut: 'CmdOrCtrl+Shift+T',
          mainWindowShortcut: 'CommandOrControl+Shift+O',
          clickThroughShortcut: 'CommandOrControl+Shift+L',
        },
      },
      now,
    )
    expect(vault.prefs.quickCaptureShortcut).toBe('Alt+Shift+Space')
    expect(vault.prefs.floatingShortcut).toBe('Alt+Shift+T')
    expect(vault.prefs.mainWindowShortcut).toBe('Alt+Shift+O')
    expect(vault.prefs.clickThroughShortcut).toBe('Alt+Shift+L')
  })

  it('leaves a customised hotkey alone', () => {
    const vault = readVault(
      { schema: SCHEMA_ID, tasks: [], prefs: { quickCaptureShortcut: 'Control+Alt+J' } },
      now,
    )
    expect(vault.prefs.quickCaptureShortcut).toBe('Control+Alt+J')
  })
})

describe('archiveSettled', () => {
  const settled = (doneAt: string) => {
    const vault = emptyVault(now)
    const task = makeTask(readDraft('已完成的事', now), 'main', now)!
    vault.tasks = [{ ...task, bucket: 'done', trail: { ...task.trail, done: doneAt } }]
    return vault
  }

  it('shelves yesterday’s finished work under the next-day policy', () => {
    const vault = archiveSettled(settled('2026-12-10T12:00:00.000Z'), now)
    expect(vault.tasks[0].bucket).toBe('shelf')
    expect(vault.tasks[0].trail.shelved).toBeTruthy()
  })

  it('leaves today’s finished work alone', () => {
    const vault = archiveSettled(settled('2026-12-11T01:00:00.000Z'), now)
    expect(vault.tasks[0].bucket).toBe('done')
  })

  it('respects the never policy', () => {
    const source = settled('2020-01-01T00:00:00.000Z')
    source.prefs = { ...source.prefs, autoArchive: 'never' }
    expect(archiveSettled(source, now).tasks[0].bucket).toBe('done')
  })

  it('keeps the same object when nothing changes', () => {
    const source = settled('2026-12-11T01:00:00.000Z')
    expect(archiveSettled(source, now)).toBe(source)
  })
})

describe('renamed schema', () => {
  const legacy = {
    schema: 'liubai.todo/2',
    savedAt: '2026-12-11T10:00:00.000Z',
    tasks: [
      {
        id: 'a1',
        text: '改名前的任务',
        detail: '',
        bucket: 'inbox',
        weight: 0,
        labels: [],
        plan: { day: null, minute: null },
        rank: 1000,
        pinned: false,
        origin: 'main',
        rev: 1,
        trail: { created: '2026-12-11T01:00:00.000Z', touched: '2026-12-11T01:00:00.000Z', done: null, shelved: null, dropped: null },
      },
    ],
    lists: [],
    prefs: {},
  }

  it('reads an archive written before the rename', () => {
    const vault = readVault(legacy, now)
    expect(vault.tasks).toHaveLength(1)
    expect(vault.tasks[0].text).toBe('改名前的任务')
    expect(vault.schema).toBe(SCHEMA_ID)
  })

  it('marks it as legacy so it gets rewritten with the new id', () => {
    expect(isLegacyArchive(legacy)).toBe(true)
    expect(isLegacyArchive({ schema: SCHEMA_ID, tasks: [] })).toBe(false)
  })
})

describe('purgeExpiredTrash', () => {
  function trashed(text: string, dropped: Date) {
    const task = makeTask(readDraft(text, now), 'main', now)!
    return {
      ...task,
      bucket: 'trash' as const,
      trail: { ...task.trail, dropped: dropped.toISOString() },
    }
  }

  const iso = (day: number, hour = 9) => new Date(2026, 11, day, hour).toISOString()

  it('keeps only what is still inside the retention window', () => {
    const vault = {
      ...emptyVault(now),
      tasks: [trashed('十天前', new Date(2026, 11, 1)), trashed('昨天', new Date(2026, 11, 10))],
    }
    const after = purgeExpiredTrash(vault, now)
    expect(after.tasks.map((task) => task.text)).toEqual(['昨天'])
  })

  it('returns the same vault when nothing expired', () => {
    const vault = { ...emptyVault(now), tasks: [trashed('今天刚丢', new Date(2026, 11, 11))] }
    expect(purgeExpiredTrash(vault, now)).toBe(vault)
  })

  it('never touches tasks outside the trash', () => {
    const task = makeTask(readDraft('还活着', now), 'main', now)!
    const vault = { ...emptyVault(now), tasks: [task] }
    expect(purgeExpiredTrash(vault, now)).toBe(vault)
  })

  it('keeps a record whose dropped timestamp is malformed', () => {
    const task = trashed('时间坏了', new Date(2026, 11, 1))
    const vault = { ...emptyVault(now), tasks: [{ ...task, trail: { ...task.trail, dropped: 'nope' } }] }
    expect(purgeExpiredTrash(vault, now)).toBe(vault)
  })

  it('offers exactly the five retention windows', () => {
    expect(Object.values(RETENTION_DAYS)).toEqual([1, 3, 7, 30, 60])
  })

  it('honours the chosen window', () => {
    // 12-09 的记录：1 天档该删，3 天档还留着。
    const vault = { ...emptyVault(now), tasks: [trashed('前天', new Date(2026, 11, 9))] }
    const short = { ...vault, prefs: { ...vault.prefs, trashRetention: '1-day' as const } }
    const long = { ...vault, prefs: { ...vault.prefs, trashRetention: '3-days' as const } }
    expect(purgeExpiredTrash(short, now).tasks).toHaveLength(0)
    expect(purgeExpiredTrash(long, now)).toBe(long)
  })

  it('does not confuse drop time with completion time', () => {
    const task = trashed('刚丢掉', new Date(2026, 11, 11))
    const vault = {
      ...emptyVault(now),
      tasks: [{ ...task, trail: { ...task.trail, done: iso(1) } }],
      prefs: { ...emptyVault(now).prefs, trashRetention: '1-day' as const },
    }
    expect(purgeExpiredTrash(vault, now)).toBe(vault)
  })
})

describe('rollDailyTasks', () => {
  it('revives a completed daily task back into today’s open tasks right after midnight 00:00', () => {
    const day1 = new Date(2026, 11, 11, 21, 30, 0)
    const afterMidnight = new Date(2026, 11, 12, 0, 0, 5)
    const task = makeTask(readDraft('每天 背单词', day1), 'main', day1)!
    const completed = {
      ...task,
      bucket: 'done' as const,
      trail: { ...task.trail, done: day1.toISOString() },
    }
    const vault = { ...emptyVault(day1), tasks: [completed] }

    expect(rollDailyTasks(vault, new Date(2026, 11, 11, 23, 59, 0))).toBe(vault)
    expect(archiveSettled(vault, afterMidnight)).toBe(vault)

    const rolled = rollDailyTasks(vault, afterMidnight)
    expect(rolled.tasks[0]).toMatchObject({
      text: '背单词',
      bucket: 'plan',
      repeat: 'daily',
      plan: { day: '2026-12-12', minute: null },
      trail: { done: null, shelved: null },
    })
  })

  it('advances an unfinished daily task to today without reviving trashed ones', () => {
    const day1 = new Date(2026, 11, 11, 9, 0, 0)
    const day2 = new Date(2026, 11, 12, 0, 1, 0)
    const open = makeTask(readDraft('每天 晨跑', day1), 'main', day1)!
    const dropped = {
      ...makeTask(readDraft('每天 旧习惯', day1), 'main', day1)!,
      bucket: 'trash' as const,
      trail: { ...open.trail, dropped: day1.toISOString() },
    }
    const vault = { ...emptyVault(day1), tasks: [open, dropped] }
    const rolled = rollDailyTasks(vault, day2)
    expect(rolled.tasks[0].plan.day).toBe('2026-12-12')
    expect(rolled.tasks[1].bucket).toBe('trash')
  })
})
