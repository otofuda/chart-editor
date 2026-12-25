import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { ref, type Ref } from 'vue'
import type { ExtendedNoteData } from '../../types'
import { useChartData } from '../useChartData'
import { useFileIO } from '../useFileIO'
import { useSelection } from '../useSelection'
import { ControlledFileReader } from './controlledFileReader'

/** 実際の譜面状態とファイル操作を接続し、通知をテストから確認できるようにする。 */
function setup() {
  const chartData = useChartData()
  const showSnackbar = vi.fn()
  const fileIO = useFileIO(chartData, showSnackbar)
  return { chartData, fileIO, showSnackbar }
}

/** ダウンロード用に作られたBlobを、保存JSONとして検証できる文字列にする。 */
function readSavedText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

describe('useFileIO', () => {
  it('一括変更した空欄は保存時に補完され、編集中のoptionは保持する', async () => {
    const { chartData, fileIO, showSnackbar } = setup()
    chartData.chartObject.value.easy = [
      {
        type: 3,
        lane: 1,
        measure: 0,
        position: 0,
        split: 4,
        option: ['3', '2', '4', '2'],
        end: [],
        isSelected: true,
      },
    ]

    // 編集中は、空欄を既定値へ置き換えずに保持する。
    const selection = useSelection(chartData, showSnackbar)
    expect(selection.selectionChangeOptions({ 0: '', 3: '', 4: '0.5' })).toBe(true)

    const option = ['', '2', '4', '', '0.5']
    expect(chartData.currentChart.value[0].option).toEqual(option)

    // ダウンロード用のJSONだけが、既存の保存処理で補完されることを確認する。
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:test')
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL
    })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      fileIO.saveFile()
      const text = await readSavedText(createObjectURL.mock.calls[0][0])

      expect(JSON.parse(text).easy[0].option).toEqual(['-1', '2', '4', '1', '0.5'])
      expect(chartData.currentChart.value[0].option).toEqual(option)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('反転したフリックの保存JSONに、本体が鏡像位置を復元できる分数を出力する', async () => {
    const { chartData, fileIO, showSnackbar } = setup()
    const chart = [
      { type: 3, lane: 2 as const, position: 1, option: ['-1', '1', '3', '1.5', '0.8'] },
      { type: 6, lane: 4 as const, position: 2, option: ['2', '-1'] },
    ].map((note, index) => ({
      ...note,
      index,
      measure: 0,
      split: 4,
      end: [],
      isSelected: true,
    }))
    chartData.chartObject.value.easy = chart
    const original = structuredClone(chart)
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:test')
    vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      fileIO.saveFile()
      useSelection(chartData, showSnackbar).selectionMirror()
      fileIO.saveFile()
      const before = JSON.parse(await readSavedText(createObjectURL.mock.calls[0][0])).easy
      const after = JSON.parse(await readSavedText(createObjectURL.mock.calls[1][0])).easy

      expect(after).toEqual([
        { type: 4, lane: 4, measure: 0, position: 1, split: 4, end: [], option: ['-1', '-1', '3', '1.5', '-0.8'] },
        { type: 6, lane: 2, measure: 0, position: 2, split: 4, end: [], option: ['2', '-1'] },
      ])

      for (let index = 0; index < before.length; index++) {
        const source = before[index]
        const mirrored = after[index]
        // ChartParserの描画座標と判定エフェクトが参照する中心座標。
        const center = source.lane + (source.option.length >= 3 ? Number(source.option[1]) / Number(source.option[2]) : 0)
        const reflectedCenter = mirrored.lane + (mirrored.option.length >= 3 ? Number(mirrored.option[1]) / Number(mirrored.option[2]) : 0)

        expect(reflectedCenter).toBeCloseTo(6 - center)
        expect(mirrored.option[0]).toBe(original[index].option[0])
      }
      expect(chartData.currentChart.value[1].option).toEqual(['2', '-1'])
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('分子だけ指定された既存のフリックとテクスチャを、無編集で開いて保存しても分母を追加しない', async () => {
    const { fileIO } = setup()
    const notes = [
      { type: 3, option: ['-1', '1'] },
      { type: 90, option: ['4', '-1', '-2'] },
      { type: 94, option: ['texture/test.png', '1', '0.25', '1'] },
    ].map((note, position) => ({
      ...note,
      lane: 2,
      measure: 0,
      position,
      split: 4,
      end: [],
    }))
    const file = new File([JSON.stringify({ easy: notes })], 'legacy.json', { type: 'application/json' })
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:test')
    vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      fileIO.readFile(file)
      await vi.waitFor(() => expect(fileIO.isLoaded.value).toBe(true))
      fileIO.saveFile()
      const saved = JSON.parse(await readSavedText(createObjectURL.mock.calls[0][0]))

      expect(saved.easy).toEqual(notes)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })

  it('newFileを呼ぶとisLoadedがtrueになる', () => {
    const { fileIO } = setup()
    expect(fileIO.isLoaded.value).toBe(false)
    fileIO.newFile()
    expect(fileIO.isLoaded.value).toBe(true)
  })

  it('saveFileを呼ぶとaタグが作成される', () => {
    const { fileIO } = setup()
    const createElement = vi.spyOn(document, 'createElement')
    try {
      fileIO.saveFile()
    } catch {
      // jsdom環境ではclick()が例外になる場合がある
    }
    expect(createElement).toHaveBeenCalledWith('a')
    vi.restoreAllMocks()
  })

  it('readAudioFileにnullを渡しても例外が発生しない', () => {
    const { fileIO } = setup()
    expect(() => fileIO.readAudioFile(null)).not.toThrow()
  })

  it('fileNameの初期値が設定されている', () => {
    const { fileIO } = setup()
    expect(typeof fileIO.fileName.value).toBe('string')
  })

  it('保存JSONでoptionとendを正規化し、編集中の譜面は変更しない', async () => {
    const { chartData, fileIO } = setup()
    const base = { type: 1, lane: 1 as const, measure: 0, position: 0, split: 4, option: [], end: [] }
    const notes = [
      { ...base, type: 98, option: ['120'], end: [{ ...base }] },
      { ...base, type: 2, option: ['', '1.5'], end: [
        { ...base, option: ['', '', 'ease'], end: [{ ...base, type: 89, option: ['', '', '', '2'] }] },
      ] },
    ]
    chartData.chartObject.value.normal = notes
    const original = JSON.stringify(chartData.chartObject.value)
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:test')
    vi.stubGlobal('URL', class extends URL { static createObjectURL = createObjectURL })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      fileIO.saveFile()
      const text = await readSavedText(createObjectURL.mock.calls[0][0])
      const saved = JSON.parse(text)
      expect(saved.normal[0]).toMatchObject({ lane: -1, end: [] })
      expect(saved.normal[1].option).toEqual(['1', '1.5'])
      expect(saved.normal[1].end[0].option).toEqual(['1', '0', 'ease'])
      expect(saved.normal[1].end[0].end[0].option).toEqual(['1', '0', 'linear', '2'])
      expect(JSON.stringify(chartData.chartObject.value)).toBe(original)
    } finally {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    }
  })
})

describe('ファイル変更時の再生停止と読み込みの競合', () => {
  beforeEach(() => {
    ControlledFileReader.instances = []
    vi.stubGlobal('FileReader', ControlledFileReader)
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  /** 読み込み完了の順番と適用前の処理を検証できるようにする。 */
  function setupChange(preAppendNotes?: Ref<ExtendedNoteData[]>) {
    const chartData = useChartData()
    const beforeChange = vi.fn()
    const showSnackbar = vi.fn()
    const io = useFileIO(chartData, showSnackbar, beforeChange, preAppendNotes)
    const text = (bpm = 180) => JSON.stringify({ ...chartData.chartObject.value, info: { bpm, beat: 4, offset: 0, version: 2 } })
    return { chartData, beforeChange, showSnackbar, io, text }
  }

  it('ファイル選択直後と、読み込み結果を適用する前に再生を止める', () => {
    const s = setupChange()
    s.io.readFile(new File([''], 'next.json'))
    expect(s.beforeChange).toHaveBeenCalledOnce()
    expect(s.chartData.chartObject.value.info.bpm).toBe(120)
    s.beforeChange.mockImplementation(() => expect(s.chartData.chartObject.value.info.bpm).toBe(120))
    ControlledFileReader.instances[0].complete(s.text())
    expect(s.beforeChange).toHaveBeenCalledTimes(2)
    expect(s.chartData.chartObject.value.info.bpm).toBe(180)
    expect(s.io.isLoaded.value).toBe(true)
  })

  it('読み込み成功でだけ履歴をリセットし、失敗・選択解除・古い通知では維持する', () => {
    const s = setupChange()
    s.chartData.history.run({ label: 'BPM変更' }, () => { s.chartData.chartObject.value.info.bpm = 160 })
    s.chartData.history.undo()
    s.io.readFile(new File([''], 'broken.json'))
    ControlledFileReader.instances[0].complete('{')
    expect(s.chartData.history.canRedo.value).toBe(true)
    s.io.readFile(new File([''], 'old.json'))
    const old = ControlledFileReader.instances[1]
    const queued = old.onload
    s.io.readFile(null)
    old.complete(s.text(300), queued)
    expect(s.chartData.history.canRedo.value).toBe(true)
    s.io.readFile(new File([''], 'next.json'))
    expect(s.chartData.history.entries.value).toHaveLength(1)
    ControlledFileReader.instances[2].complete(s.text(220))
    expect(s.chartData.history.entries.value).toEqual([])
    expect(s.chartData.history.canRedo.value).toBe(false)
    expect(s.chartData.chartObject.value.info.bpm).toBe(220)
  })

  it('名前をつけて保存しても履歴をリセットしない', () => {
    const s = setupChange()
    s.chartData.history.run({ label: 'BPM変更' }, () => { s.chartData.chartObject.value.info.bpm = 160 })
    vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:test') })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    s.io.saveFile()
    expect(s.chartData.history.entries.value).toHaveLength(1)
    expect(s.chartData.history.canUndo.value).toBe(true)
  })

  it('未確定の入力がある間は警告し、ダウンロード要求の成功時点の譜面を基準にする', () => {
    const { chartData, io, showSnackbar } = setupChange()
    const pendingBpm = ref(120)
    chartData.history.beginEdit({ label: 'BPM変更' }, {
      isDirty: () => pendingBpm.value !== chartData.chartObject.value.info.bpm,
      finish: () => { chartData.chartObject.value.info.bpm = pendingBpm.value },
    })
    pendingBpm.value = 160

    expect(chartData.chartObject.value.info.bpm).toBe(120)
    expect(io.needsDiscardConfirmation.value).toBe(true)

    vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:test') })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementationOnce(() => {
      throw new Error('failed')
    })
    io.saveFile()

    expect(showSnackbar).toHaveBeenLastCalledWith(expect.stringContaining('保存できませんでした'))
    expect(chartData.chartObject.value.info.bpm).toBe(160)
    expect(chartData.hasUnsavedChanges.value).toBe(true)
    expect(chartData.history.entries.value).toHaveLength(1)

    click.mockImplementation(() => {})
    io.saveFile()

    expect(chartData.hasUnsavedChanges.value).toBe(false)
    chartData.history.undo()
    expect(chartData.hasUnsavedChanges.value).toBe(true)
    chartData.history.redo()
    expect(chartData.hasUnsavedChanges.value).toBe(false)
  })

  it('読み込み待ちの編集で確認し、キャンセルしたファイルの名前を次の書き出しに使わない', () => {
    const { chartData, io, text } = setupChange()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    io.readFile(new File([''], 'opened.json'))
    ControlledFileReader.instances[0].complete(text(140))
    expect(confirm).not.toHaveBeenCalled()

    const candidate = new File([''], 'candidate.json')
    io.readFile(candidate)
    chartData.history.run({ label: 'BPM変更' }, () => {
      chartData.chartObject.value.info.bpm = 160
    })
    ControlledFileReader.instances[1].complete(text(220))

    expect(confirm).toHaveBeenCalledOnce()
    expect(io.fileName.value).toBe('opened.json')
    expect(chartData.chartObject.value.info.bpm).toBe(160)
    expect(chartData.hasUnsavedChanges.value).toBe(true)
    expect(chartData.history.canUndo.value).toBe(true)

    vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:test') })
    const downloads: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })
    io.saveFile()
    expect(downloads).toEqual(['opened.json'])

    io.readFile(candidate)
    ControlledFileReader.instances[2].complete(text(220))

    expect(confirm).toHaveBeenCalledOnce()
    expect(io.fileName.value).toBe('candidate.json')
    expect(chartData.chartObject.value.info.bpm).toBe(220)
    expect(chartData.hasUnsavedChanges.value).toBe(false)
    expect(chartData.history.canUndo.value).toBe(false)
  })

  it.each(['null', '[]', '{"other":[]}', '{"info":[]}', '{"normal":[null]}', '{"extra":[{"type":2,"end":[null]}]}'])(
    '構造が不正な譜面 %s は確認へ進めず、既存の保存基準を維持する', raw => {
      const { chartData, io, showSnackbar, text } = setupChange()
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
      io.readFile(new File([''], 'opened.json'))
      ControlledFileReader.instances[0].complete(text(140))
      chartData.history.run({ label: 'BPM変更' }, () => {
        chartData.chartObject.value.info.bpm = 160
      })

      io.readFile(new File([''], 'broken.json'))
      ControlledFileReader.instances[1].complete(raw)

      expect(showSnackbar).toHaveBeenCalledWith('譜面ファイルを読み込めませんでした')
      expect(confirm).not.toHaveBeenCalled()
      expect(io.fileName.value).toBe('opened.json')
      expect(chartData.chartObject.value.info.bpm).toBe(160)
      expect(chartData.hasUnsavedChanges.value).toBe(true)
      chartData.history.undo()
      expect(chartData.hasUnsavedChanges.value).toBe(false)
    },
  )

  it('ロングの子や分岐のoptionを比較し、選択フラグ・内部番号・保存時補完と等価な値を除く', () => {
    const { chartData, io } = setupChange()
    const tap = { type: 1, lane: 1, measure: 0, position: 0, split: 4, option: [], end: [] }
    const leaf = { ...tap, type: 89, measure: 2, option: ['1', '0', 'ease', '2'] }
    const hold = { ...tap, type: 2, end: [{ ...tap, measure: 1, end: [leaf] }, { ...tap, measure: 2 }] }
    io.readFile(new File([''], 'long.json'))
    ControlledFileReader.instances[0].complete(JSON.stringify({ extra: [hold] }))

    const root = chartData.chartObject.value.extra[0]
    root.index = 999
    root.isSelected = true
    root.end[0].option = ['', '', 'linear']
    chartData.beatHeight.value += 10
    chartData.isSimulateStop.value = true

    expect(chartData.hasUnsavedChanges.value).toBe(false)
    chartData.history.run({ label: 'ロングの幅を編集' }, () => {
      root.end[0].end[0].option[3] = '3'
    })
    expect(chartData.hasUnsavedChanges.value).toBe(true)
    chartData.history.undo()
    expect(chartData.hasUnsavedChanges.value).toBe(false)
  })

  it('仮配置と編集がある新規作成をキャンセルでき、承認時は空の譜面を初期基準にする', () => {
    const draft = { type: 1, lane: 1 as const, measure: 0, position: 0, split: 4, option: [], end: [] }
    const preAppendNotes = ref<ExtendedNoteData[]>([])
    const { chartData, io, text } = setupChange(preAppendNotes)
    io.readFile(new File([''], 'opened.json'))
    ControlledFileReader.instances[0].complete(text(140))
    chartData.history.run({ label: 'BPM変更' }, () => {
      chartData.chartObject.value.info.bpm = 160
    })
    preAppendNotes.value.push(draft)

    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    io.newFile()

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('仮配置中のノーツがあります'))
    expect(io.fileName.value).toBe('opened.json')
    expect(chartData.chartObject.value.info.bpm).toBe(160)
    expect(preAppendNotes.value).toHaveLength(1)

    io.newFile()

    expect(io.fileName.value).toBe('default.json')
    expect(chartData.chartObject.value.info.bpm).toBe(120)
    expect(chartData.history.canUndo.value).toBe(false)
    expect(preAppendNotes.value).toHaveLength(0)
    expect(io.needsDiscardConfirmation.value).toBe(false)
  })

  it('読み込み時にinfoと編集情報を正規化し、LNのcurveとwidthを保持する', () => {
    const s = setupChange()
    const end = { type: 89, lane: 2, measure: 1, position: 0, split: 4, option: ['1', '0', 'ease', '2'], end: [] }
    const hold = { index: 8, isSelected: true, type: 2, lane: 1, measure: 0, position: 0, split: 4, option: ['1', '0'], end: [end] }
    const raw = {
      info: { bpm: 180, offset: 250 },
      easy: [hold, { type: 1, lane: 3, measure: 1, position: 1, split: 4, option: [], end: [] }],
    }
    s.io.readFile(new File([''], 'partial.json'))
    s.beforeChange.mockImplementation(() => expect(s.chartData.chartObject.value.info.bpm).toBe(120))
    ControlledFileReader.instances[0].complete(JSON.stringify(raw))
    const loaded = s.chartData.chartObject.value
    expect(s.beforeChange).toHaveBeenCalledTimes(2)
    expect(loaded.info).toEqual({ version: 2, bpm: 180, beat: 4, offset: 250 })
    expect(loaded.easy[0]).toEqual({ ...hold, isSelected: false })
    expect(loaded.easy[1]).toEqual({ ...raw.easy[1], index: 1, isSelected: false })
    for (const difficulty of ['raku', 'normal', 'hard', 'extra'] as const) expect(loaded[difficulty]).toEqual([])
    expect(s.io.isLoaded.value).toBe(true)
  })

  it('正規化中のエラーでも現在の譜面を維持し、次の読み込みを妨げない', () => {
    const s = setupChange()
    const original = s.chartData.chartObject.value
    s.io.readFile(new File([''], 'invalid-notes.json'))
    ControlledFileReader.instances[0].complete(JSON.stringify({ easy: {} }))
    expect(s.chartData.chartObject.value).toBe(original)
    expect(s.beforeChange).toHaveBeenCalledOnce()
    expect(s.showSnackbar).toHaveBeenCalledWith(expect.stringContaining('読み込めませんでした'))
    expect(s.io.isLoaded.value).toBe(false)
    s.io.readFile(new File([''], 'retry.json'))
    ControlledFileReader.instances[1].complete(JSON.stringify({ info: { bpm: 220 } }))
    expect(s.chartData.chartObject.value.info).toEqual({ version: 2, bpm: 220, beat: 4, offset: 0 })
    expect(s.io.isLoaded.value).toBe(true)
  })

  it('全難易度のFX警告を知らせ、未対応の配列や重複を読み込み時に削除しない', () => {
    const { io, chartData, showSnackbar } = setupChange()
    const item = { type: 88, lane: -1, measure: 0, position: 1, split: 2, option: ['lane', 'alpha', '1'], end: [] }
    const unknown = ['future', 'mode', 'abc', '', 'custom']
    const hard = [item, { ...item, position: 2, split: 4 }, { ...item, option: unknown }]

    io.readFile(new File([''], 'fx.json'))
    ControlledFileReader.instances[0].complete(JSON.stringify({ hard }))

    expect(showSnackbar).toHaveBeenCalledWith(expect.stringMatching(/不正なFX 1件.*重複FX 1件/))
    expect(chartData.chartObject.value.hard.map(note => note.option)).toEqual([item.option, item.option, unknown])
    expect(chartData.hasUnsavedChanges.value).toBe(false)
  })

  it('番号が重複した譜面を読み込んでLEDを削除しても他のノーツは残る', () => {
    const s = setupChange()
    const tap = { index: 1, type: 1, lane: 1, measure: 0, position: 0, split: 8, option: [], end: [] }
    const led = { ...tap, type: 96, lane: -1, measure: 1, option: ['255', '0', '0'] }
    s.io.readFile(new File([''], 'duplicate-index.json'))
    ControlledFileReader.instances[0].complete(JSON.stringify({ easy: [tap, led] }))

    expect(s.io.isLoaded.value).toBe(true)
    expect(s.chartData.currentChart.value).toHaveLength(2)
    s.chartData.deleteNotes(s.chartData.currentChart.value.find(note => note.type === 96)!.index!)

    expect(s.chartData.currentChart.value).toEqual([{ ...tap, isSelected: false }])
  })

  it('連続選択では前の読み込みを中断し、遅いload通知も新しい譜面を上書きしない', () => {
    const s = setupChange()
    s.io.readFile(new File([''], 'first.json'))
    const first = ControlledFileReader.instances[0]
    const queuedLoad = first.onload
    expect(() => s.io.readFile(new File([''], 'second.json'))).not.toThrow()
    expect(first.abort).toHaveBeenCalledOnce()
    ControlledFileReader.instances[1].complete(s.text(200))
    first.complete(s.text(150), queuedLoad)
    expect(s.chartData.chartObject.value.info.bpm).toBe(200)
    expect(s.io.fileName.value).toBe('second.json')
    expect(s.beforeChange).toHaveBeenCalledTimes(3)
  })

  it.each(['clear', 'new'])('%sで読み込みを取り消すと、遅いload通知を適用しない', action => {
    const s = setupChange()
    s.io.readFile(new File([''], 'first.json'))
    const reader = ControlledFileReader.instances[0]
    const queuedLoad = reader.onload
    if (action === 'new') s.io.newFile()
    else s.io.readFile(null)
    expect(reader.abort).toHaveBeenCalledOnce()
    reader.complete(s.text(300), queuedLoad)
    expect(s.chartData.chartObject.value.info.bpm).toBe(120)
    expect(s.beforeChange).toHaveBeenCalledTimes(2)
  })

  it('不正なJSONでも前の譜面を維持し、エラーを通知して再生は再開しない', () => {
    const s = setupChange()
    s.io.readFile(new File([''], 'broken.json'))
    expect(() => ControlledFileReader.instances[0].complete('{')).not.toThrow()
    expect(s.chartData.chartObject.value.info.bpm).toBe(120)
    expect(s.beforeChange).toHaveBeenCalledOnce()
    expect(s.showSnackbar).toHaveBeenCalledWith(expect.stringContaining('読み込めませんでした'))
  })

  it('読み込みエラーを通知した後も次のファイルを読み込める', () => {
    const s = setupChange()
    s.io.readFile(new File([''], 'failed.json'))
    ControlledFileReader.instances[0].onerror!()
    expect(s.showSnackbar).toHaveBeenCalledOnce()
    s.io.readFile(new File([''], 'retry.json'))
    ControlledFileReader.instances[1].complete(s.text(220))
    expect(s.chartData.chartObject.value.info.bpm).toBe(220)
  })

  it('音源ファイルもsrcを書き換える前にプレビューを終了する', () => {
    const s = setupChange()
    const originalSource = s.io.previewAudio.value.src
    s.beforeChange.mockImplementation(() => expect(s.io.previewAudio.value.src).toBe(originalSource))
    vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:next-track') })
    s.io.readAudioFile(new File([''], 'next.wav'))
    expect(s.beforeChange).toHaveBeenCalledOnce()
    expect(s.io.previewAudio.value.src).toBe('blob:next-track')
  })
})
