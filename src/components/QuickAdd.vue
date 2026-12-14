<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { CalendarDays, CornerDownLeft, Hash, Pin, Plus, Repeat } from 'lucide-vue-next'
import { minuteText, spokenDay } from '@/core/clock'
import { readDraft } from '@/core/parse'
import { useTodoStore } from '@/store/todo'

const props = withDefaults(defineProps<{
  autofocus?: boolean
  source?: 'main' | 'floating' | 'quick-capture'
  compact?: boolean
  /** 没写日期时落到哪里：today 直接排进今天，inbox 留在收集箱。 */
  anchor?: 'today' | 'inbox'
}>(), {
  autofocus: false,
  source: 'main',
  compact: false,
  anchor: 'inbox',
})

const emit = defineEmits<{
  added: []
  cancel: []
}>()

const store = useTodoStore()
const input = ref('')
const inputElement = ref<HTMLInputElement | null>(null)
const draft = computed(() => readDraft(input.value))
const hasMeta = computed(() => (
  draft.value.labels.length > 0
  || draft.value.weight > 0
  || Boolean(draft.value.day)
  || draft.value.minute !== null
  || draft.value.repeat === 'daily'
  || draft.value.pinned
))

function submit(keepOpen = false) {
  const origin = props.source === 'floating' ? 'orb' : props.source === 'quick-capture' ? 'capture' : 'main'
  const task = store.add(input.value, origin, props.anchor === 'today' ? store.todayKey : null)
  if (!task) return
  input.value = ''
  emit('added')
  if (keepOpen) void nextTick(() => inputElement.value?.focus())
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    emit('cancel')
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    submit(event.shiftKey)
  }
}

onMounted(() => {
  if (props.autofocus) void nextTick(() => inputElement.value?.focus())
})

defineExpose({ focus: () => inputElement.value?.focus(), input })
</script>

<template>
  <div class="quick-add" :class="{ 'quick-add--compact': compact }">
    <div class="quick-add__field">
      <Plus :size="compact ? 15 : 17" aria-hidden="true" />
      <input
        ref="inputElement"
        v-model="input"
        type="text"
        autocomplete="off"
        spellcheck="false"
        aria-label="输入待办事项"
        :placeholder="compact ? '添加任务（支持“每天 背单词”）…' : '写下一件事，试试“每天 置顶 背单词”或“! 明天 10:00 交设计稿 #工作”'"
        @keydown="onKeydown"
      />
      <button v-if="input" type="button" class="quick-add__submit" @click="submit(false)">
        <CornerDownLeft :size="14" />
        <span>添加</span>
      </button>
    </div>
    <div v-if="input && hasMeta" class="quick-add__preview" aria-live="polite">
      <span v-if="draft.repeat === 'daily'" class="priority"><Repeat :size="12" />每天固定</span>
      <span v-if="draft.pinned" class="priority"><Pin :size="12" />置顶</span>
      <span v-if="draft.day"><CalendarDays :size="12" />{{ spokenDay(draft.day) }}</span>
      <span v-for="label in draft.labels" :key="label"><Hash :size="12" />{{ label }}</span>
      <span v-if="draft.weight" class="priority">{{ '!'.repeat(draft.weight) }} 优先</span>
      <span v-if="draft.minute !== null">{{ minuteText(draft.minute) }}</span>
    </div>
  </div>
</template>
