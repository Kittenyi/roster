<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Archive, CalendarDays, Check, Clock3, Inbox, MoreHorizontal, Pin, Repeat, RotateCcw, Sun, Trash2 } from 'lucide-vue-next'
import { minuteText, spokenDay } from '@/core/clock'
import type { Repeat as RepeatMode, Weight } from '@/core/schema'
import { useTodoStore, type TaskView } from '@/store/todo'
import IconButton from './IconButton.vue'

const props = withDefaults(defineProps<{
  task: TaskView
  compact?: boolean
  showActions?: boolean
  selectable?: boolean
  selected?: boolean
}>(), {
  compact: false,
  showActions: true,
  selectable: false,
  selected: false,
})

const emit = defineEmits<{
  select: []
}>()

const store = useTodoStore()
const editing = ref(false)
const draftText = ref('')
const draftWeight = ref<Weight>(0)
const draftDay = ref('')
const draftTime = ref('')
const draftRepeat = ref<RepeatMode>('none')
const draftPinned = ref(false)
const editInput = ref<HTMLInputElement | null>(null)
const menuOpen = ref(false)
const menuTriggerRef = ref<HTMLElement | null>(null)
const menuPopoverRef = ref<HTMLElement | null>(null)
const menuStyle = ref<Record<string, string>>({})
const dragging = ref(false)
const dropPosition = ref<'above' | 'below' | null>(null)
let openedDay = ''
let openedTime = ''

function closeMenu() {
  menuOpen.value = false
}

function positionMenu() {
  const trigger = menuTriggerRef.value
  if (!trigger) return
  const rect = trigger.getBoundingClientRect()
  const popHeight = menuPopoverRef.value?.offsetHeight || 220
  const margin = 8
  const gap = 4
  const spaceBelow = window.innerHeight - rect.bottom - margin
  const spaceAbove = rect.top - margin

  let top: number
  if (spaceBelow >= popHeight) {
    top = rect.bottom + gap
  } else if (spaceAbove >= popHeight) {
    top = rect.top - popHeight - gap
  } else if (spaceAbove > spaceBelow) {
    top = Math.max(margin, rect.top - popHeight - gap)
  } else {
    top = Math.max(margin, window.innerHeight - popHeight - margin)
  }

  const right = Math.max(margin, window.innerWidth - rect.right)
  menuStyle.value = {
    position: 'fixed',
    top: `${Math.round(top)}px`,
    right: `${Math.round(right)}px`,
    left: 'auto',
    bottom: 'auto',
    maxHeight: `${Math.max(120, window.innerHeight - margin * 2)}px`,
    overflowY: 'auto',
  }
}

async function toggleMenu() {
  if (menuOpen.value) {
    closeMenu()
    return
  }
  positionMenu()
  menuOpen.value = true
  await nextTick()
  positionMenu()
}

function onOutsidePointerDown(event: PointerEvent) {
  const target = event.target as Node | null
  if (!target) return
  if (menuTriggerRef.value?.contains(target) || menuPopoverRef.value?.contains(target)) return
  closeMenu()
}

function onMenuKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') closeMenu()
}

function onViewportChange() {
  if (menuOpen.value) closeMenu()
}

watch(menuOpen, (open) => {
  if (open) {
    window.addEventListener('pointerdown', onOutsidePointerDown, true)
    window.addEventListener('keydown', onMenuKeydown)
    window.addEventListener('scroll', onViewportChange, true)
    window.addEventListener('resize', onViewportChange)
  } else {
    window.removeEventListener('pointerdown', onOutsidePointerDown, true)
    window.removeEventListener('keydown', onMenuKeydown)
    window.removeEventListener('scroll', onViewportChange, true)
    window.removeEventListener('resize', onViewportChange)
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onOutsidePointerDown, true)
  window.removeEventListener('keydown', onMenuKeydown)
  window.removeEventListener('scroll', onViewportChange, true)
  window.removeEventListener('resize', onViewportChange)
})

const settled = computed(() => props.task.done)
const timeLabel = computed(() => (props.task.minute !== null ? minuteText(props.task.minute) : ''))
const meta = computed(() => {
  const parts: string[] = []
  if (props.task.minute !== null && props.task.day) {
    const day = spokenDay(props.task.day)
    parts.push(day === '今天' ? minuteText(props.task.minute) : `${day} ${minuteText(props.task.minute)}`)
  } else if (props.task.day) {
    parts.push(spokenDay(props.task.day))
  }
  parts.push(...props.task.labels.map((label) => `#${label}`))
  return parts
})

function beginEdit() {
  if (editing.value || props.task.bucket === 'trash') return
  draftText.value = props.task.text
  draftWeight.value = props.task.weight
  draftDay.value = props.task.day ?? ''
  draftTime.value = props.task.minute !== null ? minuteText(props.task.minute) : ''
  draftRepeat.value = props.task.repeat
  draftPinned.value = props.task.pinned
  openedDay = draftDay.value
  openedTime = draftTime.value
  editing.value = true
  menuOpen.value = false
  void nextTick(() => editInput.value?.focus())
}

function saveEdit() {
  const text = draftText.value.trim()
  if (!text) {
    editInput.value?.focus()
    return
  }
  const patch: { text?: string; weight?: Weight; day?: string | null; minute?: number | null; repeat?: RepeatMode; pinned?: boolean } = {}
  if (text !== props.task.text) patch.text = text
  if (draftWeight.value !== props.task.weight) patch.weight = draftWeight.value
  if (draftRepeat.value !== props.task.repeat) patch.repeat = draftRepeat.value
  if (draftPinned.value !== props.task.pinned) patch.pinned = draftPinned.value
  if (draftDay.value !== openedDay || draftTime.value !== openedTime) {
    patch.day = draftDay.value || null
    patch.minute = draftDay.value && draftTime.value
      ? Number(draftTime.value.slice(0, 2)) * 60 + Number(draftTime.value.slice(3, 5))
      : null
  }
  if (Object.keys(patch).length) store.edit(props.task.id, patch)
  editing.value = false
}

function onEditKeydown(event: KeyboardEvent) {
  if (event.isComposing) {
    if (event.key === 'Enter') event.preventDefault()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    editing.value = false
  }
}

function onDragStart(event: DragEvent) {
  dragging.value = true
  event.dataTransfer?.setData('text/task-id', props.task.id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function onDragOver(event: DragEvent) {
  const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect()
  if (!rect) return
  dropPosition.value = event.clientY >= rect.top + rect.height / 2 ? 'below' : 'above'
}

function onDragLeave() {
  dropPosition.value = null
}

function onDrop(event: DragEvent) {
  const pos = dropPosition.value ?? 'above'
  dropPosition.value = null
  const id = event.dataTransfer?.getData('text/task-id')
  if (!id || id === props.task.id) return
  if (pos === 'below') {
    const list = store.openTasks.filter((item) => item.id !== id)
    const idx = list.findIndex((item) => item.id === props.task.id)
    const nextId = idx >= 0 ? (list[idx + 1]?.id ?? null) : null
    store.rank(id, nextId)
  } else {
    store.rank(id, props.task.id)
  }
}

/** 选择模式下整行都是点击区，但行内按钮照旧各管各的。 */
function onRowClick(event: MouseEvent) {
  if (!props.selectable) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, input, select, a, form')) return
  emit('select')
}
</script>

<template>
  <article
    class="task-row"
    :class="{ 'is-completed': settled, 'is-pinned': task.pinned && !settled, 'is-compact': compact, 'is-dragging': dragging, 'is-drop-above': dropPosition === 'above', 'is-drop-below': dropPosition === 'below', 'is-editing': editing, 'is-selectable': selectable, 'is-selected': selectable && selected }"
    :draggable="!editing && !selectable && (task.bucket === 'inbox' || task.bucket === 'plan')"
    @dragstart="onDragStart"
    @dragend="dragging = false; dropPosition = null"
    @dragover.prevent="onDragOver"
    @dragleave="onDragLeave"
    @drop.prevent="onDrop"
    @dblclick="beginEdit"
    @click="onRowClick"
  >
    <button
      v-if="selectable"
      type="button"
      class="task-select"
      :class="{ 'is-on': selected }"
      :aria-label="selected ? '取消选中' : '选中这条'"
      :aria-pressed="selected"
      @click.stop="emit('select')"
    >
      <Check v-if="selected" :size="12" />
    </button>
    <button
      v-else-if="task.bucket !== 'trash'"
      type="button"
      class="task-check"
      :class="{ 'is-checked': settled }"
      :aria-label="settled ? '恢复任务' : '完成任务'"
      :disabled="editing"
      @click="store.toggle(task.id)"
    >
      <span v-if="settled">✓</span>
    </button>

    <div class="task-row__body">
      <form
        v-if="editing"
        class="task-row__editor"
        aria-label="编辑任务"
        @submit.prevent="saveEdit"
        @keydown="onEditKeydown"
        @dblclick.stop
      >
        <input ref="editInput" v-model="draftText" class="task-row__edit" aria-label="任务名称" required />
        <div class="task-row__edit-fields">
          <label>
            <span>优先级</span>
            <select v-model="draftWeight" aria-label="优先级">
              <option :value="0">无优先级</option>
              <option :value="1">P1 普通</option>
              <option :value="2">P2 高</option>
              <option :value="3">P3 紧急</option>
            </select>
          </label>
          <label>
            <span>日期</span>
            <input v-model="draftDay" type="date" aria-label="日期" @input="draftTime = draftDay ? draftTime : ''" />
          </label>
          <label>
            <span>时间（可选）</span>
            <input v-model="draftTime" type="time" aria-label="时间" :disabled="!draftDay" />
          </label>
          <label>
            <span>重复</span>
            <select v-model="draftRepeat" aria-label="重复">
              <option value="none">单次</option>
              <option value="daily">每天固定（次日 00:00 重置）</option>
            </select>
          </label>
          <label class="task-row__check-field">
            <span>置顶</span>
            <input v-model="draftPinned" type="checkbox" aria-label="置顶任务" />
          </label>
        </div>
        <div class="task-row__edit-actions">
          <button v-if="draftDay || draftTime" type="button" class="task-row__clear-date" @click="draftDay = ''; draftTime = ''">清除日期和时间</button>
          <button type="button" @click="editing = false">取消</button>
          <button type="submit" class="task-row__save" :disabled="!draftText.trim()">保存</button>
        </div>
      </form>
      <template v-else>
        <div class="task-row__title-line">
          <Pin v-if="task.pinned" :size="12" class="task-row__pin" fill="currentColor" />
          <span class="task-row__title">{{ task.text }}</span>
          <span v-if="task.repeat === 'daily'" class="task-row__repeat" title="每日固定：次日 00:00 自动回到待完成">
            <Repeat :size="10" />每天
          </span>
          <span v-if="task.weight" class="task-row__priority" :title="`优先级 P${task.weight}`">{{ '!'.repeat(task.weight) }}</span>
        </div>
        <div v-if="meta.length && !compact" class="task-row__meta">
          <span v-for="(item, index) in meta" :key="item">
            <Clock3 v-if="index === 0 && task.minute !== null" :size="11" />
            <CalendarDays v-else-if="index === 0 && task.day" :size="11" />
            {{ item }}
          </span>
        </div>
      </template>
    </div>

    <span v-if="compact && timeLabel && !editing" class="task-row__time">{{ timeLabel }}</span>

    <div v-if="showActions && !editing && !selectable" class="task-row__actions">
      <IconButton
        v-if="task.bucket === 'shelf' || task.bucket === 'trash'"
        label="恢复"
        size="small"
        @click="store.revive(task.id)"
      >
        <RotateCcw :size="14" />
      </IconButton>
      <template v-else>
        <IconButton
          :label="task.pinned ? '取消置顶' : '置顶任务'"
          size="small"
          :class="{ 'is-on': task.pinned }"
          @click="store.pin(task.id)"
        >
          <Pin :size="13" :fill="task.pinned ? 'currentColor' : 'none'" />
        </IconButton>
        <IconButton
          :label="task.repeat === 'daily' ? '取消每日固定' : '设为每日固定'"
          size="small"
          :class="{ 'is-on': task.repeat === 'daily' }"
          @click="store.toggleDaily(task.id)"
        >
          <Repeat :size="13" />
        </IconButton>
        <div ref="menuTriggerRef" class="task-menu">
          <IconButton label="更多操作" size="small" @click.stop="toggleMenu">
            <MoreHorizontal :size="16" />
          </IconButton>
          <Teleport to="body">
            <div
              v-if="menuOpen"
              ref="menuPopoverRef"
              class="task-menu__popover"
              :style="menuStyle"
              @mouseleave="closeMenu"
            >
              <button type="button" @click="beginEdit">编辑</button>
              <button type="button" @click="store.pin(task.id); closeMenu()">
                <Pin :size="13" />{{ task.pinned ? '取消置顶' : '置顶任务' }}
              </button>
              <button type="button" @click="store.toggleDaily(task.id); closeMenu()">
                <Repeat :size="13" />{{ task.repeat === 'daily' ? '取消每日固定' : '设为每日固定' }}
              </button>
              <button v-if="task.bucket === 'plan'" type="button" @click="store.move(task.id, 'inbox'); closeMenu()">
                <Inbox :size="13" />移到收集箱
              </button>
              <button v-else-if="task.bucket === 'inbox'" type="button" @click="store.move(task.id, 'today'); closeMenu()">
                <Sun :size="13" />移到今天
              </button>
              <button type="button" @click="store.shelve(task.id); closeMenu()">
                <Archive :size="13" />归档
              </button>
              <button type="button" class="danger" @click="store.drop(task.id); closeMenu()">
                <Trash2 :size="13" />删除
              </button>
            </div>
          </Teleport>
        </div>
      </template>
    </div>
  </article>
</template>
