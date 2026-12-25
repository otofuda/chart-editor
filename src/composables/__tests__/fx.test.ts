import { describe, expect, it, vi } from 'vitest'
import type { NoteData } from 'chart-types'
import { chartJsonKey, createChartJson, readChartJson } from '../chartJson'
import { fxCatalog, fxKeys } from '../fx'
import { buildFxTimeline, evaluateFxState, initialFx } from '../fxTimeline'
import { normalizeChartData, useChartData } from '../useChartData'
import { conflictsWithDraft, getValidatedOptions, hasError, notesConflict } from '../useNoteCheck'
import { useNoteEditor } from '../useNoteEditor'
import { buildPreviewEvents } from '../usePreviewEvents'
import { getPreviewEnd } from '../usePreviewPlayback'

/** 120 BPM、4拍子では1目盛りが250msの位置にイベントを置く。 */
function fx(option: string[], position = 0, measure = 0): NoteData {
  return { type: 88, measure, lane: -1, position, split: 8, option, end: [] }
}

/** 編集用の小節計算を経由し、再生と同じ時刻・終了条件で評価する。 */
function timeline(notes: NoteData[], offset = 0) {
  const data = useChartData()
  data.chartObject.value.info.offset = offset
  data.chartObject.value.easy = notes
  const measures = data.measureData.value

  return buildFxTimeline(notes, measures, getPreviewEnd(notes, measures))
}

describe('FXの譜面操作', () => {
  it('全項目を同時に仮配置し、確定・Undo・Redo・再読込後にも値を保つ', () => {
    const data = useChartData()
    const editor = useNoteEditor(data, vi.fn(), vi.fn())
    editor.changeAppendNoteType(88)
    expect(editor.appendNote.value).toMatchObject({ type: 88, lane: -1, end: [] })

    for (const key of fxKeys) {
      editor.placeNotes(fx([...key.split('.'), String(fxCatalog[key].max)]))
    }
    editor.placeNotes({ ...fx(['1', '2', '3']), type: 96 })
    editor.placeNotes(fx(['glitch', 'rgbSplit', '0']))
    expect(editor.preAppendNotes.value).toHaveLength(11)
    expect(data.hasUnsavedChanges.value).toBe(false)

    editor.appendNotes(...editor.preAppendNotes.value)
    data.history.undo()
    expect(data.currentChart.value).toHaveLength(0)
    data.history.redo()

    const saved = createChartJson(data.chartObject.value)
    const restored = normalizeChartData(readChartJson(JSON.stringify(saved), data.difficulties))
    expect(restored.easy).toHaveLength(11)
    expect(chartJsonKey(createChartJson(restored))).toBe(chartJsonKey(saved))
    expect(saved.easy[0]).not.toHaveProperty('index')
    const state = evaluateFxState(timeline(restored.easy), 0)
    for (const key of fxKeys) {
      expect(state[key]).toBe(fxCatalog[key].max)
    }
    expect(buildPreviewEvents(saved.easy.slice(0, 10), data.measureData.value, '#fff')).toEqual({})
  })

  it('分数が等しい位置では種類と項目の両方が同じときだけ競合する', () => {
    const first = fx(['glitch', 'invertBlend', '1'], 4)
    const second = { ...fx(['glitch', 'invertBlend', '0'], 1), split: 2 }

    for (const conflict of [notesConflict, conflictsWithDraft]) {
      expect(conflict(first, second)).toBe(true)
      expect(conflict(first, fx(['screen', 'invertBlend', '1'], 4))).toBe(false)
      for (const type of [91, 92, 93, 96, 97, 98, 99, 100]) {
        expect(conflict({ ...second, type }, first)).toBe(false)
      }
    }
  })

  it('コピー先の同じ内部番号も照合し、別位置へのコピーと削除を取り消せる', () => {
    const data = useChartData()
    const editor = useNoteEditor(data, vi.fn(), vi.fn())
    editor.appendNotes(fx(['noise', 'intensity', '1', '', 'ease']))
    const original = data.currentChart.value[0]

    editor.appendNotes(original)
    expect(data.currentChart.value).toHaveLength(1)
    editor.copyNotesToDifficulty('hard', editor.getMovedNote(original, 2))
    expect(data.chartObject.value.hard[0]).toMatchObject({
      measure: 2, lane: -1, option: ['noise', 'intensity', '1', '0', 'ease'],
    })

    data.deleteNotes(original.index!)
    expect(data.currentChart.value).toHaveLength(0)
    data.history.undo()
    expect(data.currentChart.value[0].option).toEqual(original.option)
  })

  it.each([
    ['future', 'param', '1', '', 'unknown'],
    ['screen', 'future', '0'],
    ['noise', 'intensity', ''],
    ['lane', 'alpha', '  '],
    ['note', 'glowIntensity', '5.1'],
    ['glitch', 'rgbSplit', '-1'],
    ['glitch', 'rgbSplit', 'Infinity'],
    ['vignette', 'radius', 'NaN'],
    ['noise', 'intensity', '1', '-1'],
    ['noise', 'intensity', '1', 'Infinity'],
    ['noise', 'intensity', '1', '', 'invalid'],
  ])('不正な指定 %s.%s の原文を保存し再生では無視する', (...option) => {
    const note = fx(option)
    const saved = createChartJson(normalizeChartData({ easy: [note] }))

    expect(hasError(note)).toBeTruthy()
    expect(saved.easy[0].option).toEqual(option)
    expect(timeline(saved.easy).size).toBe(0)
  })

  it('末尾だけを省略し、後続指定のある遷移時間は0を補う', () => {
    const required = ['lane', 'alpha', 'default']

    expect(getValidatedOptions(fx([...required, '', '']))).toEqual(required)
    expect(getValidatedOptions(fx([...required, '', 'easeOut']))).toEqual([...required, '0', 'easeOut'])
  })
})

describe('指定譜面時刻でのFX評価', () => {
  it.each([
    ['linear', 0.25], ['ease', 0.15625], ['easeIn', 0.0625], ['easeOut', 0.4375],
  ] as const)('%sの補間と保持を途中から再現する', (easing, value) => {
    const events = timeline([fx(['noise', 'intensity', '1', '1000', easing])])

    expect(evaluateFxState(events, 250)['noise.intensity']).toBe(value)
    expect(evaluateFxState(events, 3000)['noise.intensity']).toBe(1)
    expect(evaluateFxState(events, -1)).toEqual(initialFx)
  })

  it('遷移中の上書きはその時点の値から開始し、defaultは他項目に影響しない', () => {
    const events = timeline([
      fx(['lane', 'alpha', '0', '500']),
      fx(['lane', 'alpha', 'default', '500'], 1),
      fx(['note', 'glowIntensity', '4']),
    ])

    expect(evaluateFxState(events, 500)).toMatchObject({ 'lane.alpha': 0.75, 'note.glowIntensity': 4 })
    expect(evaluateFxState(events, 750)['lane.alpha']).toBe(1)
  })

  it('オフセット・拍子・BPM・STOPを通り、WARPは位置順、重複は後勝ちでEOF後を除く', () => {
    const events = timeline([
      { ...fx(['3']), type: 97 },
      { ...fx(['60']), type: 98 },
      { ...fx([]), type: 92 },
      { ...fx(['4'], 0, 1), type: 93 },
      { ...fx([], 4, 1), type: 99 },
      fx(['glitch', 'rgbSplit', '12'], 4, 1),
      fx(['glitch', 'rgbSplit', '5'], 1, 1),
      fx(['glitch', 'rgbSplit', '24'], 4, 1),
      fx(['glitch', 'rgbSplit', '49'], 5, 1),
      fx(['glitch', 'rgbSplit', '50'], 0, 2),
    ], 125)

    expect(evaluateFxState(events, 3124)).toEqual(initialFx)
    expect(evaluateFxState(events, 3125)['glitch.rgbSplit']).toBe(24)
  })
})
