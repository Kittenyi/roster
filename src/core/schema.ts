/**
 * 册（Roster）的持久化契约。
 *
 * 记录只描述「这一件事现在处在哪个阶段」，不保存派生状态：
 * 是否逾期、今天还剩几件，全部由 select 层在读取时算出来。
 */

/** 存档标识。改动字段语义时递增末尾数字，并在 vault.ts 里补一条迁移。 */
export const SCHEMA_ID = 'roster.vault/3'

/** 标识的族名，用来判断「是不是自家的存档」。 */
export const SCHEMA_FAMILY = 'roster.vault/'

/** 改名前写出的标识。读到这些一律按新结构重写，用户不用管。 */
export const LEGACY_SCHEMA_PREFIXES = ['liubai.todo/']

/** 一件事情的五个去处。 */
export type Bucket = 'inbox' | 'plan' | 'done' | 'shelf' | 'trash'

/** 0 = 不标优先级，3 = 最急。 */
export type Weight = 0 | 1 | 2 | 3

/** 重复周期：none = 单次任务，daily = 每日固定（次日 00:00 自动回到今日待完成）。 */
export type Repeat = 'none' | 'daily'

/** 这条记录从哪个入口进来，只用于统计与回溯。 */
export type Origin = 'capture' | 'main' | 'orb' | 'import'

/** 计划时间：哪一天（YYYY-MM-DD）+ 当天第几分钟（0–1439），两者都可空。 */
export interface Plan {
  day: string | null
  minute: number | null
}

/** 四个时间戳各自只回答一个问题：什么时候进来、什么时候动过、什么时候完成/收起/丢弃。 */
export interface Trail {
  created: string
  touched: string
  done: string | null
  shelved: string | null
  dropped: string | null
}

export interface TaskRecord {
  id: string
  /** 正文，一行。 */
  text: string
  /** 备注，可为空。 */
  detail: string
  bucket: Bucket
  weight: Weight
  labels: string[]
  plan: Plan
  /** 同一列表内的手工次序，越小越靠前。 */
  rank: number
  pinned: boolean
  repeat: Repeat
  origin: Origin
  /** 每次写入自增，用于判断两条记录谁更新。 */
  rev: number
  trail: Trail
}

export interface ListRecord {
  id: string
  name: string
  /** 颜色值，界面直接用。 */
  tone: string
  /** 图标名，界面自己映射成组件。 */
  glyph: string
  order: number
  dropped: boolean
}

/** 回收站里一条记录最多留多久，到期自动永久清除。 */
export type TrashRetention = '1-day' | '3-days' | '7-days' | '30-days' | '60-days'

/** 用户偏好。键名同时是 Rust 侧 `desktop_apply` 的入参名，改动需两端一起改。 */
export interface Prefs {
  quickCaptureShortcut: string
  floatingShortcut: string
  mainWindowShortcut: string
  clickThroughShortcut: string
  autoArchive: 'immediately' | 'next-day' | '7-days' | 'never'
  trashRetention: TrashRetention
  launchAtLogin: boolean
  showFloatingOnLaunch: boolean
  minimizeToTray: boolean
  floatingAlwaysOnTop: boolean
  floatingOpacity: number
  floatingHoverOpacity: number
  floatingCompact: boolean
  floatingLocked: boolean
  floatingClickThrough: boolean
  showCompletedInFloating: boolean
  theme: 'system' | 'light' | 'dark'
  accentColor: string
  draftRecovery: boolean
  /** 界面缩放倍率，1 = 100%；⌘+ / ⌘- / ⌘0 调整，范围见 core/zoom.ts。 */
  uiZoom: number
}

/** 落盘时的完整信封。 */
export interface Vault {
  schema: string
  savedAt: string
  tasks: TaskRecord[]
  lists: ListRecord[]
  prefs: Prefs
}

export const PREF_DEFAULTS: Prefs = {
  quickCaptureShortcut: 'Alt+Shift+Space',
  floatingShortcut: 'Alt+Shift+T',
  mainWindowShortcut: 'Alt+Shift+O',
  clickThroughShortcut: 'Alt+Shift+L',
  autoArchive: 'next-day',
  trashRetention: '7-days',
  launchAtLogin: false,
  showFloatingOnLaunch: true,
  minimizeToTray: true,
  floatingAlwaysOnTop: true,
  floatingOpacity: 0.82,
  floatingHoverOpacity: 0.98,
  floatingCompact: false,
  floatingLocked: false,
  floatingClickThrough: false,
  showCompletedInFloating: true,
  theme: 'system',
  accentColor: '#b5432a',
  draftRecovery: true,
  uiZoom: 1,
}

const EPOCH = new Date(0).toISOString()

export const LIST_SEED: ListRecord[] = [
  { id: 'inbox', name: '收集箱', tone: '#b3aa9e', glyph: 'inbox', order: 0, dropped: false },
  { id: 'today', name: '今天', tone: '#b5432a', glyph: 'sun', order: 1, dropped: false },
]

/** 界面里「已完成」的判定只看 bucket，不再散落 status 字符串。 */
export const isDone = (task: TaskRecord): boolean => task.bucket === 'done' || task.bucket === 'shelf'
export const isOpen = (task: TaskRecord): boolean => task.bucket === 'inbox' || task.bucket === 'plan'
export const isAlive = (task: TaskRecord): boolean => task.bucket !== 'trash'

export { EPOCH }
