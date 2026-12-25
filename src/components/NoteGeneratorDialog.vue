<template>
  <v-card
    class="generator"
    rounded="xl"
    prepend-icon="mdi-auto-fix"
    title="ノーツジェネレーター"
  >
    <template #append>
      <v-btn
        icon="mdi-close"
        variant="text"
        aria-label="ノーツジェネレーターを閉じる"
        @click="emit('close')"
      />
    </template>
    <v-divider />
    <v-card-text class="generator-body pa-0">
      <div class="generator-settings">
        <section>
          <strong>配置区間（{{ typeName }}）</strong>
          <div v-for="(label, key) in endpoints" :key="key" class="form-line">
            <span>{{ label }}</span>
            <v-text-field
              v-for="field in coordinates"
              :key="field"
              v-model.number="config[key][field]"
              :label="field"
              :aria-label="label + field"
              type="number"
              :min="field === 'split' ? 1 : 0"
              variant="outlined"
              density="compact"
              hide-details
            />
          </div>
          <div class="form-line">
            <v-text-field
              v-model.number="config.interval"
              label="配置間隔"
              suffix="分音符"
              list="generator-intervals"
              type="number"
              min="1"
              variant="outlined"
              density="compact"
              hide-details
            />
            <datalist id="generator-intervals">
              <option v-for="n in [4, 8, 12, 16, 24, 32, 48, 64]" :key="n" :value="n" />
            </datalist>
            <v-select
              v-model="config.curve"
              label="補間方式"
              :items="curveTypeOptions"
              variant="outlined"
              density="compact"
              hide-details
            />
            <v-text-field
              v-if="start.type !== 96 && !config.horizontal"
              v-model.number="start.lane"
              label="レーン"
              type="number"
              :min="start.type === 1 ? 1 : 0"
              :max="start.type === 1 ? 5 : 6"
              variant="outlined"
              density="compact"
              hide-details
            />
          </div>
          <v-checkbox
            v-if="start.type === 95"
            v-model="config.excludeHeads"
            label="小節頭を除外する"
            hide-details
            density="compact"
          />
          <v-checkbox
            v-if="canInterpolateHorizontal(start.type)"
            :model-value="!!config.horizontal"
            label="横位置を補間する"
            hide-details
            density="compact"
            @update:model-value="toggleHorizontal"
          />
          <template v-if="config.horizontal">
            <div v-for="(label, key) in endpoints" :key="key" class="form-line">
              <span>{{ label }}</span>
              <v-text-field
                v-for="(title, field) in horizontalFields"
                :key="field"
                v-model.number="config.horizontal[key][field]"
                :label="title"
                :aria-label="label + title"
                type="number"
                :min="field === 'lane' ? 0 : undefined"
                :max="field === 'lane' ? 6 : undefined"
                variant="outlined"
                density="compact"
                hide-details
              />
            </div>
          </template>
        </section>
        <v-divider class="my-4" />
        <section>
          <strong>オプション</strong>
          <p class="text-body-small">チェックした項目を補間します</p>
          <div v-for="{ label, index } in fields" :key="label" class="form-line">
            <v-checkbox
              class="field-toggle"
              :model-value="isChanging(label)"
              :label="label"
              density="compact"
              hide-details
              @update:model-value="toggleField(label, index, $event)"
            />
            <v-text-field
              v-model="start.option[index]"
              :label="isChanging(label) ? '開始値' : '固定値'"
              :aria-label="label + (isChanging(label) ? '開始値' : '固定値')"
              :placeholder="getDefaultOption(start.type, index)"
              type="number"
              step="any"
              variant="outlined"
              density="compact"
              hide-details
            />
            <v-text-field
              :model-value="config.targets[label]"
              :disabled="!isChanging(label)"
              label="終了値"
              :aria-label="label + '終了値'"
              type="number"
              step="any"
              variant="outlined"
              density="compact"
              hide-details
              @update:model-value="config.targets[label] = $event"
            />
          </div>
          <div v-if="start.type === 96" class="form-line">
            <label v-for="(label, key) in endpoints" :key="key" class="color-field">
              {{ label }}色
              <input type="color" :value="colorHex(key)" @input="pickColor(key, $event)" />
            </label>
          </div>
          <p v-if="start.type === 95" class="text-body-small mt-2">
            length の -1 は補間時に5として扱います
          </p>
          <p v-if="offsetIndex !== undefined" class="text-body-small mt-2">
            width の -1 は補間時に3として扱います
            <template v-if="!config.horizontal">
              <br />
              横オフセット（固定） {{ offsetText }}
            </template>
          </p>
          <p v-if="start.type === 94" class="text-body-small source">
            画像（固定） {{ start.option[0] || getDefaultOption(94, 0) }}
          </p>
        </section>
        <v-divider class="my-4" />
        <section>
          <strong>プレビュー（{{ preview.difficulty.toUpperCase() }}）</strong>
          <v-alert v-if="updated" class="mt-2" type="info" density="compact">
            拍子や配置状況、生成結果が変わりました。更新後の内容をもう一度確認してください。
          </v-alert>
          <v-alert v-if="preview.error" class="mt-2" type="error" density="compact">
            {{ preview.error }}
          </v-alert>
          <template v-if="preview.notes.length">
            <p class="my-2">
              {{ preview.notes.length }}個 · {{ location(preview.notes[0]) }} 〜 {{ location(preview.notes.at(-1)!) }}
            </p>
            <v-alert v-if="preview.hidden.length" type="warning" class="mb-2" density="compact">
              {{ preview.hidden.length }}個の小節頭は小節線非表示制御（length = -1）になります。
            </v-alert>
            <p v-if="preview.excluded" class="mb-2">小節頭を{{ preview.excluded }}個除外しました。</p>
            <v-alert v-if="preview.conflicts.size" type="error" class="mb-2" density="compact">
              {{ preview.conflicts.size }}個が重複しています。{{ firstConflict }}を確認してください。
            </v-alert>
            <div v-if="start.type === 96" class="gradient mb-2" :style="{ background: gradient }" />
            <div class="preview-table text-body-small">
              <div
                class="preview-columns"
                :class="{ 'with-horizontal': config.horizontal }"
                role="table"
                aria-label="生成候補の一覧"
                :aria-rowcount="preview.notes.length + 1"
              >
                <div class="candidate font-weight-bold" role="row" aria-rowindex="1">
                  <span role="columnheader">小節・位置</span>
                  <span v-if="config.horizontal" role="columnheader">横位置</span>
                  <span role="columnheader">保存される option</span>
                </div>
                <v-virtual-scroll :items="preview.notes" :item-height="40" :max-height="320">
                  <template #default="{ item, index }">
                    <div
                      class="candidate"
                      :class="{ 'text-error': preview.conflicts.has(index) }"
                      role="row"
                      :aria-rowindex="index + 2"
                    >
                      <span role="cell">
                        {{ location(item) }}
                        <strong v-if="preview.conflicts.has(index)">{{ preview.conflicts.get(index) }}と重複</strong>
                        <strong v-else-if="item.type === 95 && item.position === 0">小節線非表示</strong>
                      </span>
                      <span v-if="config.horizontal" role="cell">{{ horizontalText(item) }}</span>
                      <span role="cell" :title="JSON.stringify(item.option)">
                        <i v-if="item.type === 96" :style="{ background: color(item) }" />
                        {{ item.option.join(', ') || '省略' }}
                      </span>
                    </div>
                  </template>
                </v-virtual-scroll>
              </div>
            </div>
          </template>
        </section>
      </div>
      <GeneratorShadowPreview
        v-if="preview.notes.length"
        :preview="preview"
        :interval="config.interval"
      />
      <div v-else class="shadow-error text-body-small">{{ preview.error }}</div>
    </v-card-text>
    <v-divider />
    <template #actions>
      <v-spacer />
      <v-btn color="primary" variant="outlined" @click="emit('close')">キャンセル</v-btn>
      <v-btn
        color="primary"
        variant="elevated"
        prepend-icon="mdi-auto-fix"
        :disabled="!!preview.error || preview.conflicts.size > 0"
        @click="commit"
      >
        {{ preview.notes.length }}個のノーツを挿入
      </v-btn>
    </template>
  </v-card>
</template>

<script setup lang="ts">
import { computed, inject, reactive, ref, shallowRef, watch } from 'vue'
import GeneratorShadowPreview from './GeneratorShadowPreview.vue'
import type { NoteData } from 'chart-types'
import { noteGeneratorKey } from '@/composables/injectionKeys'
import {
  canInterpolateHorizontal,
  createFlickRange,
  createGeneratorConfig,
  generatorFields,
} from '@/composables/noteGenerator'
import { getOffsetNumeratorIndex } from '@/composables/noteGeometry'
import { getDefaultOption } from '@/composables/useNoteCheck'
import { curveTypeOptions, noteTypes } from '@/composables/useNoteTypes'

/** 開いた時点の挿入フォームを初期値にする。 */
const props = defineProps<{ note: NoteData }>()
/** 成功時とキャンセル時にダイアログを閉じる。 */
const emit = defineEmits<{ close: [] }>()
/** Appから提供される現在難易度の確認・確定操作。 */
const generator = inject(noteGeneratorKey)!
/** 閉じるまでの入力だけを保持し、譜面履歴には含めない。 */
const config = reactive(createGeneratorConfig(props.note))
/** 開始位置と固定値を共有する複製済みのノーツ。 */
const start = config.start
/** 種別はダイアログを開いている間は固定する。 */
const typeName = noteTypes.find(item => item.value === start.type)?.title
/** 各種別のoptionに対応する補間対象。 */
const fields = generatorFields(start)
/** 横位置を固定する場合に表示するオフセットの添字。 */
const offsetIndex = getOffsetNumeratorIndex(start.type)
/** 末尾の分母が省略された場合、ゲーム内ではオフセットが適用されない。 */
const offsetText = computed(() => {
  if (offsetIndex === undefined || !start.option[offsetIndex + 1]) {
    return 'なし'
  }

  return `${start.option[offsetIndex]} / ${start.option[offsetIndex + 1]}`
})
/** 位置とLED色を共通の順番で表示する。 */
const endpoints = { start: '開始', end: '終了' } as const
/** 位置の分母と分子は独立に指定できる。 */
const coordinates = ['measure', 'position', 'split'] as const
/** 横位置は整数レーンに対する分数として入力する。 */
const horizontalFields = { lane: 'レーン', numerator: '分子', denominator: '分母' } as const
/** 外部の譜面変更で確認済みの内容が暗黙に置き換わらないようにする。 */
const preview = shallowRef(generator.previewGeneratedNotes(config))
/** 確定直前に内容が変化した場合の再確認メッセージ。 */
const updated = ref(false)
/** 候補ごとのDOMを作らず、補間済みの色を順に並べて変化を示す。 */
const gradient = computed(() => {
  const notes = preview.value.notes

  if (notes[0].option[0] === '-1') {
    return color(notes[0])
  }

  return `linear-gradient(to right, ${notes.map(color).join(', ')})`
})
/** 一覧をスクロールする前にも最初の重複位置を知らせる。 */
const firstConflict = computed(() => {
  const index = preview.value.conflicts.keys().next().value

  return index === undefined ? '' : location(preview.value.notes[index])
})

watch(config, () => {
  updated.value = false
  preview.value = generator.previewGeneratedNotes(config)
})

/** 固定配置の値は書き換えず、切り替えた時点の位置を両端に複製する。 */
function toggleHorizontal(enabled: boolean | null): void {
  config.horizontal = enabled ? createFlickRange(start) : undefined
}

/** 保存される基準レーンと横オフセットを、左右の向きが分かる形で表示する。 */
function horizontalText(note: NoteData): string {
  const numerator = Number(note.option[1])

  if (numerator === 0) {
    return String(note.lane)
  }

  const sign = numerator < 0 ? '−' : '+'

  return `${note.lane} ${sign} ${Math.abs(numerator)}/${note.option[2]}`
}

/** 終了値の入力途中も補間対象として保持する。 */
function isChanging(label: string): boolean {
  return Object.hasOwn(config.targets, label)
}

/** 省略項目を補間対象にした時点で既定値を開始・終了の両方に表示する。 */
function toggleField(label: string, index: number, enabled: boolean | null): void {
  if (!enabled) {
    delete config.targets[label]
    return
  }

  start.option[index] ||= getDefaultOption(start.type, index)
  config.targets[label] = start.option[index]
}

/** LEDの固定成分は開始色と終了色に同じ値を使う。 */
function colorHex(key: keyof typeof endpoints): string {
  const hex = fields.map(({ label, index }) => {
    let value = start.option[index]

    if (key === 'end' && isChanging(label)) {
      value = config.targets[label]
    }

    const component = Math.min(255, Math.max(0, Math.round(Number(value) || 0)))

    return component.toString(16).padStart(2, '0')
  })

  return '#' + hex.join('')
}

/** 終了色を選ぶとRGBすべてを補間対象にし、手入力欄にも反映する。 */
function pickColor(key: keyof typeof endpoints, event: Event): void {
  const hex = (event.target as HTMLInputElement).value

  for (const { label, index } of fields) {
    const value = String(parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16))

    if (key === 'start') {
      start.option[index] = value
    } else {
      start.option[index] ||= '0'
      config.targets[label] = value
    }
  }
}

/** 特殊色は再生画面と同様に青赤のグラデーションとして区別する。 */
function color(note: NoteData): string {
  if (note.option[0] === '-1') {
    return 'linear-gradient(0deg, #ff5151 30%, #44a5ff 70%)'
  }

  return `rgb(${note.option.join(',')})`
}

/** 小節単位の分数を、生成された位置のまま示す。 */
function location(note: NoteData): string {
  return `${note.measure}小節 ${note.position}/${note.split}`
}

/** 確定成功時と対象変更時は閉じ、同じ譜面での再確認時だけ候補を更新する。 */
function commit(): void {
  const retry = generator.commitGeneratedNotes(config, preview.value)

  if (retry) {
    preview.value = retry
    updated.value = true
    return
  }

  emit('close')
}
</script>

<style scoped>
.generator .generator-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 438px;
  grid-template-rows: minmax(0, 1fr);
  height: min(74dvh, 800px);
  min-height: 0;
  overflow: hidden;
}

.generator-settings {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 24px 24px;
}

.shadow-error {
  display: grid;
  place-items: center;
  overflow: auto;
  padding: 16px;
  background: #202020;
  color: #ffb4ab;
}

@media (max-width: 960px) {
  .generator .generator-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: 36% minmax(0, 1fr);
  }

  .generator-settings {
    grid-row: 2;
  }
}

.form-line > .v-input {
  min-width: 0;
}

.form-line, .color-field, .gradient {
  display: flex;
  align-items: center;
}

.form-line {
  margin-top: 14px;
  gap: 10px;
}

.form-line > .v-input {
  flex: 1 1 0;
}

.form-line .field-toggle {
  flex: 0 0 110px;
}

.color-field {
  gap: 8px;
  flex: 1;
}

.gradient, .preview-table {
  border: 1px solid rgba(var(--v-theme-on-surface), 0.18);
  border-radius: 6px;
  overflow: hidden;
}

.gradient {
  height: 22px;
}

.preview-table {
  /* 狭い画面では見出しと仮想スクロールの全行を一緒に横へ動かす。 */
  overflow-x: auto;
  font-variant-numeric: tabular-nums;
}

.preview-columns {
  --preview-columns: 9em minmax(0, 1fr);
  min-width: 23em;
}

.preview-columns.with-horizontal {
  --preview-columns: 9em 9em minmax(0, 1fr);
  min-width: 33em;
}

.candidate {
  /* 縦スクロールバーの幅は末尾列だけで吸収し、各列の開始位置をそろえる。 */
  display: grid;
  grid-template-columns: var(--preview-columns);
  align-content: center;
  align-items: baseline;
  min-height: 40px;
  padding: 3px 10px;
  column-gap: 10px;
  overflow-wrap: anywhere;
  border-bottom: 1px solid rgba(var(--v-theme-on-surface), 0.1);
}

.candidate strong {
  display: block;
}

.candidate i {
  display: inline-block;
  width: 12px;
  height: 12px;
  vertical-align: middle;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.25);
}

.source {
  overflow-wrap: anywhere;
}

@media (max-width: 480px) {
  .form-line {
    gap: 4px;
  }

  .generator-settings {
    padding-inline: 12px;
  }

  .generator :deep(.v-card-title) {
    white-space: normal;
  }

  .generator :deep(.v-card-actions) {
    flex-wrap: wrap;
  }

  .form-line .field-toggle {
    flex-basis: 92px;
  }

  .form-line :deep(.v-field) {
    --v-field-padding-start: 6px;
    --v-field-padding-end: 6px;
  }
}
</style>
