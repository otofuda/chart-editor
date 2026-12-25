import { describe, expect, it, vi } from 'vitest'
import type { NoteData } from 'chart-types'
import { createChartJson, readChartJson } from '../chartJson'
import { createFlickRange, createGeneratorConfig, generateNotes, validateGeneratedNotes } from '../noteGenerator'
import { useChartData } from '../useChartData'
import { useNoteEditor } from '../useNoteEditor'
import { buildPreviewEvents } from '../usePreviewEvents'

/** 空譜面の先へ1小節生成し、表示範囲外でも直近の拍子が使われることを検証する。 */
function setup(type = 95, option: string[] = []) {
  const config = createGeneratorConfig({
    type, lane: type === 96 ? -1 : 1,
    measure: 32, position: 0, split: 32,
    option, end: [],
  })
  const data = useChartData()
  const editor = useNoteEditor(data, vi.fn(), vi.fn())

  return { config, data, editor, ...editor.generator }
}

describe('音符間隔と補間', () => {
  it('小節頭は非表示制御になり、除外しても残りのspeedは変わらない', () => {
    const { config, previewGeneratedNotes } = setup(95, ['4', '1.0'])
    config.targets.speed = '4.2'

    const all = previewGeneratedNotes(config)
    config.excludeHeads = true
    const filtered = previewGeneratedNotes(config)

    expect(all.notes).toHaveLength(33)
    expect(all.hidden).toEqual([32, 33])
    expect(all.notes[0].option).toEqual(['-1', '1'])
    expect(all.notes.at(-1)?.option).toEqual(['-1', '4.2'])
    expect(all.notes.map(note => Number(note.option[1]))).toEqual(
      Array.from({ length: 33 }, (_, i) => (10 + i) / 10),
    )
    expect(filtered.excluded).toBe(2)
    expect(filtered.notes).toEqual(all.notes.slice(1, -1))
  })

  it('赤から白まで同じ進捗で補間し、中間色を整数に丸める', () => {
    const { config, previewGeneratedNotes } = setup(96, ['255', '0', '0'])
    config.targets = { red: '255', green: '255', blue: '255' }

    const { notes } = previewGeneratedNotes(config)

    expect(notes[0].option).toEqual(['255', '0', '0'])
    expect(notes[16].option).toEqual(['255', '128', '128'])
    expect(notes[32].option).toEqual(['255', '255', '255'])
    expect(notes.every(note => note.lane === -1)).toBe(true)
  })

  it.each([
    ['linear', '0.25'], ['easeIn', '0.0625'], ['easeOut', '0.4375'], ['ease', '0.15625'],
  ] as const)('%sで通常ノーツのspeed・orbitを同時に増減させる', (curve, quarter) => {
    const { config, previewGeneratedNotes } = setup(1, ['0', '2'])
    config.curve = curve
    config.targets = { speed: '1', orbit: '-2' }

    const { notes } = previewGeneratedNotes(config)

    expect(notes[0].option).toEqual(['0', '2'])
    expect(notes[8].option).toEqual([quarter, String(2 - Number(quarter) * 4)])
    expect(notes[32].option).toEqual(['1', '-2'])
  })

  it.each([3, 4, 6, 7])('フリックtype %i の固定幅は-1のまま、補間時は先頭から実幅', type => {
    const { config, previewGeneratedNotes } = setup(type, ['-1', '1', '2'])
    config.interval = 2

    const fixed = previewGeneratedNotes(config)
    config.targets.width = '2'
    const { notes } = previewGeneratedNotes(config)

    expect(fixed.notes[0].option).toEqual(['-1', '1', '2'])
    expect(notes.map(note => note.option)).toEqual([
      ['3', '1', '2'], ['2.5', '1', '2'], ['2', '1', '2'],
    ])
  })

  it('画像と横オフセットを維持し、終了値の幅-1も実幅に変換する', () => {
    const { config, previewGeneratedNotes } = setup(94, ['a.png', '1', '0.25', '1', '3'])
    config.targets = { width: '-1', height: '0.75' }

    const { notes } = previewGeneratedNotes(config)

    expect(notes[16].option).toEqual(['a.png', '2', '0.5', '1', '3'])
    expect(notes[32].option).toEqual(['a.png', '3', '0.75', '1', '3'])
  })

  it('末尾の分母がなく無効だった横オフセットを、速度の指定で有効にしない', () => {
    const { config, previewGeneratedNotes } = setup(3, ['2', '1'])

    expect(previewGeneratedNotes(config).notes[0].option).toEqual(['2', '1'])

    config.start.option[3] = '1'
    config.targets.speed = '2'

    expect(previewGeneratedNotes(config).error).toContain('横オフセットの分母')

    // 元から速度が指定されていれば既存の分母補完を維持する。
    const existing = setup(3, ['2', '1', '', '1'])
    existing.config.targets.speed = '2'

    expect(previewGeneratedNotes(existing.config).notes.at(-1)?.option).toEqual(['2', '1', '1', '2'])
  })

  it('区切り線の幅は非境界の両端でも実幅を使い、小節頭の非表示を優先する', () => {
    const { config, previewGeneratedNotes } = setup(95, ['-1'])
    config.start.position = 16
    config.end.position = 16
    config.interval = 4
    config.targets.length = '1'

    const { notes } = previewGeneratedNotes(config)
    config.excludeHeads = true

    expect(notes.map(note => note.option[0])).toEqual(['5', '4', '-1', '2', '1'])
    expect(previewGeneratedNotes(config).notes.map(note => note.option[0])).toEqual(['5', '4', '2', '1'])
  })

  it('終了位置が間隔に乗らない場合は手前の候補が終了値になる', () => {
    const { config, previewGeneratedNotes } = setup(1, ['1'])
    config.end = { measure: 32, position: 5, split: 16 }
    config.interval = 8
    config.targets.speed = '6'

    const { notes } = previewGeneratedNotes(config)

    expect(notes.map(n => n.position / n.split)).toEqual([0, 2 / 16, 4 / 16])
    expect(notes.map(n => n.option[0])).toEqual(['1', '3.5', '6'])
  })

  it('3/4から5/4をまたぐ32分音符は1/24小節から1/40小節へ切り替わる', () => {
    const { config, data, previewGeneratedNotes } = setup(1)
    data.chartObject.value.info.beat = 3
    data.currentChart.value.push({ ...config.start, type: 97, lane: -1, measure: 33, option: ['5'] })
    config.end = { measure: 34, position: 0, split: 7 }

    const { notes } = previewGeneratedNotes(config)

    expect(notes).toHaveLength(65)
    expect(notes[1]).toMatchObject({ measure: 32, position: 1, split: 24 })
    expect(notes[24]).toMatchObject({ measure: 33, position: 0 })
    expect(notes[25]).toMatchObject({ measure: 33, position: 1, split: 40 })
    expect(notes[64]).toMatchObject({ measure: 34, position: 0 })
    expect(notes.every(note => note.position < note.split)).toBe(true)
  })

  it('小節頭に乗らないステップも次小節に端数を持ち越す', () => {
    const { config } = setup(1)
    config.start.measure = 0
    config.start.position = 31
    config.end = { measure: 1, position: 1, split: 4 }

    const { notes } = generateNotes(config, [{ measureBeat: 3 }, { measureBeat: 5 }])

    expect(notes[1]).toMatchObject({ measure: 1, position: 1, split: 160 })
  })

  it('特殊色の固定と不正なRGB補間を区別する', () => {
    const { config, previewGeneratedNotes } = setup(96, ['-1', '-1', '-1'])

    expect(previewGeneratedNotes(config).notes[0].option).toEqual(['-1', '-1', '-1'])
    config.targets.green = '255'
    expect(previewGeneratedNotes(config).error).toBeTruthy()
    config.start.option = ['0', '0', '0']
    config.targets.green = '256'
    expect(previewGeneratedNotes(config).error).toBeTruthy()
  })

  it('件数上限の両側と巨大な小節番号を判定する', () => {
    const { config, previewGeneratedNotes } = setup(1)
    config.interval = 1023

    expect(previewGeneratedNotes(config).notes).toHaveLength(1024)

    config.interval = 1024
    expect(previewGeneratedNotes(config).error).toContain('1024')
    config.end.measure = Number.MAX_SAFE_INTEGER
    expect(previewGeneratedNotes(config).error).toContain('512')
  })

  it('不正な位置・間隔・対象と除外後の空集合を拒否する', () => {
    const { config, previewGeneratedNotes } = setup()
    const invalid = [
      { end: config.start },
      { end: { ...config.end, measure: 31 } },
      { end: { ...config.end, split: 0 } },
      { end: { ...config.end, position: 32 } },
      { interval: 0 },
      { interval: 1, excludeHeads: true },
      { targets: { length: '6' } },
      { targets: { offsetNumer: '3' } },
      { start: { ...config.start, type: 2 } },
    ]

    for (const change of invalid) {
      expect(previewGeneratedNotes({ ...config, ...change }).error).toBeTruthy()
    }
  })
})

describe('左右フリックの横位置', () => {
  it.each([3, 4])('type %i の中心と速度に同じEase Inを適用する', type => {
    const { config, data, previewGeneratedNotes, commitGeneratedNotes } = setup(type, ['-1', '1', '3', '1', '-2'])
    config.horizontal = createFlickRange(config.start)
    config.horizontal.end = { lane: 4, numerator: 2, denominator: 3 }
    config.interval = 4
    config.curve = 'easeIn'
    config.targets.speed = '5'

    const preview = previewGeneratedNotes(config)

    // 1 + 1/3 から 4 + 2/3 までの距離の1/16、4/16、9/16の位置を通過する。
    expect(preview.notes.map(n => [n.lane, ...n.option])).toEqual([
      [1, '-1', '1', '3', '1', '-2'],
      [1, '-1', '13', '24', '1.25', '-2'],
      [2, '-1', '1', '6', '2', '-2'],
      [3, '-1', '5', '24', '3.25', '-2'],
      [4, '-1', '2', '3', '5', '-2'],
    ])
    expect(commitGeneratedNotes(config, preview)).toBeNull()
    expect(createChartJson(data.chartObject.value).easy).toEqual(preview.notes)

    data.history.undo()
    expect(data.currentChart.value).toHaveLength(0)
    data.history.redo()
    expect(createChartJson(data.chartObject.value).easy).toEqual(preview.notes)
  })

  it.each([
    ['linear', ['1/4', '1/2', '3/4']],
    ['easeIn', ['1/16', '1/4', '9/16']],
    ['easeOut', ['7/16', '3/4', '15/16']],
    ['ease', ['5/32', '1/2', '27/32']],
  ] as const)('%s で横位置だけを補間しても音符間隔と両端は変わらない', (curve, offsets) => {
    const { config, previewGeneratedNotes } = setup(3, ['-1'])
    config.interval = 4
    config.curve = curve
    config.horizontal = createFlickRange(config.start)
    config.horizontal.end.lane = 2

    const { notes } = previewGeneratedNotes(config)

    expect(notes.map(n => n.measure + n.position / n.split)).toEqual([32, 32.25, 32.5, 32.75, 33])
    expect(notes.map(n => n.lane)).toEqual([1, 1, 1, 1, 2])
    expect(notes.map(n => n.option.slice(1).join('/'))).toEqual(['0/1', ...offsets, '0/1'])
  })

  it('左向きの移動でも最後に置ける位置で終点に達し、負の分母と分子を扱える', () => {
    const { config, previewGeneratedNotes } = setup(4, ['2'])
    config.interval = 8
    config.end = { measure: 32, position: 5, split: 16 }
    config.horizontal = {
      start: { lane: 5, numerator: 1, denominator: -2 },
      end: { lane: 2, numerator: -1, denominator: 3 },
    }

    const { notes } = previewGeneratedNotes(config)

    expect(notes.map(n => [n.lane, ...n.option])).toEqual([
      [4, '2', '1', '2'], [3, '2', '1', '12'], [1, '2', '2', '3'],
    ])
  })

  it('同じレーン内でも分数を等分し、分母のない元ノーツはオフセットなしとして扱う', () => {
    const { config, previewGeneratedNotes } = setup(3, ['2', '5'])
    config.interval = 3
    config.horizontal = createFlickRange(config.start)
    config.horizontal.end = { lane: 1, numerator: 1, denominator: 2 }

    const { notes } = previewGeneratedNotes(config)

    expect(notes.map(n => n.option.slice(1))).toEqual([
      ['0', '1'], ['1', '6'], ['1', '3'], ['1', '2'],
    ])
    expect(config.start.option).toEqual(['2', '5'])
  })

  it('生成後の基準レーンで重複を検出し、途中の1件が競合しても全件を中止する', () => {
    const { config, data, previewGeneratedNotes, commitGeneratedNotes } = setup(3, ['-1'])
    config.interval = 4
    config.horizontal = createFlickRange(config.start)
    config.horizontal.end.lane = 5
    const preview = previewGeneratedNotes(config)
    data.currentChart.value.push({ ...config.start, lane: 3, position: 16 })

    const retry = commitGeneratedNotes(config, preview)

    expect(retry?.conflicts.get(2)).toBe('既存ノーツ')
    expect(data.currentChart.value).toHaveLength(1)
    expect(data.history.entries.value).toHaveLength(0)
  })

  it('対象外の種別・小数レーン・分母0・安全に保存できない分数は拒否する', () => {
    const { config, previewGeneratedNotes } = setup(3)
    config.interval = 2
    config.horizontal = createFlickRange(config.start)
    const end = config.horizontal.end

    end.denominator = 0
    expect(previewGeneratedNotes(config).error).toContain('分母')

    end.numerator = 1
    end.denominator = Number.MAX_SAFE_INTEGER
    expect(previewGeneratedNotes(config).error).toContain('範囲')

    end.denominator = 2
    end.lane = 1.5
    expect(previewGeneratedNotes(config).error).toContain('レーン')

    end.lane = 2
    for (const type of [1, 6, 7, 94, 95, 96]) {
      config.start.type = type
      expect(previewGeneratedNotes(config).error).toContain('左右フリック')
    }
  })
})

describe('生成候補の照合と一括確定', () => {
  it('上限まで生成したLEDが各時刻の再生イベントに反映され、まとめて戻せる', () => {
    const { config, data, previewGeneratedNotes, commitGeneratedNotes } = setup(96, ['255', '0', '0'])
    config.interval = 1023
    config.targets = { green: '255', blue: '255' }

    const preview = previewGeneratedNotes(config)
    expect(commitGeneratedNotes(config, preview)).toBeNull()
    const events = buildPreviewEvents(data.currentChart.value, data.measureData.value, 'default')

    expect(Object.keys(events)).toHaveLength(1024)
    expect(events[data.measureData.value[32].measureReachTime].color).toMatch(/255,\s*0,\s*0/)
    expect(events[data.measureData.value[33].measureReachTime].color).toMatch(/255,\s*255,\s*255/)

    data.history.undo()
    expect(data.currentChart.value).toHaveLength(0)
  })

  it('既存・仮配置の許容ルールを保ち、ロングの分岐と候補同士も照合する', () => {
    const { config } = setup(1)
    const note = config.start
    const texture = { ...note, type: 94 }
    const long: NoteData = {
      ...note, type: 2, measure: 30,
      end: [{ ...note, measure: 31, end: [{ ...note, lane: 2 }, note] }],
    }

    expect(validateGeneratedNotes([note], [texture], []).size).toBe(0)
    expect(validateGeneratedNotes([note], [], [texture]).get(0)).toBe('仮配置')
    expect(validateGeneratedNotes([note], [long], []).get(0)).toBe('既存ノーツ')
    expect(validateGeneratedNotes([note, note], [], []).size).toBe(2)
  })

  it('確認後に配置先が埋まったら、生成分は0件で既存の仮配置も維持する', () => {
    const { config, data, editor, previewGeneratedNotes, commitGeneratedNotes } = setup(1)
    editor.placeNotes({ ...config.start, measure: 1 })
    const preview = previewGeneratedNotes(config)
    const obstacle = { ...preview.notes[8], position: 2, split: 8, index: 7 }
    data.currentChart.value.push(obstacle)

    const retry = commitGeneratedNotes(config, preview)

    expect(retry?.conflicts.get(8)).toBe('既存ノーツ')
    expect(data.currentChart.value).toEqual([obstacle])
    expect(editor.preAppendNotes.value).toHaveLength(1)
    expect(data.history.entries.value).toHaveLength(0)
  })

  it('保留中の位置編集がrunで反映された後に検査し、編集分だけを履歴に残す', () => {
    const { config, data, previewGeneratedNotes, commitGeneratedNotes } = setup(1)
    data.currentChart.value.push({ ...config.start, measure: 30, index: 1 })
    data.history.beginEdit({ label: '小節を変更' }, {
      finish() {
        data.currentChart.value[0].measure = 32
      },
    })
    const preview = previewGeneratedNotes(config)

    const retry = commitGeneratedNotes(config, preview)

    expect(retry?.conflicts.get(0)).toBe('既存ノーツ')
    expect(data.currentChart.value).toHaveLength(1)
    expect(data.history.entries.value.map(entry => entry.label)).toEqual(['小節を変更'])
    data.history.undo()
    expect(data.currentChart.value[0].measure).toBe(30)
  })

  it('確認後の拍子変更は競合がなくても再確認を要求し、再確定で最新結果だけを挿入する', () => {
    const { config, data, previewGeneratedNotes, commitGeneratedNotes } = setup()
    const preview = previewGeneratedNotes(config)
    data.chartObject.value.info.beat = 3

    const retry = commitGeneratedNotes(config, preview)

    expect(data.currentChart.value).toHaveLength(0)
    expect(retry?.notes).toHaveLength(25)
    expect(commitGeneratedNotes(config, retry!)).toBeNull()
    expect(data.currentChart.value).toHaveLength(25)
  })

  it('候補数が変わらない設定変更・難易度変更・読み込み・履歴復元でも古い確認を使えない', () => {
    const { config, data, previewGeneratedNotes, commitGeneratedNotes } = setup(1, ['1'])
    const preview = previewGeneratedNotes(config)

    config.targets.speed = '2'
    expect(commitGeneratedNotes(config, preview)).not.toBeNull()
    config.targets = {}
    data.currentDifficulty.value = 'hard'
    expect(commitGeneratedNotes(config, preview)).toBeUndefined()
    data.currentDifficulty.value = 'easy'
    data.history.reset()
    expect(commitGeneratedNotes(config, preview)).toBeUndefined()

    const beforeRestore = previewGeneratedNotes(config)
    data.history.run({ label: 'BPM変更' }, () => {
      data.chartObject.value.info.bpm = 140
    })
    data.history.undo()
    data.history.redo()

    expect(commitGeneratedNotes(config, beforeRestore)).toBeUndefined()
    expect(data.currentChart.value).toHaveLength(0)
  })

  it('1回で生成・Undo・Redoでき、プレビューとJSONの再読み込み結果が一致する', () => {
    const { config, data, editor, previewGeneratedNotes, commitGeneratedNotes } = setup(95, ['-1', '1'])
    config.targets = { length: '2', speed: '4.2' }
    data.currentChart.value.push({ ...config.start, index: 12, measure: 3, isSelected: true })
    editor.placeNotes({ ...config.start, measure: 5 })
    const preview = previewGeneratedNotes(config)

    expect(commitGeneratedNotes(config, preview)).toBeNull()

    expect(data.history.entries.value).toHaveLength(1)
    expect(data.currentChart.value[1].index).toBe(13)
    expect(data.chartObject.value.hard).toHaveLength(0)
    expect(data.hasUnsavedChanges.value).toBe(true)

    data.history.undo()
    expect(data.currentChart.value).toHaveLength(1)
    expect(data.currentChart.value[0].isSelected).toBe(true)
    data.history.redo()
    expect(editor.preAppendNotes.value).toHaveLength(1)

    const saved = JSON.stringify(createChartJson(data.chartObject.value))
    const restored = readChartJson(saved, data.difficulties)

    expect(restored.easy?.slice(1)).toEqual(preview.notes)
    expect(saved).not.toMatch(/isSelected|index|targets|excludeHeads/)
  })
})
