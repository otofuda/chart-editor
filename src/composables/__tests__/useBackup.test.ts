import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'
import type { ExtendedNoteData } from '../../types'
import { useChartData } from '../useChartData'
import { useFileIO } from '../useFileIO'
import { useBackup } from '../useBackup'
import {
  BACKUP_DIRECTORY_NAME,
  BACKUP_FORMAT_VERSION,
  LEGACY_BACKUP_STORAGE_KEY,
} from '../backupStorage'
import { ControlledFileReader } from './controlledFileReader'
import { createDeferred, createFakeLocks, FakeDirectoryHandle } from './fakeOpfs'

/** ダウンロード用に生成されたBlobからJSON文字列を取り出す。 */
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

/** テスト用の譜面・ファイルIO・バックアップを共通OPFSルートへ接続する。 */
function createEditorSession(options: {
  root: FakeDirectoryHandle | null
  locks?: Pick<LockManager, 'request'> | null
  maxGenerations?: number
  preAppendNotes?: ReturnType<typeof ref<ExtendedNoteData[]>>
  createUniqueToken?: () => string
}) {
  const chartData = useChartData()
  const preAppendNotes = options.preAppendNotes ?? ref<ExtendedNoteData[]>([])
  const beforeFileChange = vi.fn()
  const backup = useBackup(chartData, {
    storageOptions: {
      maxGenerations: options.maxGenerations,
      getRootDirectory: options.root
        ? async () => options.root as unknown as FileSystemDirectoryHandle
        : async () => {
            throw new DOMException('OPFS unavailable', 'NotSupportedError')
          },
      locks: options.locks === undefined ? createFakeLocks().locks : options.locks,
      createUniqueToken: options.createUniqueToken,
    },
  })
  const fileIO = useFileIO(chartData, backup.showSnackbar, beforeFileChange, preAppendNotes)

  backup.configureIntegration({
    getFileName: () => fileIO.fileName.value,
    applyFileName: fileIO.applyRestoredFileName,
    beforeApplyRestore: () => {
      fileIO.cancelRead()
      beforeFileChange()
    },
    preAppendNotes,
    getFileReadSequence: () => fileIO.readSequence.value,
  })

  return { chartData, fileIO, backup, preAppendNotes, beforeFileChange }
}

describe('useBackup (OPFS世代別バックアップ)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('保留中の編集を同期確定してスナップショットを保存し、書き込み待ち中の編集を混ぜない', async () => {
    const writeGate = createDeferred()
    const writeStarted = createDeferred()
    const root = new FakeDirectoryHandle('root', {
      onBeforeWrite: async () => {
        writeStarted.resolve()
        await writeGate.promise
      },
    })
    const { chartData, backup, preAppendNotes } = createEditorSession({ root })

    // 保留中の入力編集と、保存対象外の仮配置・選択状態を用意する。
    const pendingBpm = ref(120)
    chartData.history.beginEdit({ label: 'BPM変更' }, {
      isDirty: () => pendingBpm.value !== chartData.chartObject.value.info.bpm,
      finish: () => {
        chartData.chartObject.value.info.bpm = pendingBpm.value
      },
    })
    pendingBpm.value = 175
    chartData.chartObject.value.extra = [
      {
        index: 42,
        isSelected: true,
        type: 2,
        lane: 1,
        measure: 1,
        position: 0,
        split: 4,
        option: ['1', '0.5'],
        end: [
          {
            type: 1,
            lane: 2,
            measure: 2,
            position: 0,
            split: 4,
            option: ['1', '0', 'ease', '2'],
            end: [
              { type: 89, lane: 3, measure: 3, position: 0, split: 4, option: ['1', '0', 'linear', '1.5'], end: [] },
            ],
          },
        ],
      },
    ]
    preAppendNotes.value = [
      { type: 1, lane: 3, measure: 5, position: 0, split: 4, option: [], end: [] },
    ]

    const saving = backup.saveBackup()
    await writeStarted.promise

    // 書き込み完了前に譜面を別内容へ変更しても、取得済みスナップショットへは混入しない。
    chartData.chartObject.value.info.bpm = 240
    chartData.chartObject.value.extra = []

    writeGate.resolve()
    const result = await saving

    expect(result.status).toBe('saved')
    expect(backup.snackbarText.value).toBe('譜面バックアップを保存しました')

    const dir = root.directories.get(BACKUP_DIRECTORY_NAME)!
    expect(dir.files.size).toBe(1)

    const storedEnvelope = JSON.parse([...dir.files.values()][0])
    expect(storedEnvelope.formatVersion).toBe(BACKUP_FORMAT_VERSION)
    expect(storedEnvelope.chart.info.bpm).toBe(175)
    expect(storedEnvelope.chart.extra).toHaveLength(1)
    expect(storedEnvelope.chart.extra[0]).not.toHaveProperty('index')
    expect(storedEnvelope.chart.extra[0]).not.toHaveProperty('isSelected')
    expect(storedEnvelope.chart.extra[0].end[0].end[0].option).toEqual(['1', '0', 'linear', '1.5'])
    expect(storedEnvelope).not.toHaveProperty('preAppendNotes')
  })

  it('再読み込み後も複数世代を新しい順で識別・選択し、任意の世代を復元できる', async () => {
    vi.useFakeTimers()
    const root = new FakeDirectoryHandle('root')
    const sharedLocks = createFakeLocks().locks

    // 1回目のセッションで同名ファイルを含む複数世代を保存する。
    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'))
    const first = createEditorSession({ root, locks: sharedLocks })
    first.chartData.chartObject.value.info.bpm = 140
    first.chartData.chartObject.value.easy = [
      { index: 0, type: 1, lane: 1, measure: 0, position: 0, split: 4, option: [], end: [] },
      { index: 1, type: 94, lane: 1, measure: 0, position: 1, split: 4, option: ['texture/a.png', '1', '0.25'], end: [] },
    ]
    await first.backup.saveBackup()

    vi.setSystemTime(new Date('2026-12-22T10:05:00.000Z'))
    first.chartData.chartObject.value.info.bpm = 180
    first.chartData.chartObject.value.hard = [
      { index: 0, type: 2, lane: 2, measure: 1, position: 0, split: 4, option: [], end: [] },
      { index: 1, type: 5, lane: 3, measure: 2, position: 0, split: 4, option: [], end: [] },
    ]
    await first.backup.saveBackup()

    // 再読み込みを想定し、同じOPFSルートで新しいセッションを作成する。
    const reloaded = createEditorSession({ root, locks: sharedLocks })
    const list = await reloaded.backup.refreshBackupHistory()

    expect(list.opfsAvailable).toBe(true)
    expect(list.entries).toHaveLength(2)
    expect(list.entries[0].savedAt).toBe('2026-12-22T10:05:00.000Z')
    expect(list.entries[1].savedAt).toBe('2026-12-22T10:00:00.000Z')

    // 難易度別ノーツ数は判定ノーツ（type 1〜7）のみを集計する。
    if (list.entries[0].status !== 'valid' || list.entries[1].status !== 'valid') {
      throw new Error('有効な世代が取得できませんでした')
    }
    expect(list.entries[0].noteCounts).toEqual({ raku: 0, easy: 1, normal: 0, hard: 2, extra: 0 })
    expect(list.entries[1].noteCounts).toEqual({ raku: 0, easy: 1, normal: 0, hard: 0, extra: 0 })

    // 古い方の世代を選んで復元する。
    const prepared = await reloaded.backup.prepareRestoreBackup(list.entries[1])
    expect(prepared.status).toBe('ready')
    if (prepared.status !== 'ready') {
      return
    }

    const restored = await reloaded.backup.confirmRestoreBackup(prepared.prepared, { backupCurrent: false })
    expect(restored.status).toBe('restored')
    expect(reloaded.chartData.chartObject.value.info.bpm).toBe(140)
    expect(reloaded.chartData.chartObject.value.hard).toHaveLength(0)
    expect(reloaded.chartData.chartObject.value.easy).toHaveLength(2)
  })

  it('直前と同一のファイル名・譜面内容なら世代を増やさず、日時も更新しない', async () => {
    vi.useFakeTimers()
    const root = new FakeDirectoryHandle('root')
    const { chartData, backup } = createEditorSession({ root })

    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'))
    chartData.chartObject.value.info.bpm = 155
    const first = await backup.saveBackup()
    expect(first.status).toBe('saved')

    vi.setSystemTime(new Date('2026-12-22T10:10:00.000Z'))
    const second = await backup.saveBackup()
    expect(second.status).toBe('skipped')
    expect(backup.snackbarText.value).toContain('スキップしました')

    const list = await backup.refreshBackupHistory()
    expect(list.entries).toHaveLength(1)
    expect(list.entries[0].savedAt).toBe('2026-12-22T10:00:00.000Z')
  })

  it('Web Locks対応環境では上限50件へ整理し、複数タブ同時保存でも上書きしない', async () => {
    vi.useFakeTimers()
    const root = new FakeDirectoryHandle('root')
    const fakeLocks = createFakeLocks()
    const tabA = createEditorSession({ root, locks: fakeLocks.locks, maxGenerations: 3 })
    const tabB = createEditorSession({ root, locks: fakeLocks.locks, maxGenerations: 3 })

    // 2タブから同じファイル名・同時刻で異なる内容を同時保存しても上書きしない。
    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'))
    tabA.chartData.chartObject.value.info.bpm = 130
    tabB.chartData.chartObject.value.info.bpm = 140

    const [resA, resB] = await Promise.all([tabA.backup.saveBackup(), tabB.backup.saveBackup()])
    expect(resA.status).toBe('saved')
    expect(resB.status).toBe('saved')
    expect(fakeLocks.history.filter(event => event.startsWith('enter:'))).toHaveLength(2)

    vi.setSystemTime(new Date('2026-12-22T10:01:00.000Z'))
    tabA.chartData.chartObject.value.info.bpm = 150
    await tabA.backup.saveBackup()

    vi.setSystemTime(new Date('2026-12-22T10:02:00.000Z'))
    tabA.chartData.chartObject.value.info.bpm = 160
    const fourth = await tabA.backup.saveBackup()

    expect(fourth.status).toBe('saved')
    if (fourth.status === 'saved') {
      expect(fourth.prunedCount).toBe(1)
    }

    const list = await tabA.backup.refreshBackupHistory()
    expect(list.entries).toHaveLength(3)
  })

  it('Web Locks非対応環境では一意IDで保存し、自動削除を行わず手動削除だけ許可する', async () => {
    vi.useFakeTimers()
    const root = new FakeDirectoryHandle('root')
    const { chartData, backup } = createEditorSession({ root, locks: null, maxGenerations: 2 })

    for (let index = 0; index < 4; index++) {
      vi.setSystemTime(new Date(Date.parse('2026-12-22T10:00:00.000Z') + index * 1000))
      chartData.chartObject.value.info.bpm = 120 + index * 10
      const saved = await backup.saveBackup()
      expect(saved.status).toBe('saved')
      if (saved.status === 'saved') {
        expect(saved.lockUsed).toBe(false)
        expect(saved.prunedCount).toBe(0)
      }
    }

    const list = await backup.refreshBackupHistory()
    expect(list.entries).toHaveLength(4)

    // 手動削除はWeb Locks非対応環境でも実行できる。
    const deleted = await backup.deleteBackupGeneration(list.entries[3])
    expect(deleted.status).toBe('deleted')
    expect(backup.historyEntries.value).toHaveLength(3)
  })

  it('保存失敗（OPFS利用不可・容量不足）時は成功通知を出さず既存世代を保持する', async () => {
    // 1. OPFS利用不可時
    const unavailableSession = createEditorSession({ root: null })
    const unavailableResult = await unavailableSession.backup.saveBackup()

    expect(unavailableResult.status).toBe('error')
    expect(unavailableSession.backup.opfsAvailable.value).toBe(false)
    expect(unavailableSession.backup.snackbarText.value).toContain('名前をつけて保存')
    expect(unavailableSession.backup.snackbarText.value).not.toContain('保存しました')

    // 2. 既存世代がある状態で2件目が容量不足で失敗しても既存世代が残り、自動削除されない。
    let shouldFailQuota = false
    const root = new FakeDirectoryHandle('root', {
      onBeforeWrite: () => {
        if (shouldFailQuota) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        }
      },
    })
    const { chartData, backup } = createEditorSession({ root, maxGenerations: 1 })

    chartData.chartObject.value.info.bpm = 150
    expect((await backup.saveBackup()).status).toBe('saved')

    shouldFailQuota = true
    chartData.chartObject.value.info.bpm = 200
    const failed = await backup.saveBackup()

    expect(failed.status).toBe('error')
    if (failed.status === 'error') {
      expect(failed.code).toBe('quota')
    }
    expect(backup.snackbarText.value).toContain('保存容量が不足')
    expect(backup.snackbarText.value).toContain('名前をつけて保存')

    const dir = root.directories.get(BACKUP_DIRECTORY_NAME)!
    expect(dir.files.size).toBe(1)

    const list = await backup.refreshBackupHistory()
    expect(list.entries).toHaveLength(1)
    expect(list.entries[0].status).toBe('valid')
  })

  it('別ファイルのバックアップ復元で架空Fileを作らず書き出し名を切り替え、Undo/Redoで両方戻す', async () => {
    vi.stubGlobal('FileReader', ControlledFileReader)
    ControlledFileReader.instances = []

    const root = new FakeDirectoryHandle('root')
    const { chartData, fileIO, backup } = createEditorSession({ root })

    // まず song-b.json を開いてバックアップを保存する。
    const fileB = new File([''], 'song-b.json', { type: 'application/json' })
    fileIO.readFile(fileB)
    ControlledFileReader.instances[0].complete(JSON.stringify({ info: { bpm: 185 } }))
    expect(fileIO.fileName.value).toBe('song-b.json')
    expect(fileIO.loadedFile.value).toBe(fileB)
    await backup.saveBackup()

    // 続いて song-a.json を開いて編集する。
    const fileA = new File([''], 'song-a.json', { type: 'application/json' })
    fileIO.readFile(fileA)
    ControlledFileReader.instances[1].complete(JSON.stringify({ info: { bpm: 140 } }))
    chartData.history.run({ label: 'BPM変更' }, () => {
      chartData.chartObject.value.info.bpm = 145
    })
    expect(fileIO.fileName.value).toBe('song-a.json')
    expect(fileIO.loadedFile.value).toBe(fileA)

    // 履歴から song-b.json のバックアップを復元する。
    const list = await backup.refreshBackupHistory()
    const prepared = await backup.prepareRestoreBackup(list.entries[0])
    expect(prepared.status).toBe('ready')
    if (prepared.status !== 'ready') {
      return
    }

    const restored = await backup.confirmRestoreBackup(prepared.prepared, { backupCurrent: false })
    expect(restored.status).toBe('restored')
    expect(chartData.chartObject.value.info.bpm).toBe(185)
    expect(fileIO.fileName.value).toBe('song-b.json')
    expect(fileIO.loadedFile.value).toBeNull()
    expect(fileIO.hasCustomFileName.value).toBe(true)
    expect(chartData.history.entries.value).toHaveLength(2)

    // #68: 復元自体はJSON基準（song-a.json の BPM=140）を更新しない。
    expect(chartData.hasUnsavedChanges.value).toBe(true)

    // Undo で譜面・書き出し名・実File参照がすべて song-a.json へ戻る。
    chartData.history.undo()
    expect(chartData.chartObject.value.info.bpm).toBe(145)
    expect(fileIO.fileName.value).toBe('song-a.json')
    expect(fileIO.loadedFile.value).toBe(fileA)
    expect(fileIO.hasCustomFileName.value).toBe(false)

    // Redo で再び song-b.json へ戻る。
    chartData.history.redo()
    expect(chartData.chartObject.value.info.bpm).toBe(185)
    expect(fileIO.fileName.value).toBe('song-b.json')
    expect(fileIO.loadedFile.value).toBeNull()
    expect(fileIO.hasCustomFileName.value).toBe(true)
  })

  it('譜面内容が同一で書き出し名だけが異なるバックアップ復元も1件の履歴としてUndo/Redoできる', async () => {
    vi.stubGlobal('FileReader', ControlledFileReader)
    ControlledFileReader.instances = []

    const root = new FakeDirectoryHandle('root')
    const { chartData, fileIO, backup } = createEditorSession({ root })

    const fileB = new File([''], 'same-chart-b.json', { type: 'application/json' })
    fileIO.readFile(fileB)
    ControlledFileReader.instances[0].complete(JSON.stringify({ info: { bpm: 160 } }))
    await backup.saveBackup()

    const fileA = new File([''], 'same-chart-a.json', { type: 'application/json' })
    fileIO.readFile(fileA)
    ControlledFileReader.instances[1].complete(JSON.stringify({ info: { bpm: 160 } }))

    const list = await backup.refreshBackupHistory()
    const prepared = await backup.prepareRestoreBackup(list.entries[0])
    expect(prepared.status).toBe('ready')
    if (prepared.status !== 'ready') {
      return
    }

    await backup.confirmRestoreBackup(prepared.prepared, { backupCurrent: false })

    expect(fileIO.fileName.value).toBe('same-chart-b.json')
    expect(fileIO.loadedFile.value).toBeNull()
    expect(chartData.history.canUndo.value).toBe(true)

    chartData.history.undo()
    expect(fileIO.fileName.value).toBe('same-chart-a.json')
    expect(fileIO.loadedFile.value).toBe(fileA)
  })

  it('履歴からの直接JSON書き出しはメタデータを含めず、編集画面と#68未保存判定を変更しない', async () => {
    const root = new FakeDirectoryHandle('root')
    const { chartData, fileIO, backup } = createEditorSession({ root })

    chartData.chartObject.value.info.bpm = 150
    await backup.saveBackup()

    // 現在の編集画面を別BPMへ変更する（未保存状態）。
    chartData.chartObject.value.info.bpm = 210
    expect(chartData.hasUnsavedChanges.value).toBe(true)

    const createObjectURL = vi.fn((_blob: Blob) => 'blob:direct-export')
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL
    })
    const downloads: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })

    const list = await backup.refreshBackupHistory()
    const exported = await backup.exportBackupAsJson(list.entries[0])

    expect(exported).toBe(true)
    expect(downloads).toEqual(['default-song.json'])

    const downloadedJson = JSON.parse(await readBlobText(createObjectURL.mock.calls[0][0]))
    expect(downloadedJson.info.bpm).toBe(150)
    expect(downloadedJson).not.toHaveProperty('formatVersion')
    expect(downloadedJson).not.toHaveProperty('savedAt')
    expect(downloadedJson).not.toHaveProperty('id')
    expect(downloadedJson).not.toHaveProperty('source')

    // 編集中の譜面・書き出し名・#68未保存判定は変わらない。
    expect(chartData.chartObject.value.info.bpm).toBe(210)
    expect(fileIO.fileName.value).toBe('default-song.json')
    expect(chartData.hasUnsavedChanges.value).toBe(true)
  })

  it('壊れた1件があっても他世代の一覧・復元・書き出しを妨げず、破損世代を削除できる', async () => {
    const root = new FakeDirectoryHandle('root')
    const { chartData, backup } = createEditorSession({ root })

    chartData.chartObject.value.info.bpm = 170
    await backup.saveBackup()

    // 破損したファイルをOPFSディレクトリへ直接混入させる。
    const dir = root.directories.get(BACKUP_DIRECTORY_NAME)!
    dir.files.set('backup-corrupted-entry.json', '{ broken json')

    const list = await backup.refreshBackupHistory()
    expect(list.entries).toHaveLength(2)

    const validEntry = list.entries.find(entry => entry.status === 'valid')!
    const corruptedEntry = list.entries.find(entry => entry.status === 'corrupted')!

    expect(validEntry).toBeDefined()
    expect(corruptedEntry).toBeDefined()

    // 破損世代の復元試行は失敗し、編集中の譜面と履歴を維持する。
    chartData.chartObject.value.info.bpm = 125
    const failedPrepare = await backup.prepareRestoreBackup(corruptedEntry)
    expect(failedPrepare.status).toBe('error')
    expect(chartData.chartObject.value.info.bpm).toBe(125)

    // 有効な世代はそのまま復元できる。
    const validPrepare = await backup.prepareRestoreBackup(validEntry)
    expect(validPrepare.status).toBe('ready')
    if (validPrepare.status === 'ready') {
      const restored = await backup.confirmRestoreBackup(validPrepare.prepared, { backupCurrent: false })
      expect(restored.status).toBe('restored')
      expect(chartData.chartObject.value.info.bpm).toBe(170)
    }

    // 破損世代を個別削除できる。
    const deleted = await backup.deleteBackupGeneration(corruptedEntry)
    expect(deleted.status).toBe('deleted')
    expect(backup.historyEntries.value).toHaveLength(1)
    expect(backup.historyEntries.value[0].status).toBe('valid')
  })

  it('非同期復元中の状態変化・バックアップ失敗・仮配置・競合JSON読み込みを安全に制御する', async () => {
    vi.stubGlobal('FileReader', ControlledFileReader)
    ControlledFileReader.instances = []

    let blockWrite: ReturnType<typeof createDeferred<void>> | null = null
    let writeEntered: ReturnType<typeof createDeferred<void>> | null = null
    let failWrite = false

    const root = new FakeDirectoryHandle('root', {
      onBeforeWrite: async () => {
        if (failWrite) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        }

        if (blockWrite) {
          writeEntered?.resolve()
          await blockWrite.promise
        }
      },
    })

    const { chartData, fileIO, backup, preAppendNotes } = createEditorSession({ root })

    // 復元候補を1世代保存しておく。
    chartData.chartObject.value.info.bpm = 150
    await backup.saveBackup()
    const [targetEntry] = (await backup.refreshBackupHistory()).entries

    // 現在の譜面を未保存変更＋仮配置ありの状態にする。
    chartData.chartObject.value.info.bpm = 190
    preAppendNotes.value = [{ type: 1, lane: 1, measure: 0, position: 0, split: 4, option: [], end: [] }]

    // 1. 「現在の譜面をバックアップして復元」で保存失敗時は置換せず、仮配置も残す。
    const prep1 = await backup.prepareRestoreBackup(targetEntry)
    expect(prep1.status).toBe('ready')
    if (prep1.status !== 'ready') {
      return
    }

    failWrite = true
    const failRes = await backup.confirmRestoreBackup(prep1.prepared, { backupCurrent: true })
    expect(failRes.status).toBe('aborted-backup-failed')
    expect(chartData.chartObject.value.info.bpm).toBe(190)
    expect(preAppendNotes.value).toHaveLength(1)
    failWrite = false

    // 2. バックアップ書き込み待機中に仮配置が変化した場合、古い確認のまま置換しない。
    const prep2 = await backup.prepareRestoreBackup(targetEntry)
    expect(prep2.status).toBe('ready')
    if (prep2.status !== 'ready') {
      return
    }

    blockWrite = createDeferred()
    writeEntered = createDeferred()
    const restorePromise = backup.confirmRestoreBackup(prep2.prepared, { backupCurrent: true })
    await writeEntered.promise

    preAppendNotes.value.push({ type: 1, lane: 2, measure: 1, position: 0, split: 4, option: [], end: [] })
    blockWrite.resolve()
    blockWrite = null

    const abortDraftRes = await restorePromise
    expect(abortDraftRes.status).toBe('aborted-state-changed')
    expect(chartData.chartObject.value.info.bpm).toBe(190)
    expect(preAppendNotes.value).toHaveLength(2)

    // 3. 確認後に競合するJSON読み込みが開始された場合も、古い確認のまま置換しない。
    const prep3 = await backup.prepareRestoreBackup(targetEntry)
    expect(prep3.status).toBe('ready')
    if (prep3.status !== 'ready') {
      return
    }

    fileIO.readFile(new File([''], 'competing.json'))
    const abortReadRes = await backup.confirmRestoreBackup(prep3.prepared, { backupCurrent: false })
    expect(abortReadRes.status).toBe('aborted-state-changed')
    expect(chartData.chartObject.value.info.bpm).toBe(190)

    // 4. 直前にバックアップ済み（重複スキップ）かつ状態変化なしなら復元を続行し、確認済み仮配置を破棄する。
    fileIO.cancelRead()
    const prep4 = await backup.prepareRestoreBackup(targetEntry)
    expect(prep4.status).toBe('ready')
    if (prep4.status !== 'ready') {
      return
    }

    const okRes = await backup.confirmRestoreBackup(prep4.prepared, { backupCurrent: true })
    expect(okRes.status).toBe('restored')
    expect(chartData.chartObject.value.info.bpm).toBe(150)
    expect(preAppendNotes.value).toHaveLength(0)
  })

  it('旧localStorageバックアップを1世代だけ移行し、再試行重複・読み戻し失敗・移行中更新を守る', async () => {
    const legacyPayload = JSON.stringify({
      info: { bpm: 165 },
      easy: [{ type: 1, lane: 2, measure: 1, position: 0, split: 8, option: [], end: [] }],
    })

    // 1. 読み戻し検証に失敗した場合は localStorage を削除しない。
    localStorage.setItem(LEGACY_BACKUP_STORAGE_KEY, legacyPayload)
    let corruptReadBack = true
    const root1 = new FakeDirectoryHandle('root', {
      onReadFile: (_name, raw) => (corruptReadBack ? '{ corrupted' : raw),
    })
    const session1 = createEditorSession({ root: root1 })

    const failedMigration = await session1.backup.migrateLegacyOnStartup()
    expect(failedMigration.status).toBe('error')
    expect(failedMigration.legacyRemoved).toBe(false)
    expect(localStorage.getItem(LEGACY_BACKUP_STORAGE_KEY)).toBe(legacyPayload)

    // 2. 再試行で成功すると1世代だけ移行され、再実行しても重複しない。
    corruptReadBack = false
    const okMigration = await session1.backup.migrateLegacyOnStartup()
    expect(okMigration.status).toBe('migrated')
    expect(okMigration.legacyRemoved).toBe(true)
    expect(localStorage.getItem(LEGACY_BACKUP_STORAGE_KEY)).toBeNull()

    // 万一 localStorage に同じ値が残って再試行しても世代は増えない。
    localStorage.setItem(LEGACY_BACKUP_STORAGE_KEY, legacyPayload)
    const retryMigration = await session1.backup.migrateLegacyOnStartup()
    expect(retryMigration.status).toBe('already-migrated')
    expect(localStorage.getItem(LEGACY_BACKUP_STORAGE_KEY)).toBeNull()

    const list1 = await session1.backup.refreshBackupHistory()
    expect(list1.entries).toHaveLength(1)
    expect(list1.entries[0].source).toBe('legacy')
    expect(list1.entries[0].fileName).toBeNull()
    expect(list1.entries[0].savedAt).toBeNull()

    // 3. 移行書き込み中に localStorage が新しい値へ更新された場合、その新しい値を削除しない。
    const olderLegacy = JSON.stringify({ info: { bpm: 133 } })
    const newerLegacy = JSON.stringify({ info: { bpm: 199 } })
    localStorage.setItem(LEGACY_BACKUP_STORAGE_KEY, olderLegacy)

    const root2 = new FakeDirectoryHandle('root', {
      onBeforeWrite: () => {
        localStorage.setItem(LEGACY_BACKUP_STORAGE_KEY, newerLegacy)
      },
    })
    const session2 = createEditorSession({ root: root2 })
    const racingMigration = await session2.backup.migrateLegacyOnStartup()

    expect(racingMigration.legacyChangedDuringMigration).toBe(true)
    expect(racingMigration.legacyRemoved).toBe(false)
    expect(localStorage.getItem(LEGACY_BACKUP_STORAGE_KEY)).toBe(newerLegacy)

    // 4. 破損した旧データはOPFSへ移行せず、自動削除もしない。
    localStorage.setItem(LEGACY_BACKUP_STORAGE_KEY, '{ broken legacy')
    const root3 = new FakeDirectoryHandle('root')
    const session3 = createEditorSession({ root: root3 })
    const corruptedRes = await session3.backup.migrateLegacyOnStartup()

    expect(corruptedRes.status).toBe('corrupted')
    expect(session3.backup.legacyCorrupted.value).toBe(true)
    expect(localStorage.getItem(LEGACY_BACKUP_STORAGE_KEY)).toBe('{ broken legacy')

    // 5. OPFS利用不可でも有効な旧 localStorage バックアップは読み取り専用で復元できる。
    localStorage.setItem(LEGACY_BACKUP_STORAGE_KEY, legacyPayload)
    const unavailableSession = createEditorSession({ root: null })
    const fallbackList = await unavailableSession.backup.refreshBackupHistory()

    expect(fallbackList.opfsAvailable).toBe(false)
    expect(fallbackList.entries).toHaveLength(1)
    expect(fallbackList.entries[0].readOnlyLegacy).toBe(true)

    const fallbackPrep = await unavailableSession.backup.prepareRestoreBackup(fallbackList.entries[0])
    expect(fallbackPrep.status).toBe('ready')
    if (fallbackPrep.status === 'ready') {
      const restored = await unavailableSession.backup.confirmRestoreBackup(fallbackPrep.prepared, { backupCurrent: false })
      expect(restored.status).toBe('restored')
      expect(unavailableSession.chartData.chartObject.value.info.bpm).toBe(165)
      // 旧バックアップ復元時は現在の書き出し名を維持する。
      expect(unavailableSession.fileIO.fileName.value).toBe('default-song.json')
    }
  })

  it('OPFSの容量不足で旧バックアップの移行に失敗しても、未移行の旧データを読み取り専用で復元・書き出しできる', async () => {
    let failQuota = false
    const root = new FakeDirectoryHandle('root', {
      onBeforeWrite: () => {
        if (failQuota) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError')
        }
      },
    })
    const { chartData, backup } = createEditorSession({ root })

    // 先にOPFSへ既存世代を1件保存しておく。
    chartData.chartObject.value.info.bpm = 140
    expect((await backup.saveBackup()).status).toBe('saved')

    // 容量不足状態で localStorage に旧バックアップが残っている状況を再現する。
    const legacyPayload = JSON.stringify({
      info: { bpm: 172 },
      easy: [{ type: 1, lane: 1, measure: 0, position: 0, split: 4, option: [], end: [] }],
    })
    localStorage.setItem(LEGACY_BACKUP_STORAGE_KEY, legacyPayload)
    failQuota = true

    const list = await backup.refreshBackupHistory()

    expect(list.opfsAvailable).toBe(true)
    expect(list.legacyMigrationError).toContain('容量が不足')
    expect(localStorage.getItem(LEGACY_BACKUP_STORAGE_KEY)).toBe(legacyPayload)

    // 既存OPFS世代に加えて、未移行の旧バックアップが読み取り専用エントリとして一覧に出る。
    expect(list.entries).toHaveLength(2)
    const legacyEntry = list.entries.find(entry => entry.source === 'legacy')!
    expect(legacyEntry).toBeDefined()
    expect(legacyEntry.status).toBe('valid')
    expect(legacyEntry.readOnlyLegacy).toBe(true)

    // 読み取り専用の旧バックアップから直接JSON書き出しできる。
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:legacy-export')
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL
    })
    const downloads: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })

    const exported = await backup.exportBackupAsJson(legacyEntry)
    expect(exported).toBe(true)
    expect(downloads).toEqual(['backup.json'])
    const exportedJson = JSON.parse(await readBlobText(createObjectURL.mock.calls[0][0]))
    expect(exportedJson.info.bpm).toBe(172)

    // 読み取り専用の旧バックアップから譜面へ復元できる。
    const prepared = await backup.prepareRestoreBackup(legacyEntry)
    expect(prepared.status).toBe('ready')
    if (prepared.status === 'ready') {
      const restored = await backup.confirmRestoreBackup(prepared.prepared, { backupCurrent: false })
      expect(restored.status).toBe('restored')
      expect(chartData.chartObject.value.info.bpm).toBe(172)
    }
  })

  it('analyze でノーツ数・小節ごとの密度・音札数・種別数が正しく計算される', () => {
    const chartData = useChartData()
    const backup = useBackup(chartData)

    chartData.chartObject.value.easy = [
      { index: 1, type: 1, lane: 1, measure: 0, position: 0, split: 8, option: [], end: [] },
      { index: 2, type: 5, lane: 2, measure: 0, position: 2, split: 8, option: [], end: [] },
      { index: 3, type: 2, lane: 3, measure: 1, position: 0, split: 8, option: [], end: [] },
      { index: 4, type: 94, lane: -1, measure: 1, position: 0, split: 8, option: ['url', '1'], end: [] },
    ]

    backup.analyze()

    expect(backup.analysisData.value.notesCount).toBe(3)
    expect(backup.analysisData.value.trendValues[0]).toBe(2)
    expect(backup.analysisData.value.trendValues[1]).toBe(1)
    expect(backup.analysisData.value.otofudaNotes[0]).toBe(1)
    expect(backup.analysisData.value.otofudaNotes[1]).toBe(0)
    expect(backup.analysisData.value.typeCount[1]).toBe(1)
    expect(backup.analysisData.value.typeCount[5]).toBe(1)
    expect(backup.analysisData.value.typeCount[2]).toBe(1)
    expect(backup.analysisData.value.typeCount[94]).toBe(1)
  })
})

it('FXの有効な遷移と未対応の指定を同じ世代から復元し判定数から除外する', async () => {
  const root = new FakeDirectoryHandle('root')
  const { chartData, backup } = createEditorSession({ root })
  const options = [
    ['glitch', 'rgbSplit', '20', '500', 'easeOut'],
    ['future', 'unknown', 'bad', '', 'next'],
  ]
  chartData.chartObject.value.easy = options.map((option, index) => ({
    type: 88, lane: -1, measure: 1, split: 4, position: 0, end: [], index, option,
  }))

  await backup.saveBackup()
  chartData.chartObject.value.easy = []
  const list = await backup.refreshBackupHistory()
  const prepared = await backup.prepareRestoreBackup(list.entries[0])
  if (prepared.status !== 'ready') {
    throw new Error('FXを含む世代を読み込めませんでした')
  }
  await backup.confirmRestoreBackup(prepared.prepared, { backupCurrent: false })
  backup.analyze()

  expect(chartData.chartObject.value.easy.map(note => note.option)).toEqual(options)
  expect(backup.analysisData.value.notesCount).toBe(0)
})
