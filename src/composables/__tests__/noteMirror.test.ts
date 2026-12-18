import { describe, expect, it, vi } from 'vitest'
import type { ExtendedNoteData } from '@/types'
import { planNoteMirror } from '../noteMirror'
import { useChartData } from '../useChartData'
import { getValidatedNote } from '../useNoteCheck'
import { useSelection } from '../useSelection'

/** 小節・レーン・オプションを上書きして反転対象や比較対象を作る。 */
function note(overrides: Omit<Partial<ExtendedNoteData>, 'lane'> & { lane?: number } = {}): ExtendedNoteData {
  const { lane = 2, ...rest } = overrides

  return {
    measure: 1,
    position: 1,
    split: 4,
    lane: lane as ExtendedNoteData['lane'],
    type: 1,
    option: [],
    end: [],
    ...rest,
  }
}

/** 検証済みの候補だけを反映し、単体テストで続けて反転できるようにする。 */
function mirror(chart: ExtendedNoteData[]): void {
  const result = planNoteMirror(chart, chart)

  if ('error' in result) {
    throw new Error(result.error)
  }

  for (const { source, value } of result.changes) {
    Object.assign(source, value)
  }
}

describe('左右反転の候補', () => {
  it.each([
    { type: 3, option: ['2', '1', '3', '1.5', '0.8', 'extra'], nextType: 4, nextOption: ['2', '-1', '3', '1.5', '-0.8', 'extra'] },
    { type: 4, option: ['-1', '-2', '5', '0.5', '-1'], nextType: 3, nextOption: ['-1', '2', '5', '0.5', '1'] },
    { type: 6, option: ['-1', '2', '-5'], nextType: 6, nextOption: ['-1', '-2', '-5'] },
    { type: 7, option: ['', '', '', '', '-2'], nextType: 7, nextOption: ['', '', '', '', '2'] },
    { type: 3, option: ['-1', '0'], nextType: 4, nextOption: ['-1', '0'] },
    { type: 4, option: ['-1', '1'], nextType: 3, nextOption: ['-1', '1'] },
    { type: 6, option: [], nextType: 6, nextOption: [] },
    { type: 90, option: ['3', '-1', '1', '3', '', '-0.5'], nextType: 90, nextOption: ['4', '-1', '-1', '3', '', '0.5'] },
  ])('type $type の幅・分母・速度とoptionの構造を保って鏡像にする ($option)', ({ type, option, nextType, nextOption }) => {
    const source = note({ type, option })
    const original = structuredClone(source)

    mirror([source])

    expect(source).toEqual({ ...original, lane: 4, type: nextType, option: nextOption })

    mirror([source])

    expect(source).toEqual(original)
  })

  it.each([
    { type: 3, option: ['-1', '1'], expected: ['-1', '1'] },
    { type: 90, option: ['4', '-1', '-1', ''], expected: ['3', '-1', '-1'] },
    { type: 94, option: ['texture/test.png', '1', '0.25', '1'], expected: ['texture/test.png', '1', '0.25', '1'] },
  ])('type $type の末尾の分母が省略されている場合は、基準レーンだけを反転して保存する', ({ type, option, expected }) => {
    const source = note({ type, option })

    mirror([source])

    expect(getValidatedNote(source)).toMatchObject({ lane: 4, option: expected })
  })

  it('始点と複数小節に伸びる枝を反転しても、時刻・曲線・幅と各ノーツの参照を保つ', () => {
    const edge = note({ type: 89, measure: 3, lane: 0, option: ['1.25', '-0.3', 'ease', '1.5'] })
    const branch = note({ measure: 2, lane: 6, end: [edge] })
    const otherBranch = note({ measure: 2, lane: 1.2, option: ['', '0.8'] })
    const source = note({ type: 90, lane: 4.7, option: ['2', '1.5', '-1'], end: [branch, otherBranch] })
    const original = structuredClone(source)
    const ends = source.end

    mirror([source])

    expect(source).toMatchObject({ lane: 1.3, option: ['2', '1.5', '1'] })
    expect(source.end).toBe(ends)
    expect(source.end[0]).toBe(branch)
    expect(branch.end[0]).toBe(edge)
    expect(branch).toMatchObject({ lane: 0, measure: 2 })
    expect(edge).toMatchObject({ lane: 6, measure: 3, option: ['1.25', '0.3', 'ease', '1.5'] })
    expect(otherBranch).toMatchObject({ lane: 4.8, option: ['', '-0.8'] })

    mirror([source])

    expect(source).toEqual(original)
  })

  it.each([
    [[], 1, 5],
    [['2', '1.5', '0.75'], 2, 3],
    [['-1'], 0, 2],
  ] as const)('区切り線のlength %j を保って左右端を反転する', (option, lane, reflected) => {
    const source = note({ type: 95, lane, option: [...option] })
    const original = structuredClone(source)

    mirror([source])

    expect(source.lane).toBe(reflected)
    expect(source.option).toEqual(option.length === 3 ? ['2', '1.5', '-0.75'] : option)

    mirror([source])

    expect(source).toEqual(original)
  })

  it.each([
    { lane: 2, offset: ['1', '3'], reflected: 3, nextOffset: ['2', '3'] },
    { lane: 2, offset: ['1', '1'], reflected: 3, nextOffset: ['0', '1'] },
    { lane: 1, offset: ['7', '3'], reflected: 2, nextOffset: ['2', '3'] },
    { lane: 2, offset: ['0', '3'], reflected: 4, nextOffset: ['0', '3'] },
  ])('テクスチャ $lane + $offset を正の分母で鏡像の位置に配置する', ({ lane, offset, reflected, nextOffset }) => {
    const source = note({ type: 94, lane, option: ['texture/test.png', '-1', '0.25', ...offset, '2', '0.8'] })
    const originalCenter = lane + Number(offset[0]) / Number(offset[1])

    mirror([source])

    expect(source.lane).toBe(reflected)
    expect(source.option).toEqual(['texture/test.png', '-1', '0.25', ...nextOffset, '2', '-0.8'])
    expect(source.lane + Number(source.option[3]) / Number(source.option[4])).toBeCloseTo(6 - originalCenter)

    mirror([source])

    expect(source.lane + Number(source.option[3]) / Number(source.option[4])).toBeCloseTo(originalCenter)
    expect(source.option[6]).toBe('0.8')
  })

  it('音札・ダミー音札・レーンなし制御・小節線非表示制御をその位置とオプションで維持する', () => {
    const chart = [
      note({ type: 5, lane: 3 }),
      note({ type: 90, lane: 3, option: ['5'] }),
      note({ type: 95, lane: 1, position: 0, option: ['-1', '1.2', '0.5'] }),
      note({ type: 96, lane: -1, option: ['255', '81', '81'] }),
      note({ type: 98, lane: -1, option: ['240'] }),
      note({ type: 99, lane: -1 }),
    ]

    expect(planNoteMirror(chart, chart)).toEqual({ changes: [], rootCount: 0 })
  })

  it.each([
    { candidate: note({ type: 3, option: ['-1', '1', '0'] }), reason: '分母' },
    { candidate: note({ type: 4, option: ['-1', '1', '1.5'] }), reason: '分母' },
    { candidate: note({ type: 6, option: ['-1', 'Infinity', '4'] }), reason: '分子' },
    { candidate: note({ type: 7, option: ['-1', '1', '3', '', 'NaN'] }), reason: 'orbit' },
    { candidate: note({ type: 94, lane: 6, option: ['x', '1', '1', '1', '3'] }), reason: '鏡像位置' },
    { candidate: note({ type: 94, option: ['x', '1', '1', '1', '-3'] }), reason: '負の値' },
    { candidate: note({ type: 95, option: ['0'] }), reason: 'length' },
    { candidate: note({ type: 95, lane: 5, option: ['4'] }), reason: 'レーン' },
    { candidate: note({ type: 2, lane: 3, end: [note({ measure: 2, lane: 6.2 })] }), reason: 'レーン' },
  ])('不正な候補がある場合は $reason を通知して、譜面と履歴を維持する', ({ candidate, reason }) => {
    const chartData = useChartData()
    const notify = vi.fn()
    const selection = useSelection(chartData, notify)
    const source = note({ measure: 0, isSelected: true, index: 1 })
    const invalid = { ...candidate, index: 2, isSelected: true }
    const chart = [source, invalid]
    const original = structuredClone(chart)
    chartData.chartObject.value.easy = chart

    selection.selectionMirror()

    expect(chartData.currentChart.value).toEqual(original)
    expect(chartData.history.entries.value).toHaveLength(0)
    expect(notify).toHaveBeenCalledWith(expect.stringContaining(reason))
  })

  it('反転前の選択ノーツ同士の位置交換を許可し、履歴1件で戻す・やり直す', () => {
    const chartData = useChartData()
    const selection = useSelection(chartData, vi.fn())
    chartData.chartObject.value.easy = [
      note({ lane: 1, isSelected: true, index: 1 }),
      note({ type: 3, lane: 5, isSelected: true, index: 2 }),
    ]
    const chart = chartData.currentChart.value

    selection.selectionMirror()

    expect(chartData.currentChart.value).toBe(chart)
    expect(chart.map(({ lane, type }) => [lane, type])).toEqual([[5, 1], [1, 4]])
    expect(chartData.history.entries.value).toHaveLength(1)

    chartData.history.undo()
    expect(chartData.currentChart.value.map(({ lane, type }) => [lane, type])).toEqual([[1, 1], [5, 3]])

    chartData.history.redo()
    expect(chartData.currentChart.value.map(({ lane, type, isSelected }) => [lane, type, isSelected]))
      .toEqual([[5, 1, true], [1, 4, true]])
  })

  it('別小節にあるロングの端点でも、別ルートの端点との重複を検出する', () => {
    const source = note({ type: 2, end: [note({ measure: 4, lane: 1 })] })
    const other = note({ type: 2, lane: 3, end: [note({ measure: 4, lane: 5, position: 2, split: 8 })] })

    expect(planNoteMirror([source, other], [source])).toEqual({ error: expect.stringContaining('4小節') })
    expect(planNoteMirror([other, source], [source])).toEqual({ error: expect.stringContaining('4小節') })
  })

  it('反転後の候補同士で同時刻・同レーンに区切り線が集まる場合は中止する', () => {
    const left = note({ type: 95, lane: 1, option: ['4'] })
    const right = note({ type: 95, lane: 3, option: ['2'] })

    expect(planNoteMirror([left, right], [left, right])).toEqual({ error: expect.stringContaining('重複') })
  })
})
