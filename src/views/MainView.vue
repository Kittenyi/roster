<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  Archive,
  Check,
  ChevronDown,
  Clipboard,
  Inbox,
  MoreHorizontal,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  Undo2,
} from 'lucide-vue-next'
import { useTodoStore, type TaskView } from '@/store/todo'
import type { TrashRetention } from '@/core/schema'
import QuickAdd from '@/components/QuickAdd.vue'
import TaskRow from '@/components/TaskRow.vue'
import SettingsPanel from '@/components/SettingsPanel.vue'
import ClipboardView from '@/views/ClipboardView.vue'

const store = useTodoStore()
type ViewKey = 'today' | 'inbox' | 'all' | 'completed' | 'archived' | 'deleted' | 'settings' | 'clipboard'
const activeView = ref<ViewKey>('today')
const search = ref('')
const showCompleted = ref(true)
type StatusFilter = 'all' | 'open' | 'completed'
type PriorityFilter = 'all' | 0 | 1 | 2 | 3
type SortMode = 'smart' | 'newest' | 'due' | 'title'
const statusFilter = ref<StatusFilter>('all')
const priorityFilter = ref<PriorityFilter>('all')
const pinnedOnly = ref(false)
const sortMode = ref<SortMode>('smart')
const filterOpen = ref(false)
const moreOpen = ref(false)
const clearDeletedDialogOpen = ref(false)
const clearingDeleted = ref(false)
const actionsElement = ref<HTMLElement | null>(null)
const selecting = ref(false)
const selectedIds = ref<string[]>([])

const retentionOptions: Array<{ value: TrashRetention; label: string }> = [
  { value: '1-day', label: '1 天' },
  { value: '3-days', label: '3 天' },
  { value: '7-days', label: '7 天' },
  { value: '30-days', label: '30 天' },
  { value: '60-days', label: '60 天' },
]

const nav = [
  { key: 'today' as const, label: '今天' },
  { key: 'inbox' as const, label: '收集箱' },
  { key: 'all' as const, label: '全部' },
  { key: 'completed' as const, label: '已完成' },
  { key: 'archived' as const, label: '归档' },
  { key: 'deleted' as const, label: '回收站' },
]

const titles: Record<ViewKey, { title: string; eyebrow: string; subtitle: string }> = {
  today: { title: '今天', eyebrow: '', subtitle: '专注当下，一件一件完成。' },
  inbox: { title: '收集箱', eyebrow: '未安排', subtitle: '先记下来，稍后再决定什么时候做。' },
  all: { title: '全部任务', eyebrow: '进行中', subtitle: '所有还没落地的事项。' },
  completed: { title: '已完成', eyebrow: '历史', subtitle: '每一步都值得被记住。' },
  archived: { title: '归档', eyebrow: '安静存放', subtitle: '完成之后，收进抽屉里。' },
  deleted: { title: '回收站', eyebrow: '可恢复', subtitle: '删除的任务会先在这里停留。' },
  settings: { title: '设置', eyebrow: '偏好', subtitle: '让册更适合你的工作方式。' },
  clipboard: { title: '剪贴板', eyebrow: '暂存', subtitle: '把刚复制的内容放在手边。' },
}

const todayLabel = computed(() => {
  const now = new Date()
  const date = now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })
  const weekday = now.toLocaleDateString('zh-CN', { weekday: 'long' })
  return `${date} · ${weekday}`
})

const sourceTasks = computed<TaskView[]>(() => {
  switch (activeView.value) {
    case 'today':
      return store.todayTasks
    case 'inbox':
      return store.inboxTasks
    case 'all':
      return store.openTasks
    case 'completed':
      return store.doneTasks
    case 'archived':
      return store.shelfTasks
    case 'deleted':
      return store.trashTasks
    default:
      return []
  }
})

const currentTasks = computed<TaskView[]>(() => {
  let result = [...sourceTasks.value]
  if (statusFilter.value === 'open') {
    result = result.filter((task) => task.bucket === 'inbox' || task.bucket === 'plan')
  } else if (statusFilter.value === 'completed') {
    result = result.filter((task) => task.bucket === 'done')
  }
  if (priorityFilter.value !== 'all') result = result.filter((task) => task.weight === priorityFilter.value)
  if (pinnedOnly.value) result = result.filter((task) => task.pinned)

  const needle = search.value.trim().toLocaleLowerCase()
  if (needle) {
    result = result.filter((task) => `${task.text} ${task.detail} ${task.labels.join(' ')}`.toLocaleLowerCase().includes(needle))
  }

  const pinFirst = (a: TaskView, b: TaskView) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1)
  if (sortMode.value === 'newest') {
    result.sort((a, b) => pinFirst(a, b) || b.created.localeCompare(a.created))
  } else if (sortMode.value === 'due') {
    const key = (task: TaskView) => `${task.day ?? '9999-12-31'} ${String(task.minute ?? 9999).padStart(4, '0')}`
    result.sort((a, b) => pinFirst(a, b) || key(a).localeCompare(key(b)))
  } else if (sortMode.value === 'title') {
    result.sort((a, b) => pinFirst(a, b) || a.text.localeCompare(b.text, 'zh-CN'))
  }
  return result
})

const openTasks = computed(() => currentTasks.value.filter((task) => task.bucket === 'inbox' || task.bucket === 'plan'))
const doneTasks = computed(() => currentTasks.value.filter((task) => task.bucket === 'done'))
const todayDoneCount = computed(() => store.todayTasks.filter((task) => task.done).length)
const activeFilterCount = computed(() => (
  Number(statusFilter.value !== 'all') + Number(priorityFilter.value !== 'all') + Number(pinnedOnly.value)
))
const showList = computed(() => !['settings', 'clipboard', 'archived', 'deleted'].includes(activeView.value))

const sortLabels: Record<SortMode, string> = {
  smart: '智能排序',
  newest: '最近创建',
  due: '截止时间',
  title: '任务名称',
}

function switchView(key: ViewKey) {
  activeView.value = key
  search.value = ''
  resetFilters()
  filterOpen.value = false
  moreOpen.value = false
  clearDeletedDialogOpen.value = false
  stopSelecting()
}

function startSelecting() {
  showCompleted.value = true
  selecting.value = true
  selectedIds.value = []
}

function stopSelecting() {
  selecting.value = false
  selectedIds.value = []
}

function toggleSelection(id: string) {
  const ids = selectedIds.value
  selectedIds.value = ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
}

function selectAllCompleted() {
  selectedIds.value = doneTasks.value.map((task) => task.id)
}

function dropSelected() {
  if (!selectedIds.value.length) return
  store.dropMany(selectedIds.value)
  stopSelecting()
}

function setRetention(value: TrashRetention) {
  store.setPrefs({ trashRetention: value })
}

async function confirmClearDeleted() {
  clearingDeleted.value = true
  try {
    await store.clearTrash()
    clearDeletedDialogOpen.value = false
  } finally {
    clearingDeleted.value = false
  }
}

function toggleFilter() {
  filterOpen.value = !filterOpen.value
  moreOpen.value = false
}

function toggleMore() {
  moreOpen.value = !moreOpen.value
  filterOpen.value = false
}

function resetFilters() {
  statusFilter.value = 'all'
  priorityFilter.value = 'all'
  pinnedOnly.value = false
}

function setSort(mode: SortMode) {
  sortMode.value = mode
  moreOpen.value = false
}

function closeActionMenus(event: MouseEvent) {
  if (!actionsElement.value?.contains(event.target as Node)) {
    filterOpen.value = false
    moreOpen.value = false
  }
}

function closeActionMenusOnEscape(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z') {
    const target = event.target as HTMLElement | null
    if (!target?.closest('input, textarea, select, [contenteditable="true"]') && store.canUndo) {
      event.preventDefault()
      store.undo()
      return
    }
  }
  if (event.key !== 'Escape') return
  filterOpen.value = false
  moreOpen.value = false
  if (selecting.value) stopSelecting()
  if (!clearingDeleted.value) clearDeletedDialogOpen.value = false
}

onMounted(() => {
  document.addEventListener('mousedown', closeActionMenus)
  document.addEventListener('keydown', closeActionMenusOnEscape)
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', closeActionMenus)
  document.removeEventListener('keydown', closeActionMenusOnEscape)
})
</script>

<template>
  <div class="main-shell">
    <header class="app-header" data-tauri-drag-region>
      <div class="app-header__lead" data-tauri-drag-region>
        <span class="wordmark">册</span>
        <span class="wordmark__sub">ROSTER</span>
      </div>

      <nav class="nav-tabs" aria-label="任务导航">
        <button
          v-for="item in nav"
          :key="item.key"
          type="button"
          class="nav-tab"
          :class="{ active: activeView === item.key }"
          @click="switchView(item.key)"
        >
          {{ item.label }}
          <span
            v-if="item.key === 'today' && (store.openTodayCount || todayDoneCount)"
            class="nav-tab__count"
            :title="`今天待完成 ${store.openTodayCount} · 已完成 ${todayDoneCount}`"
          >{{ store.openTodayCount }}<span v-if="todayDoneCount" class="nav-tab__count-done">+{{ todayDoneCount }}</span></span>
        </button>
      </nav>

      <div class="app-header__actions">
        <label v-if="showList" class="search-box">
          <Search :size="14" />
          <input v-model="search" type="search" placeholder="搜索" aria-label="搜索任务" />
        </label>
        <button
          type="button"
          class="header-button"
          :disabled="!store.canUndo"
          :title="store.canUndo ? `撤回：${store.undoLabel}（⌘Z）` : '暂无可撤回操作'"
          aria-label="撤回上一步"
          @click="store.undo()"
        >
          <Undo2 :size="16" />
        </button>
        <button
          type="button"
          class="header-button"
          :class="{ 'is-active': activeView === 'clipboard' }"
          title="剪贴板"
          aria-label="剪贴板"
          @click="switchView('clipboard')"
        >
          <Clipboard :size="16" />
        </button>
        <button
          type="button"
          class="header-button"
          :class="{ 'is-active': activeView === 'settings' }"
          title="设置"
          aria-label="设置"
          @click="switchView('settings')"
        >
          <Settings :size="16" />
        </button>
      </div>
    </header>

    <section class="content-panel">
      <div class="page-heading">
        <div class="page-heading__text">
          <p class="eyebrow">{{ activeView === 'today' ? todayLabel : titles[activeView].eyebrow }}</p>
          <h1>{{ titles[activeView].title }}</h1>
          <div v-if="activeView === 'today'" class="today-status-tabs" role="tablist" aria-label="今日任务状态">
            <button
              type="button"
              :class="{ active: statusFilter === 'all' }"
              @click="statusFilter = 'all'"
            >待完成 + 已完成 <span>{{ store.todayTasks.length }}</span></button>
            <button
              type="button"
              :class="{ active: statusFilter === 'open' }"
              @click="statusFilter = 'open'"
            >待完成 <span>{{ store.openTodayCount }}</span></button>
            <button
              type="button"
              :class="{ active: statusFilter === 'completed' }"
              @click="statusFilter = 'completed'"
            >已完成 <span>{{ todayDoneCount }}</span></button>
          </div>
          <p v-else class="page-heading__sub">{{ titles[activeView].subtitle }}</p>
        </div>
        <div v-if="showList || activeView === 'archived' || activeView === 'deleted'" ref="actionsElement" class="page-heading__actions">
          <button
            v-if="activeView === 'deleted'"
            class="ghost-button danger-button"
            type="button"
            :disabled="!store.trashTasks.length"
            @click="clearDeletedDialogOpen = true"
          >
            <Trash2 :size="14" />清空
          </button>
          <template v-if="showList">
            <div class="heading-action">
              <button
                class="ghost-button"
                :class="{ active: filterOpen || activeFilterCount > 0 }"
                type="button"
                :aria-expanded="filterOpen"
                aria-haspopup="menu"
                @click="toggleFilter"
              >
                <SlidersHorizontal :size="14" />筛选
                <span v-if="activeFilterCount" class="filter-count">{{ activeFilterCount }}</span>
              </button>
              <div v-if="filterOpen" class="heading-popover" role="menu">
                <template v-if="activeView === 'today'">
                  <div class="popover-heading">状态</div>
                  <button
                    v-for="option in ([['all', '全部'], ['open', '仅待办'], ['completed', '仅已完成']] as const)"
                    :key="option[0]"
                    type="button"
                    :class="{ selected: statusFilter === option[0] }"
                    @click="statusFilter = option[0]"
                  >
                    <span>{{ option[1] }}</span><Check v-if="statusFilter === option[0]" :size="13" />
                  </button>
                  <div class="popover-divider"></div>
                </template>
                <div class="popover-heading">优先级</div>
                <button
                  v-for="option in ([['all', '全部优先级'], [3, 'P3 紧急'], [2, 'P2 高'], [1, 'P1 普通'], [0, '无优先级']] as const)"
                  :key="option[0]"
                  type="button"
                  :class="{ selected: priorityFilter === option[0] }"
                  @click="priorityFilter = option[0]"
                >
                  <span>{{ option[1] }}</span><Check v-if="priorityFilter === option[0]" :size="13" />
                </button>
                <div class="popover-divider"></div>
                <button type="button" :class="{ selected: pinnedOnly }" @click="pinnedOnly = !pinnedOnly">
                  <span>仅看置顶任务</span><Check v-if="pinnedOnly" :size="13" />
                </button>
                <button v-if="activeFilterCount" type="button" class="popover-reset" @click="resetFilters">清除筛选</button>
              </div>
            </div>
            <div class="heading-action">
              <button
                class="icon-ghost"
                :class="{ active: moreOpen || sortMode !== 'smart' }"
                type="button"
                aria-label="排序与更多"
                :aria-expanded="moreOpen"
                aria-haspopup="menu"
                @click="toggleMore"
              ><MoreHorizontal :size="16" /></button>
              <div v-if="moreOpen" class="heading-popover sort-popover" role="menu">
                <div class="popover-heading">任务排序</div>
                <button
                  v-for="(label, mode) in sortLabels"
                  :key="mode"
                  type="button"
                  :class="{ selected: sortMode === mode }"
                  @click="setSort(mode)"
                >
                  <span>{{ label }}</span><Check v-if="sortMode === mode" :size="13" />
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>

      <SettingsPanel v-if="activeView === 'settings'" />
      <ClipboardView v-else-if="activeView === 'clipboard'" />

      <template v-else>
        <QuickAdd
          v-if="['today', 'inbox', 'all'].includes(activeView)"
          class="main-quick-add"
          source="main"
          :anchor="activeView === 'inbox' ? 'inbox' : 'today'"
        />

        <div v-if="activeView === 'deleted'" class="retention-bar">
          <div class="retention-bar__text">
            <strong>回收站保留时长</strong>
            <small>超过设定天数的任务会自动永久删除</small>
          </div>
          <div class="retention-bar__options" role="group" aria-label="回收站保留时长">
            <button
              v-for="option in retentionOptions"
              :key="option.value"
              type="button"
              :class="{ active: store.prefs.trashRetention === option.value }"
              :aria-pressed="store.prefs.trashRetention === option.value"
              @click="setRetention(option.value)"
            >{{ option.label }}</button>
          </div>
        </div>

        <div v-if="activeView === 'today' && store.carryoverTasks.length" class="carryover-bar carryover-bar--main" role="region" aria-label="未完成任务处理">
          <span class="carryover-bar__text">还有 <strong>{{ store.carryoverTasks.length }}</strong> 项之前未完成的待办</span>
          <div class="carryover-bar__actions">
            <button type="button" class="carryover-bar__keep" @click="store.keepCarryover()">保留到今天</button>
            <button type="button" class="carryover-bar__clear" @click="store.clearCarryover()">一键清除</button>
          </div>
        </div>

        <div v-if="currentTasks.length" class="task-sections">
          <section v-if="openTasks.length" class="task-section">
            <div class="section-label">
              <span>待完成</span>
              <span>{{ openTasks.length }}</span>
            </div>
            <TransitionGroup name="task-pop" tag="div" class="task-list">
              <TaskRow v-for="task in openTasks" :key="task.id" :task="task" @reorder="sortMode = 'smart'" />
            </TransitionGroup>
          </section>

          <section v-if="doneTasks.length" class="task-section">
            <div class="section-label section-label--split">
              <button type="button" class="section-label--button" @click="showCompleted = !showCompleted">
                <span><ChevronDown :size="13" :class="{ collapsed: !showCompleted }" />已完成</span>
                <span>{{ doneTasks.length }}</span>
              </button>
              <button
                v-if="!selecting"
                type="button"
                class="section-select"
                @click="startSelecting"
              >选择</button>
              <button v-else type="button" class="section-select is-active" @click="stopSelecting">取消选择</button>
            </div>
            <div v-if="selecting" class="bulk-bar">
              <span class="bulk-bar__count">已选 {{ selectedIds.length }} / {{ doneTasks.length }}</span>
              <div class="bulk-bar__actions">
                <button type="button" @click="selectAllCompleted">全选</button>
                <button v-if="selectedIds.length" type="button" @click="selectedIds = []">清空</button>
                <button
                  type="button"
                  class="bulk-bar__danger"
                  :disabled="!selectedIds.length"
                  @click="dropSelected"
                ><Trash2 :size="13" />放入回收站</button>
              </div>
            </div>
            <div v-if="showCompleted" class="task-list task-card--completed" :class="{ 'is-selecting': selecting }">
              <TaskRow
                v-for="task in doneTasks"
                :key="task.id"
                :task="task"
                :selectable="selecting"
                :selected="selectedIds.includes(task.id)"
                @select="toggleSelection(task.id)"
              />
            </div>
          </section>

          <section v-if="activeView === 'archived' || activeView === 'deleted'" class="task-section">
            <div class="task-list">
              <TaskRow v-for="task in currentTasks" :key="task.id" :task="task" />
            </div>
          </section>
        </div>

        <div v-else class="empty-state">
          <div class="empty-state__icon">
            <Archive v-if="activeView === 'archived'" :size="22" />
            <Inbox v-else :size="22" />
          </div>
          <h2>{{ search ? '没有找到匹配的任务' : '这里还没有任务' }}</h2>
          <p>{{ search ? '换个关键词试试。' : '从一个轻松的小目标开始。' }}</p>
        </div>
      </template>
    </section>

    <div
      v-if="clearDeletedDialogOpen"
      class="confirm-overlay"
      role="presentation"
      @mousedown.self="clearDeletedDialogOpen = false"
    >
      <section class="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="clear-trash-title">
        <div class="confirm-dialog__icon"><Trash2 :size="20" /></div>
        <h2 id="clear-trash-title">清空回收站？</h2>
        <p>回收站中的 {{ store.trashTasks.length }} 条任务将被永久删除，之后无法找回。</p>
        <div class="confirm-dialog__actions">
          <button type="button" :disabled="clearingDeleted" @click="clearDeletedDialogOpen = false">取消</button>
          <button
            type="button"
            class="confirm-dialog__danger"
            :disabled="clearingDeleted"
            @click="confirmClearDeleted"
          >
            {{ clearingDeleted ? '正在清空…' : '确认清空' }}
          </button>
        </div>
      </section>
    </div>

    <Transition name="toast">
      <div v-if="store.undoBanner" class="undo-toast" role="status">
        <span>{{ store.undoBanner }}</span>
        <button type="button" class="undo-toast__btn" @click="store.undo()">
          <Undo2 :size="13" />撤回
        </button>
      </div>
    </Transition>
  </div>
</template>
