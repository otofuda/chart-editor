import { describe, it, expect } from 'vitest'
import { useChartData, normalizeChartData } from '../useChartData'

describe('useChartData', () => {
  it('初期状態でデフォルト値が正しく設定されている', () => {
    const data = useChartData()
    expect(data.currentDifficulty.value).toBe('easy')
    expect(data.chartObject.value.info.bpm).toBe(120)
    expect(data.chartObject.value.info.beat).toBe(4)
    expect(data.chartObject.value.info.offset).toBe(0)
  })

  it('難易度を変更するとcurrentChartが切り替わる', () => {
    const data = useChartData()
    data.chartObject.value.hard = [
      { index: 1, type: 1, lane: 1, measure: 0, position: 0, split: 8, option: [], end: [] }
    ]
    data.currentDifficulty.value = 'hard'
    expect(data.currentChart.value.length).toBe(1)
    expect(data.currentChart.value[0].lane).toBe(1)
  })

  it('ノーツが空のときmaxMeasureは1を返す', () => {
    const data = useChartData()
    expect(data.maxMeasure.value).toBe(1)
  })

  it('deleteNotesで指定インデックスのノートが削除される', () => {
    const data = useChartData()
    data.chartObject.value.easy = [
      { index: 1, type: 1, lane: 1, measure: 0, position: 0, split: 8, option: [], end: [] },
      { index: 2, type: 1, lane: 2, measure: 0, position: 0, split: 8, option: [], end: [] }
    ]
    data.currentDifficulty.value = 'easy'
    data.deleteNotes(1)
    expect(data.currentChart.value.length).toBe(1)
    expect(data.currentChart.value[0].index).toBe(2)
  })

  it('measureDataが少なくとも1要素を返す', () => {
    const data = useChartData()
    expect(data.measureData.value.length).toBeGreaterThanOrEqual(1)
  })

  it('beatHeightが0より大きい初期値を持つ', () => {
    const data = useChartData()
    expect(data.beatHeight.value).toBeGreaterThan(0)
  })

  it.each(['', '-', 'abc', NaN, Infinity])('オフセット編集中の%sを0として計算し、NaNの座標を生成しない', value => {
    const data = useChartData()
    data.chartObject.value.info.offset = value as any
    expect(data.musicOffset.value).toBe(0)
    expect(data.measureData.value.every(measure => Number.isFinite(measure.measureReachTime) && Number.isFinite(measure.measurePositionBottom))).toBe(true)
  })
})

describe('normalizeChartData', () => {
  it('null または undefined の場合でもデフォルトの譜面構造を返す', () => {
    const normalized = normalizeChartData(null)
    expect(normalized.raku).toEqual([])
    expect(normalized.easy).toEqual([])
    expect(normalized.normal).toEqual([])
    expect(normalized.hard).toEqual([])
    expect(normalized.extra).toEqual([])
    expect(normalized.info).toEqual({
      version: 2,
      offset: 0,
      bpm: 120,
      beat: 4,
    })
  })

  it('index が未定義のノートに index を付与し isSelected を false にする', () => {
    const raw = {
      easy: [
        { type: 1, lane: 1, measure: 0, position: 0, split: 8, option: [], end: [] },
        { type: 2, lane: 2, measure: 0, position: 2, split: 8, option: [], end: [] },
      ],
    }
    const normalized = normalizeChartData(raw as any)
    expect(normalized.easy[0].index).toBe(0)
    expect(normalized.easy[0].isSelected).toBe(false)
    expect(normalized.easy[1].index).toBe(1)
    expect(normalized.easy[1].isSelected).toBe(false)
  })

  it('既存の index を維持しつつ isSelected を false に正規化する', () => {
    const raw = {
      hard: [
        { index: 5, isSelected: true, type: 1, lane: 1, measure: 0, position: 0, split: 8, option: [], end: [] },
      ],
    }
    const normalized = normalizeChartData(raw as any)
    expect(normalized.hard[0].index).toBe(5)
    expect(normalized.hard[0].isSelected).toBe(false)
  })

  it.each([
    { indices: [1, 1] },
    { indices: [undefined, 0] },
    { indices: [0, undefined, 2] },
    { indices: [5, 5, undefined, 0] },
    { indices: [NaN, Infinity, -Infinity] },
  ])('indexの重複や欠落を解消し、後続ノーツの既存番号と衝突しない: $indices', ({ indices }) => {
    const raw = {
      easy: indices.map((index, measure) => ({
        index, type: 1, lane: 1 as const, measure, position: 0, split: 8, option: [], end: [],
      })),
    }
    const original = structuredClone(raw)
    const normalized = normalizeChartData(raw)

    expect(new Set(normalized.easy.map(note => note.index)).size).toBe(indices.length)
    normalized.easy.forEach((note, i) => {
      expect(Number.isFinite(note.index)).toBe(true)
      expect(note).toEqual({ ...raw.easy[i], index: note.index, isSelected: false })
      const index = indices[i]
      if (Number.isFinite(index) && indices.indexOf(index) === i) {
        expect(note.index).toBe(index)
      }
    })
    expect(raw).toEqual(original)
  })
})

describe('JSONを基準にした未保存判定', () => {
  it('全難易度のノーツ編集を、表示中の難易度に関係なく検知する', () => {
    const data = useChartData()

    expect(data.hasUnsavedChanges.value).toBe(false)

    for (const difficulty of data.difficulties) {
      data.chartObject.value[difficulty].push({
        type: 1, lane: 1, measure: 0, position: 0, split: 8, option: [], end: [],
      })

      expect(data.hasUnsavedChanges.value, difficulty).toBe(true)
      data.chartObject.value[difficulty].pop()
      expect(data.hasUnsavedChanges.value, difficulty).toBe(false)
    }
  })

  it('履歴上限と分岐を経たあとも、譜面情報が初期値に戻れば変更なしになる', () => {
    const data = useChartData()

    for (let offset = 1; offset <= 105; offset++) {
      data.history.run({ label: 'オフセット変更' }, () => {
        data.chartObject.value.info.offset = offset
      })
    }
    data.history.undo()
    expect(data.hasUnsavedChanges.value).toBe(true)

    // 比較基準の履歴を失った状態で分岐し、項目の並びだけが異なるinfoへ戻す。
    data.history.run({ label: '初期値へ戻す' }, () => {
      data.chartObject.value.info = { beat: 4, bpm: 120, offset: 0, version: 2 }
    })

    expect(data.history.canRedo.value).toBe(false)
    expect(data.hasUnsavedChanges.value).toBe(false)
    data.history.undo()
    expect(data.hasUnsavedChanges.value).toBe(true)
    data.history.redo()
    expect(data.hasUnsavedChanges.value).toBe(false)
  })
})
