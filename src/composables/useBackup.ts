import { ref, type Ref } from 'vue'
import { fxWarnings } from './useNoteCheck'
import { noteTypes } from './useNoteTypes'
import { normalizeChartData, type useChartData } from './useChartData'
import { chartJsonKey, createChartJson, downloadChartJson } from './chartJson'
import {
  createBackupStorage,
  type BackupListEntry,
  type BackupSnapshotInput,
  type BackupStorageOptions,
  type DeleteBackupResult,
  type ListBackupsResult,
  type LoadedBackupGeneration,
  type MigrateLegacyResult,
  type SaveBackupResult,
} from './backupStorage'
import type { ExtendedNoteData } from '../types'

type ChartData = ReturnType<typeof useChartData>

type LogEntry = { message: string; type: string; date: Date }

type AnalysisData = {
  notesCount: number
  trendValues: number[]
  otofudaNotes: number[]
  typeCount: Record<number, number>
}

/** 復元確認時の編集状態を記録し、確認後の非同期処理中に状態が変わっていないか検証する。 */
export interface RestoreGuardSnapshot {
  chartKey: string
  hasUnappliedEdit: boolean
  hasPendingEdit: boolean
  pendingToken: number | null
  historyRevision: number
  historyCursor: number
  fileName: string
  draftNotesKey: string
  fileReadSequence: number
}

/** 読み込みと検証が完了し、ユーザーの確認待ちになっている復元候補。 */
export interface PreparedBackupRestore {
  generation: LoadedBackupGeneration
  guard: RestoreGuardSnapshot
  hasUnsavedChangesAtPrepare: boolean
  draftNotesCountAtPrepare: number
}

/** 復元準備（読み込み・検証）の結果。 */
export type PrepareRestoreResult =
  | { status: 'ready'; prepared: PreparedBackupRestore }
  | { status: 'error'; message: string }

/** 復元確定処理の結果。 */
export type ConfirmRestoreResult =
  | { status: 'restored' }
  | { status: 'aborted-cancelled'; message: string }
  | { status: 'aborted-state-changed'; message: string }
  | { status: 'aborted-backup-failed'; message: string }

/** App / useFileIO / useNoteEditor とバックアップ機能を接続するオプション。 */
export interface BackupIntegrationOptions {
  /** 現在の書き出し名を取得する。未接続時は既定値を使う。 */
  getFileName?: () => string
  /** 別ファイルのバックアップ復元時に書き出し名を切り替える処理（history.run 内で呼ぶ）。 */
  applyFileName?: (nextFileName: string | null) => void
  /** 復元を確定する直前に競合するJSON読み込み等を中断する処理。 */
  beforeApplyRestore?: () => void
  /** 仮配置ノーツの参照。確認時の警告・変化検知・復元確定時の破棄に使う。 */
  preAppendNotes?: Ref<ExtendedNoteData[]>
  /** 競合するJSON読み込みの開始や適用を検知するための連番取得関数。 */
  getFileReadSequence?: () => number
  /** OPFSストレージのテスト差し替えオプション。 */
  storageOptions?: BackupStorageOptions
}

/** バックアップ保存失敗時のエラー分類に応じた案内メッセージを返す。 */
function formatSaveFailureMessage(code: SaveBackupResult & { status: 'error' } extends infer E ? E extends { code: infer C } ? C : never : never): string {
  if (code === 'unavailable') {
    return 'この環境ではOPFSバックアップを利用できません。「名前をつけて保存」でJSONを書き出してください'
  }

  if (code === 'quota') {
    return '保存容量が不足しているためバックアップできませんでした。「名前をつけて保存」でJSONを書き出してください'
  }

  return 'バックアップの保存に失敗しました。「名前をつけて保存」でJSONを書き出してください'
}

/** 直接JSON書き出し時の安全なダウンロードファイル名を決める。 */
function resolveDirectExportFileName(fileName: string | null): string {
  const trimmed = fileName?.trim() ?? ''

  if (!trimmed) {
    return 'backup.json'
  }

  return trimmed.toLowerCase().endsWith('.json') ? trimmed : `${trimmed}.json`
}

/**
 * スナックバー通知・メッセージログ・OPFS世代別バックアップ・譜面分析を管理する composable
 *
 * @param chartData - useChartData の戻り値
 * @param integration - ファイルIO・仮配置・テスト差し替え用の接続設定
 */
export function useBackup(
  chartData: ChartData,
  integration: BackupIntegrationOptions = {},
) {
  const { chartObject, currentChart, measureData, difficulties, hasUnsavedChanges, history } = chartData
  const storage = createBackupStorage(difficulties, integration.storageOptions)

  /** スナックバーの表示状態 */
  const snackbar = ref(false)

  /** スナックバーのテキスト */
  const snackbarText = ref('メッセージ')

  /** メッセージログ */
  const logs = ref<LogEntry[]>([])

  /** 譜面分析データ */
  const analysisData = ref<AnalysisData>({
    notesCount: 0,
    trendValues: [],
    otofudaNotes: [],
    typeCount: {},
  })

  /** 履歴ダイアログに表示する世代一覧（新しい順、日時不明は末尾）。 */
  const historyEntries = ref<BackupListEntry[]>([])

  /** 履歴一覧の読み込み中フラグ。 */
  const isLoadingHistory = ref(false)

  /** バックアップ保存の進行中フラグ。 */
  const isSavingBackup = ref(false)

  /** 復元処理の進行中フラグ。 */
  const isRestoringBackup = ref(false)

  /** 個別削除の進行中フラグ。 */
  const isDeletingBackup = ref(false)

  /** OPFSが現在利用可能かどうか。 */
  const opfsAvailable = ref(true)

  /** 旧 localStorage バックアップが破損しており自動削除せず残しているかを示す。 */
  const legacyCorrupted = ref(false)

  /** 旧データ移行で発生したエラーメッセージ。 */
  const legacyMigrationError = ref<string | null>(null)

  /** 接続先の書き出し名・復元前処理は初期化後に差し込めるよう可変参照で保持する。 */
  const hooks: BackupIntegrationOptions = { ...integration }

  let activeSaveCount = 0
  let activeRestoreCount = 0

  /** App.vue の初期化順序に依存せず、useFileIO / useNoteEditor の接続を後から登録する。 */
  function configureIntegration(next: Partial<BackupIntegrationOptions>): void {
    Object.assign(hooks, next)
  }

  /**
   * スナックバーにメッセージを表示し、ログに記録する
   * @param message - 表示するメッセージ
   */
  function showSnackbar(message: string): void {
    snackbar.value = false
    snackbarText.value = message
    setTimeout(() => (snackbar.value = true), 100)
    logs.value.push({
      message,
      type: '通知バー',
      date: new Date(),
    })
  }

  /** 現在の書き出し名を取得する。 */
  function currentFileName(): string {
    return hooks.getFileName ? hooks.getFileName() : 'default-song.json'
  }

  /**
   * 保留中の譜面編集を同期確定し、この瞬間の譜面スナップショットを取得する。
   * 書き込み待ち中の編集が混入しないよう、非同期処理の前に完全に切り離したデータを生成する。
   */
  function captureCurrentSnapshot(): BackupSnapshotInput {
    history.commitEdit()

    const chartJson = createChartJson(chartObject.value)
    const chartKey = chartJsonKey(chartJson)

    return {
      fileName: currentFileName(),
      chartJson,
      chartKey,
      capturedAt: new Date(),
    }
  }

  /** 復元確認の有効性を判定するため、編集・仮配置・ファイル読み込みの状態スナップショットを取る。 */
  function captureRestoreGuard(): RestoreGuardSnapshot {
    return {
      chartKey: chartJsonKey(createChartJson(chartObject.value)),
      hasUnappliedEdit: history.hasUnappliedEdit.value,
      hasPendingEdit: history.hasPendingEdit.value,
      pendingToken: history.pendingToken.value,
      historyRevision: history.revision.value,
      historyCursor: history.cursor.value,
      fileName: currentFileName(),
      draftNotesKey: JSON.stringify(hooks.preAppendNotes?.value ?? []),
      fileReadSequence: hooks.getFileReadSequence ? hooks.getFileReadSequence() : 0,
    }
  }

  /** 確認時点から編集状態・未確定入力・仮配置・JSON読み込み状況のいずれかが変わったかを判定する。 */
  function hasStateChangedSinceGuard(guard: RestoreGuardSnapshot): boolean {
    const current = captureRestoreGuard()

    return (
      current.chartKey !== guard.chartKey ||
      current.hasUnappliedEdit !== guard.hasUnappliedEdit ||
      current.hasPendingEdit !== guard.hasPendingEdit ||
      current.pendingToken !== guard.pendingToken ||
      current.historyRevision !== guard.historyRevision ||
      current.historyCursor !== guard.historyCursor ||
      current.fileName !== guard.fileName ||
      current.draftNotesKey !== guard.draftNotesKey ||
      current.fileReadSequence !== guard.fileReadSequence
    )
  }

  /** 起動時に旧 localStorage バックアップの取り込みを試行する。失敗しても例外を投げない。 */
  async function migrateLegacyOnStartup(): Promise<MigrateLegacyResult> {
    const result = await storage.migrateLegacyBackup()

    if (result.status === 'unavailable') {
      opfsAvailable.value = false
    } else if (result.status === 'migrated' || result.status === 'already-migrated' || result.status === 'none') {
      opfsAvailable.value = true
      legacyCorrupted.value = false
      legacyMigrationError.value = null
    } else if (result.status === 'corrupted') {
      legacyCorrupted.value = true
      legacyMigrationError.value = result.message
    } else if (result.status === 'error') {
      legacyMigrationError.value = result.message
    }

    return result
  }

  /**
   * 現在の譜面をOPFSへ1世代としてバックアップ保存する (Ctrl/Cmd + S)。
   * #68 の未保存判定基準（savedJsonKey）は更新しない。
   */
  async function saveBackup(): Promise<SaveBackupResult> {
    const snapshot = captureCurrentSnapshot()

    activeSaveCount++
    isSavingBackup.value = true

    try {
      const result = await storage.saveSnapshot(snapshot)

      if (result.status === 'saved') {
        opfsAvailable.value = true
        showSnackbar('譜面バックアップを保存しました')
      } else if (result.status === 'skipped') {
        opfsAvailable.value = true
        showSnackbar('直前のバックアップと同じ内容のため保存をスキップしました')
      } else {
        if (result.code === 'unavailable') {
          opfsAvailable.value = false
        }

        showSnackbar(formatSaveFailureMessage(result.code))
      }

      return result
    } finally {
      activeSaveCount--
      isSavingBackup.value = activeSaveCount > 0
    }
  }

  /** OPFSからバックアップ履歴一覧を読み直し、表示用の状態を更新する。 */
  async function refreshBackupHistory(): Promise<ListBackupsResult> {
    isLoadingHistory.value = true

    try {
      const result = await storage.listBackups()
      historyEntries.value = result.entries
      opfsAvailable.value = result.opfsAvailable
      legacyCorrupted.value = result.legacyCorrupted
      legacyMigrationError.value = result.legacyMigrationError

      return result
    } finally {
      isLoadingHistory.value = false
    }
  }

  /**
   * 選択したバックアップを読み込み・検証してから、置換確認用の候補を生成する。
   * 破損・欠損がある場合は現在の譜面・書き出し名・履歴を変更せずにエラーを通知する。
   */
  async function prepareRestoreBackup(entry: BackupListEntry): Promise<PrepareRestoreResult> {
    const loaded = await storage.loadBackup(entry)

    if (loaded.status === 'error') {
      showSnackbar(loaded.message)

      return {
        status: 'error',
        message: loaded.message,
      }
    }

    return {
      status: 'ready',
      prepared: {
        generation: loaded.generation,
        guard: captureRestoreGuard(),
        hasUnsavedChangesAtPrepare: hasUnsavedChanges.value,
        draftNotesCountAtPrepare: hooks.preAppendNotes?.value.length ?? 0,
      },
    }
  }

  /**
   * ユーザーの確認を受けてバックアップを譜面へ適用する。
   * 必要に応じて現在の譜面を先にバックアップし、失敗・キャンセル・確認後の状態変化があれば置換を中止する。
   * #68 の未保存判定基準（savedJsonKey）は更新しない。
   */
  async function confirmRestoreBackup(
    prepared: PreparedBackupRestore,
    options: { backupCurrent: boolean; isCancelled?: () => boolean },
  ): Promise<ConfirmRestoreResult> {
    if (options.isCancelled?.()) {
      const message = '復元をキャンセルしました'
      showSnackbar(message)

      return {
        status: 'aborted-cancelled',
        message,
      }
    }

    if (hasStateChangedSinceGuard(prepared.guard)) {
      const message = '確認後に譜面または仮配置の状態が変わったため、復元を中止しました'
      showSnackbar(message)

      return {
        status: 'aborted-state-changed',
        message,
      }
    }

    activeRestoreCount++
    isRestoringBackup.value = true

    try {
      let guardToVerify = prepared.guard

      if (options.backupCurrent) {
        const snapshot = captureCurrentSnapshot()
        // 自分自身の commitEdit による反映を除き、以降の非同期書き込み中の変化を検知する。
        guardToVerify = captureRestoreGuard()

        const saveResult = await storage.saveSnapshot(snapshot)

        if (saveResult.status === 'error') {
          if (saveResult.code === 'unavailable') {
            opfsAvailable.value = false
          }

          const message = `${formatSaveFailureMessage(saveResult.code)}（復元を中止しました）`
          showSnackbar(message)

          return {
            status: 'aborted-backup-failed',
            message,
          }
        }

        // バックアップ書き込み待ち中にダイアログが閉じられた・キャンセルされた場合は置換せず終了する。
        if (options.isCancelled?.()) {
          const message = saveResult.status === 'saved'
            ? '復元をキャンセルしました（現在の譜面のバックアップは完了しています）'
            : '復元をキャンセルしました'
          showSnackbar(message)

          return {
            status: 'aborted-cancelled',
            message,
          }
        }

        // 重複スキップはすでに最新世代として保護済みのため、そのまま復元を続行する。
        if (hasStateChangedSinceGuard(guardToVerify)) {
          const message = 'バックアップ保存中に譜面または仮配置の状態が変わったため、復元を中止しました'
          showSnackbar(message)

          return {
            status: 'aborted-state-changed',
            message,
          }
        }
      } else {
        if (options.isCancelled?.()) {
          const message = '復元をキャンセルしました'
          showSnackbar(message)

          return {
            status: 'aborted-cancelled',
            message,
          }
        }

        if (hasStateChangedSinceGuard(guardToVerify)) {
          const message = '確認後に譜面または仮配置の状態が変わったため、復元を中止しました'
          showSnackbar(message)

          return {
            status: 'aborted-state-changed',
            message,
          }
        }
      }

      const restoredChart = normalizeChartData(prepared.generation.chartJson, difficulties)
      const restoredFileName = prepared.generation.summary.fileName

      history.run({ label: 'バックアップから復元', difficulties }, () => {
        hooks.beforeApplyRestore?.()
        history.prepareRestore()
        chartObject.value = restoredChart
        hooks.applyFileName?.(restoredFileName)

        if (hooks.preAppendNotes) {
          hooks.preAppendNotes.value = []
        }
      })

      const warning = fxWarnings(restoredChart, difficulties)
      showSnackbar('バックアップから復元しました' + warning)

      return { status: 'restored' }
    } finally {
      activeRestoreCount--
      isRestoringBackup.value = activeRestoreCount > 0
    }
  }

  /**
   * 選択したバックアップを編集画面へ適用せず、通常のゲーム用譜面JSONとして書き出す。
   * バックアップ用メタデータは含めず、#68 の未保存判定基準も更新しない。
   */
  async function exportBackupAsJson(entry: BackupListEntry): Promise<boolean> {
    const loaded = await storage.loadBackup(entry)

    if (loaded.status === 'error') {
      showSnackbar(loaded.message)
      return false
    }

    const exportName = resolveDirectExportFileName(loaded.generation.summary.fileName)

    try {
      downloadChartJson(loaded.generation.chartJson, exportName)
    } catch {
      showSnackbar(`バックアップをJSON「${exportName}」として書き出せませんでした`)
      return false
    }

    showSnackbar(`バックアップをJSON「${exportName}」として書き出しました`)
    return true
  }

  /** 選択した1世代をOPFSから削除し、履歴一覧を再取得する。 */
  async function deleteBackupGeneration(entry: BackupListEntry): Promise<DeleteBackupResult> {
    isDeletingBackup.value = true

    try {
      const result = await storage.deleteBackup(entry)

      if (result.status === 'deleted') {
        showSnackbar('バックアップを削除しました')
        await refreshBackupHistory()
      } else {
        showSnackbar(result.message)
      }

      return result
    } finally {
      isDeletingBackup.value = false
    }
  }

  /**
   * 現在の難易度の譜面を分析する
   */
  function analyze(): void {
    // 分析データを初期化
    analysisData.value.trendValues = []
    analysisData.value.otofudaNotes = []
    analysisData.value.notesCount = 0
    noteTypes.forEach((type) => {
      analysisData.value.typeCount[type.value] = 0
    })

    // データ配列を初期化
    measureData.value.forEach(() => {
      analysisData.value.trendValues.push(0)
      analysisData.value.otofudaNotes.push(0)
    })

    // 分析
    currentChart.value.forEach((note: ExtendedNoteData) => {
      // 判定オブジェクト => ノーツ数を加算
      if ([1, 2, 3, 4, 5, 6, 7].includes(note.type)) {
        analysisData.value.trendValues[note.measure] += 1
        analysisData.value.notesCount += 1
      }
      if (note.type === 5) analysisData.value.otofudaNotes[note.measure] += 1
      analysisData.value.typeCount[note.type] = (analysisData.value.typeCount[note.type] || 0) + 1
    })
  }

  return {
    snackbar,
    snackbarText,
    logs,
    analysisData,
    historyEntries,
    isLoadingHistory,
    isSavingBackup,
    isRestoringBackup,
    isDeletingBackup,
    opfsAvailable,
    legacyCorrupted,
    legacyMigrationError,
    configureIntegration,
    showSnackbar,
    migrateLegacyOnStartup,
    saveBackup,
    refreshBackupHistory,
    prepareRestoreBackup,
    confirmRestoreBackup,
    exportBackupAsJson,
    deleteBackupGeneration,
    analyze,
  }
}
