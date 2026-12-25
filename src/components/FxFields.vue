<template>
  <div class="fx-fields my-4">
    <v-select
      :label="draft ? 'effectType' : 'エフェクト'"
      :items="effects"
      :model-value="option[0]"
      variant="outlined"
      density="compact"
      hide-details
      @update:model-value="selectEffect"
    />
    <v-select
      :label="draft ? 'parameter' : 'パラメーター'"
      :items="parameters"
      :model-value="option[1]"
      variant="outlined"
      density="compact"
      hide-details
      @update:model-value="value => change('FX項目を変更', () => note.option[1] = value)"
    />
    <div>
      <v-text-field
        v-model="note.option[2]"
        v-history-field="field('FXの値を変更')"
        :label="draft ? 'value' : '値'"
        :type="option[2] === 'default' ? 'text' : 'number'"
        :disabled="option[2] === 'default'"
        :hint="spec && `${spec.title}（0〜${spec.max}、初期値 ${spec.initial}）`"
        persistent-hint
        min="0"
        :max="spec?.max"
        step="any"
        variant="outlined"
        density="compact"
      />
      <v-checkbox
        label="初期値に戻す"
        :model-value="option[2] === 'default'"
        density="compact"
        hide-details
        @update:model-value="toggleDefault"
      />
    </div>
    <v-text-field
      v-model="note.option[3]"
      v-history-field="field('FX遷移時間を変更')"
      :label="draft ? 'durationMs' : '遷移時間 (ms)'"
      placeholder="0"
      min="0"
      step="any"
      type="number"
      variant="outlined"
      density="compact"
      hide-details
    />
    <v-select
      :label="draft ? 'easing' : 'イージング'"
      :items="curveTypeOptions"
      :model-value="option[4] || 'linear'"
      variant="outlined"
      density="compact"
      hide-details
      @update:model-value="selectEasing"
    />
    <v-alert v-if="error" type="warning" density="compact">
      {{ error }} 再生対象外です。{{ JSON.stringify(option) }}
    </v-alert>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { NoteData } from 'chart-types'
import { fxCatalog, fxError, fxKey, fxKeys } from '@/composables/fx'
import { curveTypeOptions } from '@/composables/useNoteTypes'
import { useHistoryFields, vHistoryField } from '@/composables/useHistoryField'

/** 挿入欄の入力は確定するまで譜面の履歴から外す。 */
const props = defineProps<{ note: NoteData; draft?: boolean }>()
/** 編集中の配列を読み込み時には書き換えない。 */
const option = computed(() => props.note.option)
/** 個々の操作をまとめて取り消せるようにする。 */
const { field, change } = useHistoryFields(() => !props.draft)
/** カタログ内で一度ずつ表示する種類。 */
const effects = [...new Set(fxKeys.map(key => key.split('.')[0]))]
/** 選択した種類で操作できる項目だけを表示する。 */
const parameters = computed(() => fxKeys
  .filter(key => key.startsWith(`${option.value[0]}.`))
  .map(key => key.split('.')[1]))
/** 未知の項目では数値範囲を断定しない。 */
const spec = computed(() => {
  const key = fxKey(option.value)
  return key && fxCatalog[key]
})
/** 途中入力や未対応値をその場で知らせる。 */
const error = computed(() => fxError(option.value))

/** 種類変更時は互換性のある項目名と入力中の値を維持する。 */
function selectEffect(effect: string) {
  change('FX種類を変更', () => {
    props.note.option[0] = effect
    if (!parameters.value.includes(option.value[1])) {
      props.note.option[1] = parameters.value[0]
    }
  })
}

/** 初期値指定の解除後は対象の数値を直接編集できる。 */
function toggleDefault(enabled: boolean | null) {
  change('FX初期値指定を変更', () => {
    props.note.option[2] = enabled ? 'default' : String(spec.value?.initial ?? 0)
  })
}

/** 後続項目を指定したときだけ空の遷移時間を補う。 */
function selectEasing(value: string) {
  change('FXイージングを変更', () => {
    if (!option.value[3]) {
      props.note.option[3] = '0'
    }
    props.note.option[4] = value
  })
}
</script>

<style scoped>
.fx-fields {
  display: grid;
  gap: 16px;
  grid-template-columns: minmax(0, 1fr);
  overflow-wrap: anywhere;
}
</style>
