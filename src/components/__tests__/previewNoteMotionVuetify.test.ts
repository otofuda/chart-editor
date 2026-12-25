import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { VMenu } from 'vuetify/components/VMenu'
import { VCheckbox } from 'vuetify/components/VCheckbox'
import { VSwitch } from 'vuetify/components/VSwitch'
import type { ExtendedNoteData, Measure } from '../../types'
import {
  appendNotesKey,
  copyNotesToDifficultyKey,
  deleteNotesKey,
  getMovedNoteKey,
  setAppendNoteInfoKey,
  showSnackbarKey,
} from '../../composables/injectionKeys'
import Preview from '../Preview.vue'
import Note from '../Note.vue'
import LongNote from '../LongNote.vue'

/** 操作パネルの設定と、再生フレームからの描画を結び付けるための選択ラベル。 */
const MOTION_LABEL = 'ノーツ個別の speed・orbit を再現 (β)'

/** 通常の4拍小節を並べ、途中の再生位置でノーツの変位を比較できるタイムライン。 */
const measures: Measure[] = Array.from({ length: 6 }, (_, measure) => ({
  measure,
  measureBeat: 4,
  measureBpm: 120,
  measureHeight: 400,
  measureLength: 2000,
  measurePositionBottom: measure * 400,
  measureReachTime: measure * 2000,
}))

/** 個別描画と無関係な装飾を簡略化し、子要素を表示する。 */
const layout = defineComponent({
  setup: (_, { slots }) => () => h('div', slots.default?.()),
})

let wrapper: VueWrapper | undefined
let now = 0
let frameId = 0
let frames: Map<number, FrameRequestCallback>

beforeEach(() => {
  localStorage.clear()
  now = 0
  frameId = 0
  frames = new Map()

  vi.useFakeTimers()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.stubGlobal('innerHeight', 900)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.body.innerHTML = ''

  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** 倍率や軌道の違いが、通常ノーツとロングの両方へ現れる検証用ノーツを作る。 */
function note(overrides: Partial<ExtendedNoteData> = {}): ExtendedNoteData {
  return {
    index: 1,
    type: 1,
    lane: 1,
    measure: 2,
    position: 0,
    split: 4,
    option: ['2', '1'],
    end: [],
    ...overrides,
  }
}

/**
 * 実際のVuetifyのメニューとスイッチを使い、プレビューを描画する。
 * activatorが渡すrefを含め、入力からノーツ要素までの参照の受け渡しを検証する。
 *
 * @param restored 起動時から個別描画をONにする保存値を用意する場合はtrue。
 * @param chart 検証用に描画する譜面。省略時は速度と軌道が異なる通常ノーツとロングを描画する。
 */
function setup(restored: boolean, chart?: ExtendedNoteData[]) {
  if (restored) {
    localStorage.setItem('chart-editor__simulate-note-motion', 'true')
  }

  wrapper = mount(Preview, {
    attachTo: document.body,
    props: {
      infoObject: { bpm: 120, beat: 4, offset: 0, version: 2 },
      measureData: measures,
      beatHeight: 100,
      currentChart: chart ?? [
        note(),
        note({
          index: 2,
          type: 2,
          measure: 1,
          position: 2,
          end: [note({ index: 3, position: 2, option: ['0.5', '-1', 'ease'] })],
        }),
      ],
    },
    global: {
      plugins: [createVuetify()],
      components: { VMenu, VSwitch, VCheckbox },
      stubs: {
        ...Object.fromEntries([
          'v-expansion-panels', 'v-expansion-panel', 'v-expansion-panel-title',
          'v-expansion-panel-text', 'v-card', 'v-card-text', 'v-card-actions',
          'v-list', 'v-list-item', 'v-list-item-title', 'v-icon', 'v-divider',
          'v-spacer', 'v-radio-group', 'v-radio', 'v-text-field',
          'v-slider', 'v-tooltip', 'v-textarea', 'v-select', 'v-row', 'v-col',
        ].map(name => [name, layout])),
        'v-btn': defineComponent({
          props: ['disabled'],
          setup: (props, { slots }) => () => h('button', {
            disabled: props.disabled,
          }, slots.default?.()),
        }),
        NoteShadow: true,
      },
      provide: {
        [showSnackbarKey as symbol]: vi.fn(),
        [deleteNotesKey as symbol]: vi.fn(),
        [appendNotesKey as symbol]: vi.fn(),
        [getMovedNoteKey as symbol]: vi.fn(),
        [copyNotesToDifficultyKey as symbol]: vi.fn(),
        [setAppendNoteInfoKey as symbol]: vi.fn(),
      },
    },
  })

  const switchComponent = wrapper.findAllComponents(VSwitch)
    .find(component => component.props('label') === MOTION_LABEL)!

  return {
    wrapper,
    input: switchComponent.get('input[type="checkbox"]'),
    start: wrapper.findAll('.control button').find(button => button.text().endsWith('再生'))!,
    stop: wrapper.findAll('.control button').find(button => button.text().endsWith('停止'))!,
  }
}

/** 音源なしの再生時計を指定時刻まで進め、予約された描画フレームを実行する。 */
async function drawFrame(time: number) {
  now = time

  const callbacks = [...frames.values()]
  frames.clear()

  callbacks.forEach(callback => callback(time))
  await nextTick()
}

describe('実際のVuetify入力から個別描画までの接続', () => {
  it.each([false, true])('speed・orbitのON/OFFと再再生を反映する（保存値から復元=%s）', async restored => {
    const { wrapper: view, input, start, stop } = setup(restored)
    const tap = view.getComponent(Note).get('.note').element as HTMLElement
    const long = view.getComponent(LongNote)
    const root = long.get('.note').element as HTMLElement

    expect((input.element as HTMLInputElement).checked).toBe(restored)

    await input.setValue(true)
    expect(tap.style.transform).toBe('')

    await start.trigger('click')
    await drawFrame(2500)

    expect(tap.style.transform).toBe('translate3d(46.875px, -300px, 0)')
    expect(root.style.transform).toBe('translate3d(15.625px, -100px, 0)')
    expect(view.getComponent(Note).getComponent(VMenu).vm.activatorEl).toBe(tap)
    expect(long.getComponent(VMenu).vm.activatorEl).toBe(root)

    await input.setValue(false)
    await drawFrame(3000)

    expect(tap.style.transform).toBe('')
    expect(root.style.transform).toBe('')

    await input.setValue(true)
    expect(tap.style.transform).toBe('translate3d(31.25px, -200px, 0)')

    await stop.trigger('click')
    expect(tap.style.transform).toBe('')
    expect(root.style.transform).toBe('')

    await start.trigger('click')
    await drawFrame(5500)
    expect(tap.style.transform).toBe('translate3d(46.875px, -300px, 0)')

    view.unmount()
    wrapper = undefined

    expect(tap.style.transform).toBe('')
  })

  it.each([
    { option: ['-1', '1'], left: '0px' },
    { option: ['-1', '1', ''], left: '0px' },
    { option: ['-1', '1', '0'], left: '0px' },
    { option: ['-1', '1', '3'], left: '20px' },
    { option: ['-1', '1', '', '1.5'], left: '60px' },
  ])('フリックの到達エフェクトをノーツ本体の位置に表示する ($option)', async ({ option, left }) => {
    localStorage.setItem('chart-editor__show-keybeam', 'true')
    localStorage.setItem('chart-editor__show-flick-effect', 'true')
    const { wrapper: view, start } = setup(false, [
      note({ type: 3, lane: 2, measure: 1, position: 1, option }),
    ])
    const flick = view.getComponent(Note).get<HTMLElement>('.note').element

    await start.trigger('click')
    // 1小節の1/4に到達する2500msのフレームで比較する。
    await drawFrame(2500)

    const effect = view.get<HTMLElement>('.flick-effect.-left').element
    expect(flick.style.left).toBe(left)
    expect(effect.style.left).toBe(flick.style.left)
    expect(effect.style.width).toBe(flick.style.width)
  })
})

describe('プレビューの譜面時計とFXの接続', () => {
  it.each([0.5, 1, 2])('倍率%sで500msを補間し、途中ONと停止を反映する', async rate => {
    localStorage.setItem('chart-editor__playback-rate', String(rate))
    const chart = [note({ type: 88, measure: 0, lane: -1, option: ['lane', 'alpha', '0', '500'] })]
    const before = JSON.stringify(chart)
    const { wrapper: view, start, stop } = setup(false, chart)
    const stage = view.get('.preview-stage').element as HTMLElement
    const toggle = view.findAllComponents(VCheckbox)
      .find(component => component.props('label') === 'エフェクトをプレビュー')!.get('input')

    await start.trigger('click')
    await drawFrame(250 / rate)
    expect(stage.classList.contains('fx-active')).toBe(false)

    await toggle.setValue(true)
    expect(stage.style.getPropertyValue('--fx-lane')).toBe('0.5')
    expect(stage.querySelector('.preview-effects')).toBeTruthy()
    expect(stage.querySelector('.control')).toBeNull()

    await drawFrame(500 / rate)
    expect(stage.style.getPropertyValue('--fx-lane')).toBe('0')
    await toggle.setValue(false)
    expect(stage.style.getPropertyValue('--fx-lane')).toBe('')
    await toggle.setValue(true)
    await stop.trigger('click')

    expect(stage.classList.contains('fx-active')).toBe(false)
    expect(stage.style.getPropertyValue('--fx-lane')).toBe('')
    expect(JSON.stringify(chart)).toBe(before)
  })

  it('RGBのみの分離から帯の移動・部分反転と全画面反転を合成し、EOFで固定する', async () => {
    localStorage.setItem('chart-editor__preview-fx', 'true')
    const chart = [
      note({ type: 88, lane: -1, measure: 0, option: ['glitch', 'rgbSplit', '20'] }),
      note({ type: 88, lane: -1, measure: 0, position: 1, index: 2, option: ['glitch', 'intensity', '1'] }),
      note({ type: 88, lane: -1, measure: 0, position: 1, index: 3, option: ['glitch', 'invertBlend', '1'] }),
      note({ type: 88, lane: -1, measure: 0, position: 1, index: 4, option: ['screen', 'invertBlend', '1', '1000'] }),
      note({ type: 99, lane: -1, measure: 0, position: 2, index: 5, option: [] }),
    ]
    const { wrapper: view, start, stop } = setup(false, chart)
    const stage = view.get('.preview-stage')

    await start.trigger('click')
    await drawFrame(250)

    expect(Number(stage.get('[result="left"]').attributes('dx'))).toBeCloseTo(-6.72)
    expect(Number(stage.get('[result="right"]').attributes('dx'))).toBeCloseTo(6.72)
    expect(stage.get('[result="g"]').attributes('in')).toBe('SourceGraphic')
    expect(stage.find('[result="negative0"]').exists()).toBe(false)

    await drawFrame(1300)
    expect(stage.attributes('style')).toContain('invert(0.5)')
    const bands = stage.findAll('[result^="slice"]')
    expect(bands).toHaveLength(3)
    for (const [i, band] of bands.entries()) {
      const negative = stage.get(`[result="negative${i}"]`)
      expect(negative.attributes('in')).toBe('rgb')
      expect(negative.attributes('y')).toBe(band.attributes('y'))
      expect(negative.attributes('height')).toBe(band.attributes('height'))
    }

    const frozen = stage.get('filter').html()
    await drawFrame(3000)
    expect(stage.get('filter').html()).toBe(frozen)
    await stop.trigger('click')
    expect(stage.find('filter').exists()).toBe(false)
    expect(stage.attributes('style') ?? '').not.toContain('invert')
  })
})

it('減光の3項目・ノイズ・横ずれなしの帯内反転を別々に反映し、defaultで各層を外す', async () => {
  localStorage.setItem('chart-editor__preview-fx', 'true')
  const options = [
    ['vignette', 'intensity', '0.8'],
    ['vignette', 'radius', '0.25'],
    ['vignette', 'smoothness', '0.5'],
    ['noise', 'intensity', '0.6'],
    ['glitch', 'invertBlend', '0.7'],
  ]
  const chart = options.flatMap((option, i) => [
    note({ type: 88, lane: -1, measure: 0, index: i, option }),
    note({ type: 88, lane: -1, measure: 1, index: i + 5, option: [...option.slice(0, 2), 'default'] }),
  ])
  const { wrapper: view, start } = setup(false, chart)
  const stage = view.get('.preview-stage')

  await start.trigger('click')
  await drawFrame(100)
  const noise = stage.get<HTMLElement>('.fx-noise').element
  const position = noise.style.backgroundPosition
  expect(noise.style.opacity).toBe('0.6')
  expect(stage.get('.fx-overlay:not(.fx-noise)').attributes('style')).toContain('transparent 25%')
  expect(stage.get('.fx-overlay:not(.fx-noise)').attributes('style')).toContain('0.8) 50%')
  expect(stage.find('feOffset').exists()).toBe(false)
  expect(stage.get('[result="negative0"]').attributes('in')).toBe('SourceGraphic')

  await drawFrame(250)
  expect(noise.style.backgroundPosition).not.toBe(position)
  await drawFrame(2000)
  expect(stage.find('filter').exists()).toBe(false)
  expect(stage.find('.fx-overlay').exists()).toBe(false)
  expect(stage.classes()).not.toContain('fx-active')
})
