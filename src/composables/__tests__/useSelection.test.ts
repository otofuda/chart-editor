import { describe, it, expect, vi } from 'vitest'
import { useChartData } from '../useChartData'
import { useSelection } from '../useSelection'
import type { ExtendedNoteData } from '../../types'

/**
 * 選択操作の検証用に、必要な項目だけを変更したノーツを作る。
 *
 * @param overrides 種別・位置・選択状態など、初期値から変更する項目
 * @returns 選択処理へ渡すノーツデータ
 */
function makeNote(overrides: Partial<ExtendedNoteData> = {}): ExtendedNoteData {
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

/** 譜面・選択処理・通知先を生成し、選択操作の状態を確認できるようにする。 */
function setup() {
  const chartData = useChartData()
  const showSnackbar = vi.fn()
  const selection = useSelection(chartData, showSnackbar)

  return { chartData, selection, showSnackbar }
}

describe('useSelection', () => {
  it('配置済みフリックの種別を一括変更しても、それぞれの横オフセットと任意のoptionを引き継ぐ', () => {
    const chartData = useChartData()
    const selection = useSelection(chartData, vi.fn())
    const options = [['-1', '1', '3', '', '-0.5', '追加項目'], ['2', '', '', '1.5']]
    chartData.chartObject.value.easy = [
      makeNote({ type: 3, index: 1, isSelected: true, option: options[0] }),
      makeNote({ type: 6, index: 2, isSelected: true, option: options[1] }),
    ]

    selection.selectionChangeType(7)

    expect(chartData.currentChart.value.map(note => note.type)).toEqual([7, 7])
    expect(chartData.currentChart.value.map(note => note.option)).toEqual(options)
    expect(chartData.history.entries.value).toHaveLength(1)

    chartData.history.undo()
    expect(chartData.currentChart.value.map(note => note.type)).toEqual([3, 6])
    expect(chartData.currentChart.value.map(note => note.option)).toEqual(options)
  })

  it('全選択は条件やTypeに関係なく現在の難易度のルートだけを選び、参照と履歴を保つ', () => {
    const { chartData, selection } = setup()
    const child = makeNote({ isSelected: false })
    chartData.chartObject.value.easy = [
      makeNote({ type: 1, measure: 0 }),
      makeNote({ index: 2, type: 2, measure: 1, end: [child] }),
      makeNote({ index: 3, type: 5, measure: 10 }),
      makeNote({ index: 4, type: 100, measure: 20 }),
      makeNote({ index: 5, type: 999, measure: 100, isSelected: true }),
    ]
    chartData.chartObject.value.hard = [makeNote({ isSelected: false })]

    // 全選択が、条件付き一括選択の絞り込み設定を参照・変更しないことを確認する。
    selection.batchSelectTypes.value = [1]
    selection.batchSelectStart.value = 5
    selection.batchSelectEnd.value = 10

    const chart = chartData.currentChart.value
    const roots = [...chart]
    const history = [...chartData.history.entries.value]

    selection.selectionAll()
    selection.selectionAll()

    expect(selection.selectionNumber.value).toBe(5)
    expect(chart.every(note => note.isSelected)).toBe(true)
    expect(chartData.currentChart.value).toBe(chart)

    // 参照・子ノーツ・他難易度・選択条件・履歴を保っていることを確認する。
    chart.forEach((note, index) => expect(note).toBe(roots[index]))
    expect((chart[1].end[0] as ExtendedNoteData).isSelected).toBe(false)
    expect(chartData.chartObject.value.hard[0].isSelected).toBe(false)
    expect(selection.batchSelectTypes.value).toEqual([1])
    expect(selection.batchSelectStart.value).toBe(5)
    expect(selection.batchSelectEnd.value).toBe(10)
    expect(chartData.history.entries.value).toEqual(history)
    expect(chartData.history.canUndo.value).toBe(false)
  })

  it('空譜面の全選択は履歴を作らず、切り替え後の難易度を対象にできる', () => {
    const { chartData, selection } = setup()

    selection.selectionAll()

    expect(selection.selectionNumber.value).toBe(0)
    expect(chartData.history.canUndo.value).toBe(false)

    chartData.chartObject.value.extra = [makeNote({ isSelected: false })]
    chartData.currentDifficulty.value = 'extra'

    selection.selectionAll()

    expect(selection.selectionNumber.value).toBe(1)
    expect(chartData.history.canUndo.value).toBe(false)
  })

  it('初期状態でバッチ選択リストは空', () => {
    const { selection } = setup()
    expect(selection.batchSelectTarget.value.length).toBe(0)
  })

  it('batchSelectTargetはbatchSelectTypesでフィルタされる', () => {
    const { chartData, selection } = setup()
    chartData.chartObject.value.easy = [makeNote({ index: 1, type: 1 })]
    chartData.currentDifficulty.value = 'easy'
    // type 1 を選択対象に追加
    selection.batchSelectTypes.value = [1]
    expect(selection.batchSelectTarget.value.length).toBe(1)
  })

  it('batchSelectTypesが空だとbatchSelectTargetも空', () => {
    const { chartData, selection } = setup()
    chartData.chartObject.value.easy = [makeNote({ index: 1, type: 1 })]
    chartData.currentDifficulty.value = 'easy'
    selection.batchSelectTypes.value = []
    expect(selection.batchSelectTarget.value.length).toBe(0)
  })

  it('selectionClearでisSelectedがfalseになる', () => {
    const { chartData, selection } = setup()
    chartData.chartObject.value.easy = [makeNote({ index: 1, isSelected: true } as any)]
    chartData.currentDifficulty.value = 'easy'
    selection.selectionClear()
    expect(chartData.currentChart.value[0].isSelected).toBe(false)
  })

  it('selectionAddMeasureでネスト終点の小節も再帰的に移動する', () => {
    const { chartData, selection } = setup()
    const nestedLN = makeNote({
      index: 1,
      type: 2,
      measure: 2,
      isSelected: true,
      end: [
        makeNote({
          type: 1,
          measure: 3,
          end: [
            makeNote({
              type: 89,
              measure: 4,
              end: [],
            }),
          ],
        }),
      ],
    })
    chartData.chartObject.value.easy = [nestedLN]
    chartData.currentDifficulty.value = 'easy'

    selection.selectionAddMeasure(2)
    const note = chartData.currentChart.value[0]
    expect(note.measure).toBe(4)
    expect(note.end[0].measure).toBe(5)
    expect(note.end[0].end[0].measure).toBe(6)
  })
})

describe('optionの一括変更', () => {
  /** 現在の難易度に、指定したノーツを選択済みの状態で配置する。 */
  function setupSelected(notes: Partial<ExtendedNoteData>[]) {
    const s = setup()

    s.chartData.chartObject.value.easy = notes.map((note, i) =>
      makeNote({ index: i + 1, isSelected: true, ...note })
    )

    return s
  }

  it.each([
    { notes: [], reason: '1つ以上' },
    { notes: [{ type: 3 }, { type: 1 }], reason: '同一' },
    { notes: [{ type: 3 }, { type: 4 }, { type: 5 }], reason: '同一' },
    { notes: [{ type: 1 }, { type: 89 }], reason: '同一' },
    { notes: [{ type: 90, option: ['90'] }], reason: '対象外' },
    { notes: [{ type: 99 }], reason: 'ありません' },
    { notes: [{ type: 92 }], reason: 'ありません' },
  ])('利用条件を満たさない場合は全件変更しない: $reason', ({ notes, reason }) => {
    const s = setupSelected(notes)
    const before = JSON.stringify(s.chartData.chartObject.value)

    expect(s.selection.selectionOptionsDisabledReason.value).toContain(reason)
    expect(s.selection.selectionChangeOptions({ 0: '2' })).toBe(false)
    expect(JSON.stringify(s.chartData.chartObject.value)).toBe(before)
    expect(s.chartData.history.canUndo.value).toBe(false)
  })

  it.each([
    [3, 4],
    [6, 7],
    [3, 4, 6, 7],
    [7, 6, 4, 3],
  ])('方向が混在するフリックのoptionを変更し、各typeと未指定項目を保持する: %j', (...types) => {
    const s = setupSelected(types.map((type, index) => ({
      type,
      option: ['2', String(index), '4', '1.5', '0'],
    })))

    // 共通typeはなくても、フリック同士なら既存の5項目を編集できる。
    expect(s.selection.selectionCommonType.value).toBeNull()
    expect(s.selection.selectionOptionsDisabledReason.value).toBe('')
    expect(s.selection.selectionOptionDefinitions.value.map(opt => opt.label))
      .toEqual(['width', 'offsetNumer', 'offsetDenom', 'speed', 'orbit'])
    expect(s.selection.selectionChangeOptions({ 0: '3', 4: '-0.5' })).toBe(true)

    expect(s.chartData.currentChart.value.map(note => note.type)).toEqual(types)
    expect(s.chartData.currentChart.value.map(note => note.option)).toEqual(
      types.map((_, index) => ['3', String(index), '4', '1.5', '-0.5'])
    )

    // 混在フリックの変更も、1回の操作で元のoptionへ戻せる。
    s.chartData.history.undo()
    expect(s.chartData.currentChart.value.map(note => note.type)).toEqual(types)
    expect(s.chartData.currentChart.value.map(note => note.option)).toEqual(
      types.map((_, index) => ['2', String(index), '4', '1.5', '0'])
    )
  })

  it('共通typeと既存定義を返し、フリックの指定項目だけを変更する', () => {
    const s = setupSelected([
      { type: 3, option: ['2', '1', '4', '1.5', '0', 'extra'] },
      { type: 3, option: ['3', '2', '8', '2', '1'] },
      { type: 4, option: ['4'], isSelected: false },
    ])
    const other = makeNote({ type: 3, isSelected: true, option: ['5'] })
    s.chartData.chartObject.value.hard = [other]

    expect(s.selection.selectionNotes.value).toHaveLength(2)
    expect(s.selection.selectionCommonType.value).toBe(3)
    expect(s.selection.selectionOptionDefinitions.value.map(opt => opt.label))
      .toEqual(['width', 'offsetNumer', 'offsetDenom', 'speed', 'orbit'])

    // 指定した添字だけを変更し、定義外の値や別難易度のノーツも保持する。
    expect(s.selection.selectionChangeOptions({ 0: '4', 4: '-0.5' })).toBe(true)

    const [first, second, unselected] = s.chartData.currentChart.value
    expect(first.option).toEqual(['4', '1', '4', '1.5', '-0.5', 'extra'])
    expect(second.option).toEqual(['4', '2', '8', '2', '-0.5'])
    expect(unselected.option).toEqual(['4'])
    expect(other.option).toEqual(['5'])

    // 一方の配列を直接編集しても、もう一方のノーツには影響しない。
    expect(first.option).not.toBe(second.option)
    first.option[0] = '9'
    expect(second.option[0]).toBe('4')
    expect(s.showSnackbar).toHaveBeenLastCalledWith('2個のノーツのオプションを一括変更しました')
  })

  it('短い配列を空文字で補い、空欄と0をそのまま適用する', () => {
    const s = setupSelected([
      { type: 3, option: ['2'] },
      { type: 3, option: [] },
    ])

    expect(s.selection.selectionChangeOptions({ 0: '', 4: '0' })).toBe(true)

    s.chartData.currentChart.value.forEach(note => {
      expect(note.option).toEqual(['', '', '', '', '0'])
      expect(Object.keys(note.option)).toHaveLength(5)
    })
  })

  it.each([
    {},
    { '-1': '2' },
    { 5: '2' },
    { '0.5': '2' },
    { NaN: '2' },
    { '01': '2' },
  ])('空の指定や不正な添字では、一部にも適用しない: %j', changes => {
    const s = setupSelected([
      { type: 3, option: ['1'] },
      { type: 3, option: ['2'] },
    ])
    const before = JSON.stringify(s.chartData.chartObject.value)

    // 正しい添字が混ざっていても、不正な指定があれば全体を変更しない。
    const patch = Object.keys(changes).length ? { 0: '3', ...changes } : changes

    expect(s.selection.selectionChangeOptions(patch)).toBe(false)
    expect(JSON.stringify(s.chartData.chartObject.value)).toBe(before)
    expect(s.chartData.history.canUndo.value).toBe(false)
  })

  it.each([2, 5, 94, 100])('type:%iは1件の選択でも変更できる', type => {
    const child = makeNote({ option: ['child'], isSelected: true })
    const s = setupSelected([{ type, option: [], end: [child] }])
    const value = type === 100 ? 'コメントを一括変更' : '1.25'

    expect(s.selection.selectionChangeOptions({ 0: value })).toBe(true)
    expect(s.chartData.currentChart.value[0].option).toEqual([value])
    expect(s.chartData.currentChart.value[0].end[0].option).toEqual(['child'])
  })

  it('複数ノーツの変更を1回の操作として取り消し・やり直しできる', () => {
    const s = setupSelected([
      { type: 3, option: ['2'] },
      { type: 3, option: ['3'] },
    ])

    expect(s.selection.selectionChangeOptions({ 0: '4', 4: '1.5' })).toBe(true)

    s.chartData.history.undo()
    expect(s.chartData.currentChart.value.map(note => note.option)).toEqual([['2'], ['3']])
    expect(s.chartData.history.canUndo.value).toBe(false)

    s.chartData.history.redo()
    expect(s.chartData.currentChart.value.map(note => note.option))
      .toEqual([['4', '', '', '', '1.5'], ['4', '', '', '', '1.5']])
  })
})
