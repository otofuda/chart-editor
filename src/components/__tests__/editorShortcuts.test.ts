import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { VDialog } from 'vuetify/components/VDialog'
import { VFileInput } from 'vuetify/components/VFileInput'
import { VList, VListItem, VListItemSubtitle, VListItemTitle } from 'vuetify/components/VList'
import { VMenu } from 'vuetify/components/VMenu'
import { VRadio } from 'vuetify/components/VRadio'
import { VRadioGroup } from 'vuetify/components/VRadioGroup'
import { VSelect } from 'vuetify/components/VSelect'
import { VTextField } from 'vuetify/components/VTextField'
import App from '../../App.vue'
import Preview from '../Preview.vue'
import Measure from '../Measure.vue'
import * as chartModule from '../../composables/useChartData'
import { ControlledFileReader } from '../../composables/__tests__/controlledFileReader'
import type { ExtendedNoteData } from '../../types'

vi.mock('vuetify', async importOriginal => ({
  ...await importOriginal<typeof import('vuetify')>(),
  useGoTo: () => vi.fn(),
}))

/** 装飾用のコンポーネントを省略し、本文・操作ボタン・閉じるボタンを描画する。 */
const layout = defineComponent({
  setup: (_, { slots }) => () => h('div', [
    slots.default?.(),
    slots.actions?.(),
    slots.append?.(),
  ]),
})

/** 入力欄の値変更を再現し、ノーツ種別だけは実際の選択欄と同じ数値で通知する。 */
const textField = defineComponent({
  props: ['label', 'modelValue', 'disabled', 'type'],
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', {
    'aria-label': props.label,
    value: props.modelValue,
    disabled: props.disabled,
    type: props.type,
    onInput: (event: Event) => {
      const value = (event.target as HTMLInputElement).value

      emit('update:modelValue', props.label === 'ノート種別' || props.label === 'type' ? Number(value) : value)
    },
  }),
})

/** モード切替などのチェック状態を、DOMから変更できるようにする。 */
const checkbox = defineComponent({
  props: ['label', 'modelValue', 'disabled'],
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', {
    'aria-label': props.label,
    type: 'checkbox',
    checked: props.modelValue,
    disabled: props.disabled,
    onChange: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).checked),
  }),
})

/** ボタンの無効状態と標準のキーボード操作を保つため、ネイティブ要素を使う。 */
const button = defineComponent({
  props: ['disabled'],
  setup: (props, { slots }) => () => h('button', { disabled: props.disabled }, slots.default?.()),
})

/** メニュー・ダイアログ・編集状態・再生は実物を使い、装飾と譜面描画だけを置き換える。 */
const stubs = {
  ...Object.fromEntries([
    'v-app',
    'v-container',
    'v-row',
    'v-col',
    'v-spacer',
    'v-alert',
    'v-card',
    'v-list',
    'v-list-item',
    'v-list-item-title',
    'v-list-item-subtitle',
    'v-card-title',
    'v-card-text',
    'v-divider',
    'v-card-actions',
    'v-btn-group',
    'v-badge',
    'v-chip',
    'v-slider',
    'v-icon',
    'v-file-input',
    'v-color-picker',
    'v-img',
    'v-radio',
    'v-radio-group',
    'v-snackbar',
    'v-table',
    'v-tabs',
    'v-tab',
    'v-window',
    'v-window-item',
    'v-tooltip',
    'v-expansion-panels',
    'v-expansion-panel',
    'v-expansion-panel-title',
    'v-expansion-panel-text',
  ].map(name => [name, layout])),
  'v-text-field': textField,
  'v-textarea': textField,
  'v-select': textField,
  'v-combobox': textField,
  'v-checkbox': checkbox,
  'v-switch': checkbox,
  'v-btn': button,
  MeasureComponent: true,
  ObjectBasedMeasure: true,
  LongNote: true,
  NoteShadow: true,
  DensityGraph: true,
  NoteTypePie: true,
  ThemeToggle: true,
}

/** 各テストで描画したアプリ。終了時に解除し、キーリスナーを次のテストへ持ち越さない。 */
let wrapper: VueWrapper

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ contents: [] }) }))
  vi.stubGlobal('ResizeObserver', class {
    /** テストではレイアウト変化を観測しない。 */
    observe() {}

    /** 観測を登録しないため、解除も何もしない。 */
    unobserve() {}

    /** 実際の監視リソースを持たないため、終了処理も不要。 */
    disconnect() {}
  })
  vi.stubGlobal('visualViewport', undefined)
  vi.stubGlobal('scrollY', 250)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(() => {
  if (wrapper?.exists()) {
    wrapper.unmount()
  }
  document.body.innerHTML = ''
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/**
 * 各ケースで必要な項目だけを指定して、検証用ノーツを作る。
 *
 * @param overrides 初期値から変更する種別・位置・選択状態など
 * @returns 譜面へ設定できるノーツデータ
 */
function note(overrides: Partial<ExtendedNoteData> = {}): ExtendedNoteData {
  return {
    index: 1,
    type: 1,
    lane: 1,
    measure: 0,
    position: 0,
    split: 8,
    option: [],
    end: [],
    ...overrides,
  }
}

/**
 * 指定した譜面をアプリに接続し、実際のメニュー・ダイアログと再生操作を使える状態にする。
 *
 * @param notes 現在の難易度へ配置するノーツ
 * @param realControls ファイルや小節メニューなどの入力欄も実物を使うか
 * @returns 選択状態や履歴を確認するための譜面データと操作
 */
function setup(notes: ExtendedNoteData[] = [], realControls = false) {
  const data = chartModule.useChartData()

  data.chartObject.value.easy = notes
  vi.spyOn(chartModule, 'useChartData').mockReturnValue(data)

  const componentsToRender = [
    'MeasureComponent', 'v-select', 'v-radio', 'v-radio-group', 'v-text-field', 'v-file-input',
    'v-list', 'v-list-item', 'v-list-item-title', 'v-list-item-subtitle',
  ]
  const resolvedStubs = realControls
    ? Object.fromEntries(Object.entries(stubs).filter(([name]) => !componentsToRender.includes(name)))
    : stubs

  wrapper = mount(App, {
    attachTo: document.body,
    global: {
      plugins: [createVuetify({
        components: {
          VMenu, VDialog, VRadio, VRadioGroup, VSelect, VTextField, VFileInput,
          VList, VListItem, VListItemTitle, VListItemSubtitle,
        },
        // jsdomのセレクター実装では、Vuetifyのフォーカス捕捉用の :has() を評価できない。
        defaults: realControls ? { VMenu: { captureFocus: false } } : undefined,
      })],
      stubs: { ...resolvedStubs, Note: true },
    },
  })

  return data
}

/** Vueの描画と、Vuetifyが予約するフォーカス・メニュー状態の更新を待つ。 */
async function settle() {
  await nextTick()
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
}

/**
 * 入力先からキーイベントを送出し、画面の反映まで待つ。
 *
 * @param key 押すキーの名前
 * @param init 修飾キーや長押しなどのイベント属性
 * @param target 入力欄・ボタンなどのイベント送出先
 * @returns ブラウザの既定動作が抑止されたかを確認するためのイベント
 */
async function key(
  key: string,
  init: KeyboardEventInit = {},
  target: EventTarget = document.body,
) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })

  target.dispatchEvent(event)
  await settle()

  return event
}

/**
 * アプリ内やTeleport先から、ラベルが一致する操作ボタンを取得する。
 *
 * @param text ボタンに表示される文言
 * @param root 検索するDOM範囲。ダイアログを探す場合はdocument.bodyを渡す
 * @returns 文言に一致するボタン要素
 */
function findButton(text: string, root: ParentNode = wrapper.element) {
  const result = [...root.querySelectorAll('button')].find(button => button.textContent?.trim() === text)

  if (!result) {
    throw new Error(`Button not found: ${text}`)
  }

  return result
}

/** Vuetifyのラベルを使って、表示中のテキスト入力かラジオボタンを取得する。 */
function realInput(text: string, root: ParentNode = wrapper.element): HTMLInputElement {
  const label = [...root.querySelectorAll('label')].find(label =>
    label.textContent?.trim() === text && label.control instanceof HTMLInputElement
  )

  if (!(label?.control instanceof HTMLInputElement)) {
    throw new Error(`入力欄が見つかりません：${text}`)
  }

  return label.control
}

/** Vuetifyの入力欄へ値を入力し、v-modelの反映まで待つ。 */
async function fillRealInput(input: HTMLInputElement, value: string): Promise<void> {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

/** OSのファイル選択が返すFileを、実際のVuetifyの入力欄に渡す。 */
async function chooseChartFile(file: File): Promise<void> {
  const input = realInput('ファイルを選択')
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  input.dispatchEvent(new Event('change', { bubbles: true }))
  await settle()
}

/** ブラウザの離脱イベントに、アプリが確認を要求したかを調べる。 */
function requestsBeforeUnload(): boolean {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)

  return event.defaultPrevented
}

describe('ファイル操作と未保存変更の確認', () => {
  beforeEach(() => {
    ControlledFileReader.instances = []
    vi.stubGlobal('FileReader', ControlledFileReader)
  })

  it('仮配置だけでも離脱と置換を確認し、キャンセル時はVuetifyのファイル名と仮配置を保持する', async () => {
    const data = setup([], true)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    await chooseChartFile(new File([''], 'opened.json'))
    ControlledFileReader.instances[0].complete('{"info":{"bpm":140}}')
    await settle()

    expect(confirm).not.toHaveBeenCalled()
    expect(requestsBeforeUnload()).toBe(false)
    expect(wrapper.findAllComponents(VFileInput)[0].text()).toContain('opened.json')

    await fillRealInput(realInput('position'), '1')
    expect(requestsBeforeUnload()).toBe(false)
    await key('Enter', {}, realInput('position'))
    expect(data.hasUnsavedChanges.value).toBe(false)
    expect(requestsBeforeUnload()).toBe(true)

    const candidate = new File([''], 'candidate.json')
    await chooseChartFile(candidate)
    ControlledFileReader.instances[1].complete('{"info":{"bpm":220}}')
    await settle()

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('仮配置中のノーツがあります'))
    expect(wrapper.findAllComponents(VFileInput)[0].text()).toContain('opened.json')
    expect(wrapper.text()).toContain('仮配置：1個')
    expect(data.chartObject.value.info.bpm).toBe(140)

    await chooseChartFile(candidate)
    ControlledFileReader.instances[2].complete('{"info":{"bpm":220}}')
    await settle()

    expect(wrapper.findAllComponents(VFileInput)[0].text()).toContain('candidate.json')
    expect(wrapper.text()).toContain('仮配置：0個')
    expect(data.chartObject.value.info.bpm).toBe(220)
    expect(requestsBeforeUnload()).toBe(false)
  })

  it('ショートカットでバックアップしても警告を続け、JSON書き出しとアンマウントで解除する', async () => {
    setup([], true)
    await fillRealInput(realInput('BPM'), '160')
    expect(requestsBeforeUnload()).toBe(true)

    await key('s', { ctrlKey: true })
    expect(JSON.parse(localStorage.getItem('chart-editor__backup')!).info.bpm).toBe(160)
    expect(requestsBeforeUnload()).toBe(true)

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await chooseChartFile(new File([''], 'other.json'))
    ControlledFileReader.instances[0].complete('{"info":{"bpm":220}}')
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('未保存の譜面変更があります'))

    vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:test') })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    findButton('名前をつけて保存').click()
    await settle()
    expect(requestsBeforeUnload()).toBe(false)

    await fillRealInput(realInput('BPM'), '180')
    expect(requestsBeforeUnload()).toBe(true)
    wrapper.unmount()
    expect(requestsBeforeUnload()).toBe(false)
  })

  it('ファイル選択のキャンセルとバックアップ復元のあとに、古い読み込みが譜面を上書きしない', async () => {
    const data = setup([], true)
    await chooseChartFile(new File([''], 'canceled.json'))
    const canceled = ControlledFileReader.instances[0]
    const onCanceledLoad = canceled.onload
    realInput('ファイルを選択').dispatchEvent(new Event('cancel', { bubbles: true }))
    canceled.complete('{"info":{"bpm":200}}', onCanceledLoad)
    expect(canceled.abort).toHaveBeenCalledOnce()
    expect(data.chartObject.value.info.bpm).toBe(120)

    await chooseChartFile(new File([''], 'pending.json'))
    const pending = ControlledFileReader.instances[1]
    const onPendingLoad = pending.onload
    localStorage.setItem('chart-editor__backup', '{"info":{"bpm":160}}')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    findButton('復元').click()
    pending.complete('{"info":{"bpm":220}}', onPendingLoad)
    await settle()

    expect(pending.abort).toHaveBeenCalledOnce()
    expect(data.chartObject.value.info.bpm).toBe(160)
    expect(data.history.canUndo.value).toBe(true)
    expect(requestsBeforeUnload()).toBe(true)

    await chooseChartFile(new File([''], 'unmounted.json'))
    const unmounted = ControlledFileReader.instances[2]
    const onUnmountedLoad = unmounted.onload
    wrapper.unmount()
    unmounted.complete('{"info":{"bpm":240}}', onUnmountedLoad)

    expect(unmounted.abort).toHaveBeenCalledOnce()
    expect(data.chartObject.value.info.bpm).toBe(160)
  })
})

describe('画面からショートカットで編集する', () => {
  it('挿入モード外では配置せず、配置欄で仮配置・確定し、一回のUndoで戻せる', async () => {
    const data = setup()

    // モードがオフの間は、仮配置も確定挿入も行わない。
    await key('i')
    await key('Enter')
    await key('Enter', { ctrlKey: true })
    expect(data.currentChart.value).toHaveLength(0)

    // 同じposition欄のEnterとMod+Enterが、別々の操作になることを確認する。
    await key('i')
    const position = wrapper.get('[data-editor-placement] input[aria-label="position"]').element

    await key('Enter', {}, position)
    expect(wrapper.text()).toContain('仮配置：1個')
    expect(data.history.canUndo.value).toBe(false)

    await key('Enter', { ctrlKey: true }, position)
    expect(data.currentChart.value).toHaveLength(1)
    expect(wrapper.text()).toContain('仮配置：0個')
    expect(data.history.entries.value).toHaveLength(1)

    await key('z', { ctrlKey: true })
    expect(data.currentChart.value).toHaveLength(0)

    await key('z', { metaKey: true, shiftKey: true })
    expect(data.currentChart.value).toHaveLength(1)
  })

  it('再帰したロング終点欄のMod+Enterでも仮配置を追加せず確定する', async () => {
    const data = setup()

    // 終点のさらに子を作り、再帰したフォームから操作する。
    await wrapper.get('input[aria-label="ノート種別"]').setValue('2')
    findButton('ここに終点を追加').click()
    await settle()
    const positions = wrapper.findAll('[data-editor-placement] input[aria-label="position"]')
    expect(positions).toHaveLength(3)

    const leaf = positions[2].element

    await key('Enter', {}, leaf)
    expect(wrapper.text()).toContain('仮配置：1個')

    await key('Enter', { metaKey: true }, leaf)
    expect(data.currentChart.value).toHaveLength(1)
    expect(data.currentChart.value[0].end[0].end).toHaveLength(1)
    expect(wrapper.text()).toContain('仮配置：0個')
    expect(data.history.entries.value).toHaveLength(1)
  })

  it('全選択はボタンとMod+Aで同じ対象を選び、仮配置・他難易度・再生を保つ', async () => {
    const data = setup([note(), note({ index: 2, type: 100, measure: 1 })])
    data.chartObject.value.hard = [note()]

    // 既存ノーツと重ならない位置に仮配置し、全選択後も残っているかを確認する。
    await wrapper.get('[data-editor-placement] input[aria-label="position"]').setValue('1')
    await key('Enter')
    const preview = wrapper.getComponent(Preview)
    await key(' ')
    expect(preview.classes()).toContain('playing')

    const chart = data.currentChart.value
    const event = await key('a', { metaKey: true })
    expect(event.defaultPrevented).toBe(true)
    expect(chart.every(note => note.isSelected)).toBe(true)
    expect(data.currentChart.value).toBe(chart)
    expect(data.chartObject.value.hard[0].isSelected).not.toBe(true)
    expect(wrapper.text()).toContain('仮配置：1個')
    expect(data.history.canUndo.value).toBe(false)
    expect(preview.classes()).toContain('playing')

    // キー操作とボタン操作で、選択対象と再生継続の動作を揃える。
    chart.forEach(note => {
      note.isSelected = false
    })

    findButton('すべて選択').click()
    await settle()
    expect(chart.every(note => note.isSelected)).toBe(true)
    expect(preview.classes()).toContain('playing')

    const input = wrapper.get('input[aria-label="BPM"]').element
    expect((await key('a', { ctrlKey: true }, input)).defaultPrevented).toBe(false)
  })

  it('Shift+Aは再生とノーツの参照を保って全選択解除し、入力やダイアログの操作を優先する', async () => {
    const data = setup([
      note({ isSelected: true }),
      note({ index: 2, measure: 1, isSelected: true }),
    ])
    data.chartObject.value.hard = [note({ isSelected: true })]
    const chart = data.currentChart.value
    const [first, second] = chart
    const preview = wrapper.getComponent(Preview)

    await key(' ')
    const input = wrapper.get('input[aria-label="BPM"]').element
    expect((await key('A', { shiftKey: true }, input)).defaultPrevented).toBe(false)
    expect((await key('A', { shiftKey: true, isComposing: true })).defaultPrevented).toBe(false)
    await key('Delete')
    expect(document.querySelector('.v-dialog.v-overlay--active')).not.toBeNull()
    expect((await key('A', { shiftKey: true })).defaultPrevented).toBe(false)
    expect(chart.map(note => note.isSelected)).toEqual([true, true])
    await key('Escape')
    expect(preview.classes()).toContain('playing')

    const event = await key('A', { shiftKey: true })

    expect(event.defaultPrevented).toBe(true)
    expect(data.currentChart.value).toBe(chart)
    expect(chart[0]).toBe(first)
    expect(chart[1]).toBe(second)
    expect(chart.map(note => note.isSelected)).toEqual([false, false])
    expect(data.chartObject.value.hard[0].isSelected).toBe(true)
    expect(preview.classes()).toContain('playing')
    expect(data.history.canUndo.value).toBe(false)
  })

  it('選択ノーツのダイアログで左右反転すると、選択したノーツだけを一回のUndoで戻せる', async () => {
    const data = setup([
      note({ type: 3, lane: 1, isSelected: true, option: ['2', '1', '3'] }),
      note({ index: 2, lane: 2 }),
    ])
    findButton('ノーツの一括操作').click()
    await settle()
    const dialog = document.querySelector('.v-dialog.v-overlay--active')!

    findButton('左右反転', dialog).click()
    await settle()

    expect(data.currentChart.value).toMatchObject([
      { type: 4, lane: 5, isSelected: true, option: ['2', '-1', '3'] },
      { type: 1, lane: 2 },
    ])
    expect(data.history.entries.value).toHaveLength(1)

    await key('Escape')
    await key('z', { ctrlKey: true })

    expect(data.currentChart.value[0]).toMatchObject({
      type: 3,
      lane: 1,
      option: ['2', '1', '3'],
      isSelected: true,
    })
  })

  it('小節メニューで対象範囲を切り替えて反転し、別小節へ伸びるロングの全体を扱う', async () => {
    const data = setup([
      note({ type: 2, end: [note({ measure: 1, position: 3, lane: 4 })] }),
      note({ index: 2, type: 2, measure: 1, lane: 2, isSelected: true, end: [note({ measure: 2, lane: 1 })] }),
      note({ index: 3, measure: 1, position: 1, lane: 1 }),
      note({ index: 4, measure: 2, position: 1, lane: 1 }),
    ], true)
    data.chartObject.value.hard = [note({ measure: 1, isSelected: true })]
    const measure = wrapper.findAllComponents(Measure)[1]
    await measure.get('button').trigger('click')
    await settle()
    const menu = document.querySelector('.v-menu.v-overlay--active')!
    await fillRealInput(realInput('複製先小節', menu), '2')

    findButton('左右反転', menu).click()
    await settle()

    const chart = data.currentChart.value
    expect(chart.map(note => note.lane)).toEqual([1, 4, 5, 1])
    expect(chart[0].end[0].lane).toBe(4)
    expect(chart[1].end[0]).toMatchObject({ measure: 2, lane: 5 })
    expect(data.chartObject.value.hard[0].lane).toBe(1)
    expect(data.history.entries.value).toHaveLength(1)

    realInput('チェック済みのみ対象', menu).click()
    await settle()
    findButton('左右反転', menu).click()
    await settle()

    expect(chart.map(note => note.lane)).toEqual([1, 2, 5, 1])
    expect(chart[1].end[0].lane).toBe(1)
    expect(chart.map(note => Boolean(note.isSelected))).toEqual([false, true, false, false])
    expect(data.history.entries.value).toHaveLength(2)
  })

  it('挿入フォームのVuetifyセレクトでフリック種別を変えてもoption入力を引き継ぐ', async () => {
    setup([], true)
    const select = wrapper.findAllComponents(VSelect).find(select => select.props('label') === 'ノート種別')!

    /** Vuetifyのオーバーレイを開き、表示された種別を選ぶ。 */
    async function choose(label: string) {
      await select.get('.v-field').trigger('mousedown', { button: 0 })
      await settle()
      const options = document.querySelectorAll('.v-menu.v-overlay--active [role="option"]')
      const option = [...options].find(item => item.textContent?.trim() === label) as HTMLElement
      expect(option).toBeDefined()
      option.click()
      await settle()
    }

    await choose('左フリック')
    await fillRealInput(realInput('width'), '2')
    await fillRealInput(realInput('offsetNumer'), '1')
    await fillRealInput(realInput('orbit'), '-0.8')
    await choose('下フリック')

    expect(select.props('modelValue')).toBe(7)
    expect(realInput('width').value).toBe('2')
    expect(realInput('offsetNumer').value).toBe('1')
    expect(realInput('offsetDenom').value).toBe('')
    expect(realInput('orbit').value).toBe('-0.8')
  })

  it('Deleteは確認だけを開き、Escで閉じても選択を保つ。削除確定は一回でUndoできる', async () => {
    const data = setup([note({ isSelected: true })])

    await key('Delete')
    expect(document.querySelector('.v-dialog.v-overlay--active')).not.toBeNull()
    expect(data.currentChart.value).toHaveLength(1)

    // 長押しでは閉じず、通常のEscでも選択解除まで続けて実行しない。
    await key('Escape', { repeat: true })
    expect(document.querySelector('.v-dialog.v-overlay--active')).not.toBeNull()
    await key('Escape')
    expect(document.querySelector('.v-dialog.v-overlay--active')).toBeNull()
    expect(data.currentChart.value[0].isSelected).toBe(true)

    await key('Delete')
    findButton('削除する', document.body).click()
    await settle()
    expect(data.currentChart.value).toHaveLength(0)
    expect(data.history.entries.value).toHaveLength(1)

    await key('z', { ctrlKey: true })
    expect(data.currentChart.value).toHaveLength(1)
    expect(data.currentChart.value[0].isSelected).toBe(false)

    await key('Delete')
    expect(document.querySelector('.v-dialog.v-overlay--active')).toBeNull()
  })

  it('Escは実際のメニューを閉じてから、次の一回で停止、その次で選択解除する', async () => {
    const data = setup([note({ isSelected: true })])

    // 再生中に実際のVMenuを開き、Escの処理順を検証する。
    await key(' ')
    const preview = wrapper.getComponent(Preview)
    await wrapper.get('input[aria-label="ノート種別"]').setValue('94')
    findButton('テクスチャをデータベースから探す').click()
    await settle()
    expect(document.querySelector('.v-menu.v-overlay--active')).not.toBeNull()
    expect((await key('a', { ctrlKey: true })).defaultPrevented).toBe(false)
    await key('Escape')
    expect(document.querySelector('.v-menu.v-overlay--active')).toBeNull()
    expect(preview.classes()).toContain('playing')
    expect(data.currentChart.value[0].isSelected).toBe(true)

    await key('Escape', {}, findButton('すべて選択'))
    expect(preview.classes()).not.toContain('playing')
    expect(data.currentChart.value[0].isSelected).toBe(true)

    await vi.advanceTimersByTimeAsync(50)
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 250, behavior: 'auto' })

    await key('Escape')
    expect(data.currentChart.value[0].isSelected).toBe(false)
  })

  it.each(['停止ボタン', 'Space', 'Esc'])('EOFの表示を保持し、%sで編集に戻ると再生倍率を変更できる', async stopWith => {
    // 選択肢にない保存値は捨て、実際のVuetifyメニューから2.00xを選ぶ。
    localStorage.setItem('chart-editor__playback-rate', '1.8')
    localStorage.setItem('chart-editor__show-keybeam', 'true')
    localStorage.setItem('chart-editor__simulate-led', 'true')
    const data = setup([
      note({ isSelected: true, measure: 1, position: 3 }),
      note({ index: 2, type: 99, lane: -1, measure: 1, position: 4 }),
      note({ index: 3, measure: 1, position: 4, lane: 2 }),
      note({ index: 4, type: 96, lane: -1, measure: 1, position: 4, option: ['32', '64', '128'] }),
      note({ index: 5, measure: 1, position: 5 }),
      note({ index: 6, type: 96, lane: -1, measure: 2, option: ['0', '0', '0'] }),
    ], true)
    const preview = wrapper.getComponent(Preview)
    const select = preview.findAllComponents(VSelect).find(item => item.props('label') === '再生倍率')!
    const originalChart = JSON.stringify(data.chartObject.value)
    const content = preview.get<HTMLElement>('.preview-content')
    const download = vi.fn((_blob: Blob) => 'blob:preview-rate-test')
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = download
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const save = findButton('名前をつけて保存')
    save.click()

    /** 開いたセレクトのオーバーレイから倍率を選択する。 */
    async function chooseRate(label: string) {
      await select.get('.v-field').trigger('mousedown', { button: 0 })
      await settle()
      const option = [...document.querySelectorAll<HTMLElement>('.v-overlay--active [role="option"]')]
        .find(item => item.textContent?.trim() === label)
      expect(option).toBeDefined()
      option?.click()
      await settle()
    }

    expect(select.text()).toContain('1.00x')
    await chooseRate('2.00x')
    expect(select.text()).toContain('2.00x')
    expect(localStorage.getItem('chart-editor__playback-rate')).toBe('2')
    save.click()

    // 2倍速でEOFを通過するフレームを実行し、EOF以後のノーツとLEDを除く。
    let now = 0
    let frameId = 0
    const frames = new Map<number, FrameRequestCallback>()
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback)
      return frameId
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))

    await key(' ')
    expect(select.props('disabled')).toBe(true)
    expect(frames.size).toBeGreaterThan(0)
    now = 1650
    const callbacks = [...frames.values()]
    frames.clear()
    callbacks.forEach(callback => callback(now))
    await settle()

    expect(preview.classes()).toContain('playing')
    expect(content.element.style.transform).toBe('translate3d(0, 600px, 0)')
    expect(preview.get('.combo strong').text()).toBe('2')
    expect(preview.get<HTMLElement>('.led.left').element.style.background).toBe('rgb(32, 64, 128)')
    expect(select.props('disabled')).toBe(true)
    expect(JSON.stringify(data.chartObject.value)).toBe(originalChart)

    if (stopWith === '停止ボタン') {
      const stop = preview.findAll('button').find(item => item.text().endsWith('停止'))!
      await stop.trigger('click')
    } else {
      await key(stopWith === 'Space' ? ' ' : 'Escape')
    }
    await vi.advanceTimersByTimeAsync(50)

    expect(preview.classes()).not.toContain('playing')
    expect(content.element.style.transform).toBe('')
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 250, behavior: 'auto' })
    expect(data.currentChart.value[0].isSelected).toBe(true)
    expect(select.props('disabled')).toBe(false)

    await chooseRate('1.00x')
    expect(select.text()).toContain('1.00x')
    expect(localStorage.getItem('chart-editor__playback-rate')).toBe('1')

    const reading = Promise.all(download.mock.calls.map(([blob]) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(blob)
    })))
    await vi.advanceTimersByTimeAsync(10)
    const saved = await reading
    expect(saved).toHaveLength(2)
    expect(saved[1]).toBe(saved[0])
  })

  it('実際のダイアログ内でもCmd+Sでバックアップし、?でガイドの追加説明を表示する', async () => {
    const data = setup([note()])

    await key('?')
    const guide = document.querySelector('.v-dialog.v-overlay--active .usage-content')!
    expect(guide.textContent).toContain('Mod+A')
    expect(guide.textContent).toContain('現在の難易度の全ノーツ・制御オブジェクト')
    expect(guide.textContent).toContain('文字の全選択')

    await key('s', { metaKey: true })
    expect(localStorage.getItem('chart-editor__backup')).not.toBeNull()
    expect(data.currentChart.value).toHaveLength(1)
  })

  it('Object表示では再生を始めず、入力・ボタンの標準キーも妨げない', async () => {
    setup()

    await wrapper.get('input[aria-label="Object表示モード"]').setValue(true)
    await key(' ')
    expect(wrapper.getComponent(Preview).classes()).not.toContain('playing')

    await wrapper.get('input[aria-label="Object表示モード"]').setValue(false)
    expect((await key(' ', {}, findButton('すべて選択'))).defaultPrevented).toBe(false)
    expect((await key('Enter', {}, wrapper.get('input[aria-label="BPM"]').element)).defaultPrevented).toBe(false)
    expect(wrapper.getComponent(Preview).classes()).not.toContain('playing')
  })

  it('ノート挿入モードの再帰終点から Shift+矢印でロング全体を移動し、そのまま確定挿入できる', async () => {
    const data = setup([note({ type: 99, measure: 3 })])

    // ロング種別を選び、第1終点の下に子終点を追加する。
    await wrapper.get('input[aria-label="ノート種別"]').setValue('2')
    findButton('ここに終点を追加').click()
    await settle()

    const endPositions = wrapper.findAll('[data-editor-placement] input[aria-label="position"]')
    const leafPosition = endPositions[2].element

    // 初期状態（始点 lane=1）から左移動は始点下限 1 で止まり、右・上移動は全体を動かす。
    expect((await key('ArrowLeft', { shiftKey: true }, leafPosition)).defaultPrevented).toBe(true)
    expect((await key('ArrowRight', { shiftKey: true }, leafPosition)).defaultPrevented).toBe(true)
    expect((await key('ArrowUp', { shiftKey: true }, leafPosition)).defaultPrevented).toBe(true)

    // 仮配置から確定挿入し、始点・中点・子終点がすべて移動後の位置で保存されることを確認する。
    await key('Enter', {}, leafPosition)
    await key('Enter', { ctrlKey: true }, leafPosition)

    const inserted = data.currentChart.value.find(item => item.type === 2)!

    expect(inserted).toMatchObject({ lane: 2, measure: 1, position: 1, split: 8 })
    expect(inserted.end[0]).toMatchObject({ lane: 2, measure: 1, position: 2, split: 8 })
    expect(inserted.end[0].end[0]).toMatchObject({ lane: 2, measure: 1, position: 3, split: 8 })
    expect(data.history.entries.value).toHaveLength(1)
  })
})
