import { describe, expect, it } from 'vitest'
import { readDraft } from '@/core/parse'

const now = new Date(2026, 11, 11, 9, 0, 0) // 2026-12-11 周五

describe('readDraft', () => {
  it('takes plain words as the body', () => {
    expect(readDraft('写周报', now)).toEqual({
      text: '写周报',
      labels: [],
      weight: 0,
      day: null,
      minute: null,
      repeat: 'none',
      pinned: false,
    })
  })

  it('reads leading exclamation marks as weight', () => {
    expect(readDraft('!! 修线上问题', now).weight).toBe(2)
    expect(readDraft('!!!修线上问题', now)).toMatchObject({ weight: 3, text: '修线上问题' })
    expect(readDraft('!!!! 别当真', now).weight).toBe(3)
  })

  it('moves day words out of the body', () => {
    const draft = readDraft('明天 交设计稿', now)
    expect(draft.text).toBe('交设计稿')
    expect(draft.day).toBe('2026-12-12')
  })

  it('keeps only the first day marker', () => {
    const draft = readDraft('今天 明天 两件事', now)
    expect(draft.day).toBe('2026-12-11')
    expect(draft.text).toBe('明天 两件事')
  })

  it('maps weekdays to the next occurrence', () => {
    expect(readDraft('周五 复盘', now).day).toBe('2026-12-18')
    expect(readDraft('周日 休息', now).day).toBe('2026-12-13')
    expect(readDraft('星期五 复盘', now).day).toBe('2026-12-18')
  })

  it('reads a clock time as minutes of the day', () => {
    const draft = readDraft('14:30 开会', now)
    expect(draft.minute).toBe(870)
    expect(draft.text).toBe('开会')
  })

  it('ignores impossible clock values', () => {
    const draft = readDraft('25:00 睡觉', now)
    expect(draft.minute).toBeNull()
    expect(draft.text).toBe('25:00 睡觉')
  })

  it('collects labels and drops duplicates', () => {
    const draft = readDraft('#工作 #工作 交稿 #设计', now)
    expect(draft.labels).toEqual(['工作', '设计'])
    expect(draft.text).toBe('交稿')
  })

  it('handles every marker at once', () => {
    const draft = readDraft('! 后天 09:15 #会议 对齐排期', now)
    expect(draft).toEqual({
      text: '对齐排期',
      labels: ['会议'],
      weight: 1,
      day: '2026-12-13',
      minute: 555,
      repeat: 'none',
      pinned: false,
    })
  })

  it('parses daily fixed and pinned keywords', () => {
    const draft = readDraft('每天 置顶 背单词', now)
    expect(draft).toEqual({
      text: '背单词',
      labels: [],
      weight: 0,
      day: '2026-12-11',
      minute: null,
      repeat: 'daily',
      pinned: true,
    })
  })

  it('keeps punctuation attached to the body', () => {
    expect(readDraft('买咖啡，顺便带糖。', now).text).toBe('买咖啡，顺便带糖。')
  })
})
