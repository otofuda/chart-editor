import type { ChartData } from 'chart-types'
import type { DifficultyString, ExtendedChartData } from '../types'
import { chartJsonKey, createChartJson, readChartJson, validateChartJsonValue } from './chartJson'
import { normalizeChartData } from './useChartData'

/** OPFSへ保存するバックアップJSONの形式バージョン。 */
export const BACKUP_FORMAT_VERSION = 1

/** 上限整理で保持する最新世代の最大件数。 */
export const MAX_BACKUP_GENERATIONS = 50

/** 旧バックアップが保存されていた localStorage のキー名。 */
export const LEGACY_BACKUP_STORAGE_KEY = 'chart-editor__backup'

/** バックアップファイルを格納する OPFS 配下のディレクトリ名。 */
export const BACKUP_DIRECTORY_NAME = 'otofuda-chart-backups'

/** 複数タブ間で保存・移行・上限整理・個別削除を直列化する Web Locks のロック名。 */
export const BACKUP_LOCK_NAME = 'otofuda-chart-editor-opfs-backup'

/** 履歴一覧の難易度別ノーツ数で集計する判定ノーツ種別（譜面分析と同一基準）。 */
const JUDGMENT_NOTE_TYPES = new Set([1, 2, 3, 4, 5, 6, 7])

/** バックアップファイルの接頭辞と拡張子。固有IDから一意な保存名を作る。 */
const BACKUP_FILE_PREFIX = 'backup-'
const BACKUP_FILE_SUFFIX = '.json'

/** 難易度ごとの判定ノーツ数。 */
export type DifficultyNoteCounts = Record<DifficultyString, number>

/** OPFSへ1世代1ファイルで保存するバックアップのエンベロープ形式。 */
export interface BackupEnvelope {
  /** バックアップ形式のバージョン。将来の形式変更を判別するために記録する。 */
  formatVersion: number
  /** 世代を一意に識別するID。元ファイル名ではなくこのIDで保存先を区別する。 */
  id: string
  /** 保存時点の元ファイル名。旧バックアップなど不明な場合はnull。 */
  fileName: string | null
  /** 保存日時（ISO 8601）。旧バックアップなど不明な場合はnull。 */
  savedAt: string | null
  /** 通常保存か旧localStorageからの取り込みかを区別する種別。 */
  source: 'opfs' | 'legacy'
  /** ゲーム用譜面JSON互換の譜面データ。 */
  chart: ChartData
}

/** 履歴一覧に表示する有効な世代の要約情報。 */
export interface BackupGenerationSummary {
  status: 'valid'
  id: string
  /** OPFS内の実ファイル名。OPFS利用不可時にlocalStorageを直接参照する場合はnull。 */
  storageFileName: string | null
  fileName: string | null
  savedAt: string | null
  formatVersion: number
  source: 'opfs' | 'legacy'
  /** OPFS利用不可のため旧localStorageから読み取り専用で表示している場合はtrue。 */
  readOnlyLegacy: boolean
  noteCounts: DifficultyNoteCounts
  /** 直前世代との内容一致判定に使う正規化済み譜面キー。 */
  chartKey: string
}

/** 破損や形式不正により復元できない世代の表示情報。 */
export interface CorruptedBackupEntry {
  status: 'corrupted'
  id: string
  storageFileName: string | null
  fileName: string | null
  savedAt: string | null
  source: 'opfs' | 'legacy'
  readOnlyLegacy: boolean
  reason: string
}

/** 履歴ダイアログの一覧に表示する1行分のエントリ。 */
export type BackupListEntry = BackupGenerationSummary | CorruptedBackupEntry

/** 読み込みと検証が完了し、復元または直接JSON書き出しへ使える世代データ。 */
export interface LoadedBackupGeneration {
  summary: BackupGenerationSummary
  chart: ExtendedChartData
  chartJson: ChartData
}

/** バックアップ操作で発生するエラー分類。 */
export type BackupErrorCode =
  | 'unavailable'
  | 'quota'
  | 'write-failed'
  | 'read-failed'
  | 'corrupted'
  | 'not-found'

/** 保存対象として操作時点で同期取得した譜面スナップショット。 */
export interface BackupSnapshotInput {
  /** 元ファイル名（現在の書き出し名）。 */
  fileName: string | null
  /** ゲーム用JSON形式に正規化済みの譜面データ。 */
  chartJson: ChartData
  /** 重複判定用の正規化済み比較キー。 */
  chartKey: string
  /** 操作時点のタイムスタンプ。 */
  capturedAt: Date
}

/** 世代保存の結果。 */
export type SaveBackupResult =
  | { status: 'saved'; entry: BackupGenerationSummary; prunedCount: number; lockUsed: boolean }
  | { status: 'skipped'; latest: BackupGenerationSummary; lockUsed: boolean }
  | { status: 'error'; code: BackupErrorCode; message: string }

/** 履歴一覧取得の結果。 */
export interface ListBackupsResult {
  entries: BackupListEntry[]
  opfsAvailable: boolean
  legacyCorrupted: boolean
  legacyMigrationError: string | null
}

/** 世代読み込みの結果。 */
export type LoadBackupResult =
  | { status: 'loaded'; generation: LoadedBackupGeneration }
  | { status: 'error'; code: BackupErrorCode; message: string }

/** 個別削除の結果。 */
export type DeleteBackupResult =
  | { status: 'deleted'; lockUsed: boolean }
  | { status: 'error'; code: BackupErrorCode; message: string }

/** 旧データ移行の結果。 */
export interface MigrateLegacyResult {
  status: 'none' | 'migrated' | 'already-migrated' | 'corrupted' | 'unavailable' | 'error'
  legacyRemoved: boolean
  legacyChangedDuringMigration: boolean
  message: string | null
}

/** OPFS非同期イテレータをTypeScript DOM型差異に依存せず扱うための補助型。 */
interface IterableDirectoryHandle extends FileSystemDirectoryHandle {
  values?: () => AsyncIterableIterator<FileSystemHandle>
  entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>
}

/** テストから時刻やストレージ環境を差し替えやすくするオプション。 */
export interface BackupStorageOptions {
  /** 最大保持件数（既定: 50）。 */
  maxGenerations?: number
  /** OPFSルートディレクトリ取得関数（テスト用差し替え）。 */
  getRootDirectory?: () => Promise<FileSystemDirectoryHandle>
  /** Web Locks API（テスト用差し替え）。 */
  locks?: Pick<LockManager, 'request'> | null
  /** 旧バックアップ読み書き先のStorage（テスト用差し替え）。 */
  legacyStorage?: Pick<Storage, 'getItem' | 'removeItem'> | null
  /** 固有IDの乱数部生成関数（テスト用差し替え）。 */
  createUniqueToken?: () => string
}

/** エラー分類を保持する内部例外。 */
class BackupStorageError extends Error {
  readonly code: BackupErrorCode

  constructor(code: BackupErrorCode, message: string) {
    super(message)
    this.name = 'BackupStorageError'
    this.code = code
  }
}

/** 値がプレーンなJSONオブジェクトかを判定する。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 容量不足に該当するDOMException等を判別する。 */
function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }

  const candidate = error as { name?: unknown; code?: unknown; message?: unknown }
  const name = typeof candidate.name === 'string' ? candidate.name : ''
  const message = typeof candidate.message === 'string' ? candidate.message : ''

  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    candidate.code === 22 ||
    /quota/i.test(message)
  )
}

/** ファイルやディレクトリが存在しないエラーかを判別する。 */
function isNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }

  return (error as { name?: unknown }).name === 'NotFoundError'
}

/** OPFSのアクセス拒否や非対応に該当するエラーかを判別する。 */
function isUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }

  const name = (error as { name?: unknown }).name

  return (
    name === 'SecurityError' ||
    name === 'NotAllowedError' ||
    name === 'NotSupportedError' ||
    name === 'TypeError'
  )
}

/** 文字列から決定的なFNV-1a 64bit相当の16進ハッシュを生成し、旧バックアップの重複移行を防ぐ。 */
function hashContentKey(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x811c9dc5

  for (let index = 0; index < input.length; index++) {
    const code = input.charCodeAt(index)
    h1 ^= code
    h1 = Math.imul(h1, 0x01000193)
    h2 ^= code ^ (index & 0xff)
    h2 = Math.imul(h2, 0x01000193)
  }

  const part1 = (h1 >>> 0).toString(16).padStart(8, '0')
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0')

  return `${part1}${part2}`
}

/** 判定ノーツ（type 1〜7）を難易度別に集計する。 */
export function countJudgmentNotesByDifficulty(
  chart: ChartData,
  difficulties: readonly DifficultyString[],
): DifficultyNoteCounts {
  const counts = {
    raku: 0,
    easy: 0,
    normal: 0,
    hard: 0,
    extra: 0,
  } as DifficultyNoteCounts

  for (const difficulty of difficulties) {
    const notes = chart[difficulty] ?? []
    let count = 0

    for (const note of notes) {
      if (JUDGMENT_NOTE_TYPES.has(note.type)) {
        count++
      }
    }

    counts[difficulty] = count
  }

  return counts
}

/** 固有IDからOPFS内の安全なファイル名を組み立てる。元ファイル名は使わない。 */
function toStorageFileName(id: string): string {
  return `${BACKUP_FILE_PREFIX}${id}${BACKUP_FILE_SUFFIX}`
}

/** バックアップファイル名かどうかを判定し、対象外のシステムファイルを無視する。 */
function isBackupStorageFileName(name: string): boolean {
  return name.startsWith(BACKUP_FILE_PREFIX) && name.endsWith(BACKUP_FILE_SUFFIX)
}

/** ファイル名からフォールバック用のIDを取り出す。 */
function extractIdFromStorageFileName(name: string): string {
  if (isBackupStorageFileName(name)) {
    return name.slice(BACKUP_FILE_PREFIX.length, -BACKUP_FILE_SUFFIX.length)
  }

  return name
}

/** 既定の乱数トークンを生成する。同時保存でも衝突しない一意性を確保する。 */
function defaultUniqueToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }

  const randomA = Math.random().toString(36).slice(2, 10)
  const randomB = Math.random().toString(36).slice(2, 10)

  return `${randomA}-${randomB}`
}

/**
 * バックアップJSON文字列を解析・検証し、復元可能なデータと要約情報を返す。
 *
 * @param text - OPFSファイルから読み込んだJSON文字列
 * @param storageFileName - OPFS内の実ファイル名
 * @param difficulties - 対象難易度の一覧
 */
export function parseBackupEnvelope(
  text: string,
  storageFileName: string,
  difficulties: readonly DifficultyString[],
): LoadedBackupGeneration {
  let raw: unknown

  try {
    raw = JSON.parse(text)
  } catch {
    throw new BackupStorageError('corrupted', 'JSONの解析に失敗しました')
  }

  if (!isPlainObject(raw)) {
    throw new BackupStorageError('corrupted', 'バックアップデータの形式が不正です')
  }

  if (typeof raw.formatVersion !== 'number' || !Number.isInteger(raw.formatVersion)) {
    throw new BackupStorageError('corrupted', 'バックアップ形式バージョンが不正です')
  }

  if (raw.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new BackupStorageError(
      'corrupted',
      `未対応のバックアップ形式バージョン（v${raw.formatVersion}）です`,
    )
  }

  if (typeof raw.id !== 'string' || raw.id.trim() === '') {
    throw new BackupStorageError('corrupted', 'バックアップIDが不正です')
  }

  if (raw.fileName !== null && (typeof raw.fileName !== 'string' || raw.fileName.trim() === '')) {
    throw new BackupStorageError('corrupted', '元ファイル名の情報が不正です')
  }

  const fileName: string | null = typeof raw.fileName === 'string' ? raw.fileName : null

  if (raw.savedAt !== null) {
    if (typeof raw.savedAt !== 'string' || Number.isNaN(Date.parse(raw.savedAt))) {
      throw new BackupStorageError('corrupted', '保存日時の形式が不正です')
    }
  }

  const savedAt: string | null = typeof raw.savedAt === 'string' ? raw.savedAt : null

  if (raw.source !== 'opfs' && raw.source !== 'legacy') {
    throw new BackupStorageError('corrupted', 'バックアップ種別が不正です')
  }

  let validatedInput
  let normalized: ExtendedChartData
  let chartJson: ChartData

  try {
    validatedInput = validateChartJsonValue(raw.chart, difficulties)
    normalized = normalizeChartData(validatedInput, [...difficulties])
    chartJson = createChartJson(normalized)
  } catch {
    throw new BackupStorageError('corrupted', '譜面データの内容が破損または欠損しています')
  }

  const summary: BackupGenerationSummary = {
    status: 'valid',
    id: raw.id,
    storageFileName,
    fileName,
    savedAt,
    formatVersion: raw.formatVersion,
    source: raw.source,
    readOnlyLegacy: false,
    noteCounts: countJudgmentNotesByDifficulty(chartJson, difficulties),
    chartKey: chartJsonKey(chartJson),
  }

  return {
    summary,
    chart: normalized,
    chartJson,
  }
}

/**
 * 履歴エントリを新しい順へ並べる。
 * 日時不明の旧バックアップや破損データは日時付き世代より後ろに配置する。
 */
export function sortBackupEntries(entries: BackupListEntry[]): BackupListEntry[] {
  return [...entries].sort((a, b) => {
    const timeA = a.savedAt ? Date.parse(a.savedAt) : Number.NEGATIVE_INFINITY
    const timeB = b.savedAt ? Date.parse(b.savedAt) : Number.NEGATIVE_INFINITY

    if (timeA !== timeB) {
      return timeB - timeA
    }

    // 日時が同じ（または両方不明）場合は有効データを破損データより前に並べる。
    if (a.status !== b.status) {
      return a.status === 'valid' ? -1 : 1
    }

    return b.id.localeCompare(a.id)
  })
}

/**
 * OPFSによる世代別バックアップ保存・読み込み・削除・旧データ移行を管理するストレージ層を生成する。
 *
 * @param difficulties - 譜面の難易度一覧
 * @param options - テスト差し替えや上限設定のためのオプション
 */
export function createBackupStorage(
  difficulties: readonly DifficultyString[],
  options: BackupStorageOptions = {},
) {
  const maxGenerations = options.maxGenerations ?? MAX_BACKUP_GENERATIONS
  const createUniqueToken = options.createUniqueToken ?? defaultUniqueToken

  /** 同一タブ内の連続操作を必ず押下順で直列化するためのキュー。 */
  let inTabQueue: Promise<unknown> = Promise.resolve()

  /** 既定の localStorage 参照を安全に取得する。 */
  function getLegacyStorage(): Pick<Storage, 'getItem' | 'removeItem'> | null {
    if (options.legacyStorage !== undefined) {
      return options.legacyStorage
    }

    try {
      return typeof localStorage !== 'undefined' ? localStorage : null
    } catch {
      return null
    }
  }

  /** 既定の Web Locks 参照を安全に取得する。 */
  function getLocks(): Pick<LockManager, 'request'> | null {
    if (options.locks !== undefined) {
      return options.locks
    }

    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks
    }

    return null
  }

  /** OPFSのルートディレクトリを取得する。利用不可時は unavailable エラーを投げる。 */
  async function getRootDirectory(): Promise<FileSystemDirectoryHandle> {
    if (options.getRootDirectory) {
      try {
        return await options.getRootDirectory()
      } catch (error) {
        if (error instanceof BackupStorageError) {
          throw error
        }

        if (isQuotaError(error)) {
          throw new BackupStorageError('quota', 'ブラウザの保存容量が不足しています')
        }

        throw new BackupStorageError('unavailable', 'このブラウザ環境ではOPFSを利用できません')
      }
    }

    if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
      throw new BackupStorageError('unavailable', 'このブラウザ環境ではOPFSを利用できません')
    }

    try {
      return await navigator.storage.getDirectory()
    } catch (error) {
      if (isQuotaError(error)) {
        throw new BackupStorageError('quota', 'ブラウザの保存容量が不足しています')
      }

      throw new BackupStorageError('unavailable', 'このブラウザ環境ではOPFSを利用できません')
    }
  }

  /** バックアップ専用ディレクトリを取得する。create=false で未作成の場合は null を返す。 */
  async function getBackupDirectory(create: boolean): Promise<FileSystemDirectoryHandle | null> {
    const root = await getRootDirectory()

    try {
      return await root.getDirectoryHandle(BACKUP_DIRECTORY_NAME, { create })
    } catch (error) {
      if (!create && isNotFoundError(error)) {
        return null
      }

      if (isQuotaError(error)) {
        throw new BackupStorageError('quota', 'ブラウザの保存容量が不足しています')
      }

      if (isUnavailableError(error)) {
        throw new BackupStorageError('unavailable', 'このブラウザ環境ではOPFSを利用できません')
      }

      throw new BackupStorageError('write-failed', 'バックアップ保存先を開けませんでした')
    }
  }

  /**
   * タブ内キューと Web Locks を組み合わせて処理を直列化する。
   * Web Locks が利用できない場合は lockUsed=false で処理を実行し、自動削除を抑止する。
   */
  function runSerialized<T>(task: (lockUsed: boolean) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const locks = getLocks()

      if (!locks) {
        return task(false)
      }

      let entered = false

      try {
        return await locks.request(BACKUP_LOCK_NAME, async () => {
          entered = true
          return task(true)
        })
      } catch (error) {
        // ロック取得自体が環境制約で失敗した場合だけ非ロック実行へフォールバックする。
        if (!entered) {
          return task(false)
        }

        throw error
      }
    }

    const next = inTabQueue.then(run, run)
    inTabQueue = next.then(() => undefined, () => undefined)

    return next
  }

  /** OPFSディレクトリ内のバックアップファイルハンドルをすべて列挙する。 */
  async function collectFileHandles(
    dir: FileSystemDirectoryHandle,
  ): Promise<{ name: string; handle: FileSystemFileHandle }[]> {
    const iterable = dir as IterableDirectoryHandle
    const handles: { name: string; handle: FileSystemFileHandle }[] = []

    if (typeof iterable.values === 'function') {
      for await (const handle of iterable.values()) {
        if (handle.kind === 'file' && isBackupStorageFileName(handle.name)) {
          handles.push({ name: handle.name, handle: handle as FileSystemFileHandle })
        }
      }

      return handles
    }

    if (typeof iterable.entries === 'function') {
      for await (const [name, handle] of iterable.entries()) {
        if (handle.kind === 'file' && isBackupStorageFileName(name)) {
          handles.push({ name, handle: handle as FileSystemFileHandle })
        }
      }
    }

    return handles
  }

  /** OPFSファイルへエンベロープを書き込み、失敗時は新規作成ファイルだけを掃除して既存世代を守る。 */
  async function writeEnvelopeFile(
    dir: FileSystemDirectoryHandle,
    storageFileName: string,
    envelope: BackupEnvelope,
    cleanupOnFailure: boolean,
  ): Promise<void> {
    const payload = JSON.stringify(envelope)
    let writable: FileSystemWritableFileStream | null = null

    try {
      const handle = await dir.getFileHandle(storageFileName, { create: true })
      writable = await handle.createWritable()
      await writable.write(payload)
      await writable.close()
      writable = null
    } catch (error) {
      if (writable) {
        try {
          await writable.abort?.()
        } catch {
          // 中断時の二次エラーは無視し、元の書き込みエラーを優先して報告する。
        }
      }

      if (cleanupOnFailure) {
        try {
          await dir.removeEntry(storageFileName)
        } catch {
          // 未作成または削除不可の場合はそのままにする。
        }
      }

      if (isQuotaError(error)) {
        throw new BackupStorageError('quota', 'ブラウザの保存容量が不足しているためバックアップできませんでした')
      }

      if (isUnavailableError(error)) {
        throw new BackupStorageError('unavailable', 'このブラウザ環境ではOPFSを利用できません')
      }

      throw new BackupStorageError('write-failed', 'バックアップの書き込みに失敗しました')
    }
  }

  /** OPFS内の指定ファイルを読み戻して解析・検証する。 */
  async function readAndVerifyFile(
    dir: FileSystemDirectoryHandle,
    storageFileName: string,
  ): Promise<LoadedBackupGeneration> {
    let text: string

    try {
      const handle = await dir.getFileHandle(storageFileName)
      const file = await handle.getFile()
      text = await file.text()
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new BackupStorageError('not-found', '選択したバックアップが見つかりませんでした')
      }

      throw new BackupStorageError('read-failed', 'バックアップの読み込みに失敗しました')
    }

    return parseBackupEnvelope(text, storageFileName, difficulties)
  }

  /** OPFSディレクトリ内の全世代を読み込み、破損ファイルも含めて一覧化する。 */
  async function readAllOpfsEntries(dir: FileSystemDirectoryHandle): Promise<BackupListEntry[]> {
    const files = await collectFileHandles(dir)
    const entries: BackupListEntry[] = []

    for (const item of files) {
      try {
        const file = await item.handle.getFile()
        const text = await file.text()
        const loaded = parseBackupEnvelope(text, item.name, difficulties)
        entries.push(loaded.summary)
      } catch (error) {
        const reason = error instanceof BackupStorageError
          ? error.message
          : 'バックアップデータの読み込みに失敗しました'

        entries.push({
          status: 'corrupted',
          id: extractIdFromStorageFileName(item.name),
          storageFileName: item.name,
          fileName: null,
          savedAt: null,
          source: item.name.startsWith(`${BACKUP_FILE_PREFIX}legacy-`) ? 'legacy' : 'opfs',
          readOnlyLegacy: false,
          reason,
        })
      }
    }

    return sortBackupEntries(entries)
  }

  /** localStorage に残る旧バックアップ文字列を安全に取得する。 */
  function readLegacyRaw(): string | null {
    const storage = getLegacyStorage()

    if (!storage) {
      return null
    }

    try {
      return storage.getItem(LEGACY_BACKUP_STORAGE_KEY)
    } catch {
      return null
    }
  }

  /** 旧 localStorage バックアップ文字列を解析し、譜面データへ変換する。 */
  function parseLegacyRaw(rawLegacy: string): LoadedBackupGeneration {
    let chartInput
    let normalized: ExtendedChartData
    let chartJson: ChartData

    try {
      chartInput = readChartJson(rawLegacy, difficulties)
      normalized = normalizeChartData(chartInput, [...difficulties])
      chartJson = createChartJson(normalized)
    } catch {
      throw new BackupStorageError('corrupted', '旧バックアップのデータが破損しています')
    }

    const chartKey = chartJsonKey(chartJson)
    const id = `legacy-${hashContentKey(chartKey)}`

    return {
      summary: {
        status: 'valid',
        id,
        storageFileName: null,
        fileName: null,
        savedAt: null,
        formatVersion: BACKUP_FORMAT_VERSION,
        source: 'legacy',
        readOnlyLegacy: true,
        noteCounts: countJudgmentNotesByDifficulty(chartJson, difficulties),
        chartKey,
      },
      chart: normalized,
      chartJson,
    }
  }

  /**
   * ロック内で旧 localStorage バックアップを OPFS へ1世代として取り込む。
   * 書き込みと読み戻し検証が完了し、かつ移行中に旧データが更新されていない場合だけ旧キーを削除する。
   */
  async function migrateLegacyUnlocked(): Promise<MigrateLegacyResult> {
    const rawLegacy = readLegacyRaw()

    if (rawLegacy === null) {
      return {
        status: 'none',
        legacyRemoved: false,
        legacyChangedDuringMigration: false,
        message: null,
      }
    }

    let parsedLegacy: LoadedBackupGeneration

    try {
      parsedLegacy = parseLegacyRaw(rawLegacy)
    } catch (error) {
      return {
        status: 'corrupted',
        legacyRemoved: false,
        legacyChangedDuringMigration: false,
        message: error instanceof Error ? error.message : '旧バックアップのデータが破損しています',
      }
    }

    let dir: FileSystemDirectoryHandle | null

    try {
      dir = await getBackupDirectory(true)
    } catch (error) {
      const code = error instanceof BackupStorageError ? error.code : 'write-failed'

      return {
        status: code === 'unavailable' ? 'unavailable' : 'error',
        legacyRemoved: false,
        legacyChangedDuringMigration: false,
        message: error instanceof Error ? error.message : '旧バックアップを移行できませんでした',
      }
    }

    if (!dir) {
      return {
        status: 'unavailable',
        legacyRemoved: false,
        legacyChangedDuringMigration: false,
        message: 'このブラウザ環境ではOPFSを利用できません',
      }
    }

    const storageFileName = toStorageFileName(parsedLegacy.summary.id)
    let alreadyMigrated = false

    // すでに同一内容の旧バックアップがOPFSに正常保存済みであれば重複作成しない。
    try {
      const existing = await readAndVerifyFile(dir, storageFileName)

      if (existing.summary.chartKey === parsedLegacy.summary.chartKey) {
        alreadyMigrated = true
      }
    } catch {
      // 未作成または破損していた場合は書き直して検証する。
    }

    if (!alreadyMigrated) {
      const envelope: BackupEnvelope = {
        formatVersion: BACKUP_FORMAT_VERSION,
        id: parsedLegacy.summary.id,
        fileName: null,
        savedAt: null,
        source: 'legacy',
        chart: parsedLegacy.chartJson,
      }

      try {
        await writeEnvelopeFile(dir, storageFileName, envelope, true)

        const verified = await readAndVerifyFile(dir, storageFileName)

        if (verified.summary.chartKey !== parsedLegacy.summary.chartKey) {
          throw new BackupStorageError('write-failed', '旧バックアップの読み戻し検証に失敗しました')
        }
      } catch (error) {
        try {
          await dir.removeEntry(storageFileName)
        } catch {
          // 未作成または削除不可の場合はそのままにする。
        }

        // 読み戻し検証に失敗した場合も、旧データは絶対に削除せず残す。
        return {
          status: error instanceof BackupStorageError && error.code === 'unavailable' ? 'unavailable' : 'error',
          legacyRemoved: false,
          legacyChangedDuringMigration: false,
          message: error instanceof Error ? error.message : '旧バックアップを移行できませんでした',
        }
      }
    }

    // 移行中に別タブ等で旧データが書き換えられていた場合、新しい値は削除しない。
    const latestLegacyRaw = readLegacyRaw()

    if (latestLegacyRaw !== rawLegacy) {
      return {
        status: alreadyMigrated ? 'already-migrated' : 'migrated',
        legacyRemoved: false,
        legacyChangedDuringMigration: true,
        message: null,
      }
    }

    const storage = getLegacyStorage()

    try {
      storage?.removeItem(LEGACY_BACKUP_STORAGE_KEY)
    } catch {
      // 削除に失敗してもOPFS側には同一IDで保存済みのため、次回再試行で重複しない。
      return {
        status: alreadyMigrated ? 'already-migrated' : 'migrated',
        legacyRemoved: false,
        legacyChangedDuringMigration: false,
        message: null,
      }
    }

    return {
      status: alreadyMigrated ? 'already-migrated' : 'migrated',
      legacyRemoved: true,
      legacyChangedDuringMigration: false,
      message: null,
    }
  }

  /**
   * 保持上限を超えた古い有効世代を削除する。
   * 新規書き込み成功後、かつ Web Locks が有効なときだけ呼び出す。
   */
  async function pruneOverflowGenerations(
    dir: FileSystemDirectoryHandle,
    protectedFileName: string,
  ): Promise<number> {
    const entries = await readAllOpfsEntries(dir)
    const validEntries = entries.filter(
      (entry): entry is BackupGenerationSummary => entry.status === 'valid',
    )

    if (validEntries.length <= maxGenerations) {
      return 0
    }

    const overflow = validEntries.slice(maxGenerations)
    let prunedCount = 0

    for (const entry of overflow) {
      if (!entry.storageFileName || entry.storageFileName === protectedFileName) {
        continue
      }

      try {
        await dir.removeEntry(entry.storageFileName)
        prunedCount++
      } catch {
        // 個別の整理失敗で、すでに成功した新規保存を失敗扱いにしない。
      }
    }

    return prunedCount
  }

  /** 旧 localStorage バックアップの移行をロック内で実行する。 */
  function migrateLegacyBackup(): Promise<MigrateLegacyResult> {
    return runSerialized(async () => migrateLegacyUnlocked())
  }

  /**
   * 同期的に取得済みの譜面スナップショットをOPFSへ1世代として保存する。
   * 直前の有効な世代とファイル名・譜面内容が一致する場合は新規追加せずスキップする。
   */
  function saveSnapshot(snapshot: BackupSnapshotInput): Promise<SaveBackupResult> {
    return runSerialized(async (lockUsed): Promise<SaveBackupResult> => {
      // 移行可能な旧データがあれば、先に同一ロック内で取り込んでから最新世代を判定する。
      await migrateLegacyUnlocked()

      let dir: FileSystemDirectoryHandle | null

      try {
        dir = await getBackupDirectory(true)
      } catch (error) {
        const storageError = error instanceof BackupStorageError
          ? error
          : new BackupStorageError('write-failed', 'バックアップ保存先を開けませんでした')

        return {
          status: 'error',
          code: storageError.code,
          message: storageError.message,
        }
      }

      if (!dir) {
        return {
          status: 'error',
          code: 'unavailable',
          message: 'このブラウザ環境ではOPFSを利用できません',
        }
      }

      const existingEntries = await readAllOpfsEntries(dir)
      const latestValid = existingEntries.find(
        (entry): entry is BackupGenerationSummary => entry.status === 'valid',
      )

      if (
        latestValid &&
        latestValid.fileName === snapshot.fileName &&
        latestValid.chartKey === snapshot.chartKey
      ) {
        return {
          status: 'skipped',
          latest: latestValid,
          lockUsed,
        }
      }

      const id = `${snapshot.capturedAt.getTime()}-${createUniqueToken()}`
      const storageFileName = toStorageFileName(id)
      const envelope: BackupEnvelope = {
        formatVersion: BACKUP_FORMAT_VERSION,
        id,
        fileName: snapshot.fileName,
        savedAt: snapshot.capturedAt.toISOString(),
        source: 'opfs',
        chart: snapshot.chartJson,
      }

      try {
        await writeEnvelopeFile(dir, storageFileName, envelope, true)
      } catch (error) {
        const storageError = error instanceof BackupStorageError
          ? error
          : new BackupStorageError('write-failed', 'バックアップの書き込みに失敗しました')

        return {
          status: 'error',
          code: storageError.code,
          message: storageError.message,
        }
      }

      let prunedCount = 0

      // Web Locks が使えない環境では複数タブとの競合削除を避けるため自動整理を行わない。
      if (lockUsed) {
        prunedCount = await pruneOverflowGenerations(dir, storageFileName)
      }

      const summary: BackupGenerationSummary = {
        status: 'valid',
        id,
        storageFileName,
        fileName: envelope.fileName,
        savedAt: envelope.savedAt,
        formatVersion: envelope.formatVersion,
        source: 'opfs',
        readOnlyLegacy: false,
        noteCounts: countJudgmentNotesByDifficulty(snapshot.chartJson, difficulties),
        chartKey: snapshot.chartKey,
      }

      return {
        status: 'saved',
        entry: summary,
        prunedCount,
        lockUsed,
      }
    })
  }

  /**
   * localStorage に未移行のまま残っている旧バックアップを読み取り専用エントリとして組み立てる。
   * OPFS利用不可だけでなく、容量不足や書き込み失敗で移行できなかった場合も復元・書き出しできるようにする。
   */
  function buildReadOnlyLegacyEntry(includeCorrupted: boolean): BackupListEntry | null {
    const rawLegacy = readLegacyRaw()

    if (rawLegacy === null) {
      return null
    }

    try {
      return parseLegacyRaw(rawLegacy).summary
    } catch (legacyError) {
      if (!includeCorrupted) {
        return null
      }

      return {
        status: 'corrupted',
        id: 'legacy-corrupted',
        storageFileName: null,
        fileName: null,
        savedAt: null,
        source: 'legacy',
        readOnlyLegacy: true,
        reason: legacyError instanceof Error
          ? legacyError.message
          : '旧バックアップのデータが破損しています',
      }
    }
  }

  /**
   * 履歴ダイアログ表示用の世代一覧を取得する。
   * OPFSが使える場合は先に旧データ移行を試み、原因を問わず未移行のまま残った有効な旧データは読み取り専用で一覧へ含める。
   */
  function listBackups(): Promise<ListBackupsResult> {
    return runSerialized(async (): Promise<ListBackupsResult> => {
      const migration = await migrateLegacyUnlocked()
      const legacyCorrupted = migration.status === 'corrupted'
      const legacyMigrationError = migration.status === 'error' ? migration.message : null

      let dir: FileSystemDirectoryHandle | null

      try {
        dir = await getBackupDirectory(false)
      } catch (error) {
        if (error instanceof BackupStorageError && error.code === 'unavailable') {
          const legacyEntry = buildReadOnlyLegacyEntry(true)

          return {
            entries: legacyEntry ? sortBackupEntries([legacyEntry]) : [],
            opfsAvailable: false,
            legacyCorrupted,
            legacyMigrationError: null,
          }
        }

        const legacyEntry = buildReadOnlyLegacyEntry(false)

        return {
          entries: legacyEntry ? sortBackupEntries([legacyEntry]) : [],
          opfsAvailable: false,
          legacyCorrupted,
          legacyMigrationError: error instanceof Error ? error.message : '履歴の読み込みに失敗しました',
        }
      }

      const entries = dir ? await readAllOpfsEntries(dir) : []
      const remainingLegacy = buildReadOnlyLegacyEntry(false)

      // 容量不足・書き込み失敗・移行中更新などで localStorage に残った有効な旧データを読み取り専用で取り出せるようにする。
      if (
        remainingLegacy &&
        !entries.some(entry => entry.status === 'valid' && entry.id === remainingLegacy.id)
      ) {
        entries.push(remainingLegacy)
      }

      return {
        entries: sortBackupEntries(entries),
        opfsAvailable: true,
        legacyCorrupted,
        legacyMigrationError,
      }
    })
  }

  /**
   * 指定した世代を改めて読み込み・検証する。
   * 破損や削除済みの場合はエラーを返し、編集中の譜面を保護する。
   */
  async function loadBackup(entry: BackupListEntry): Promise<LoadBackupResult> {
    if (entry.status === 'corrupted') {
      return {
        status: 'error',
        code: 'corrupted',
        message: entry.reason,
      }
    }

    if (entry.readOnlyLegacy) {
      const rawLegacy = readLegacyRaw()

      if (rawLegacy === null) {
        return {
          status: 'error',
          code: 'not-found',
          message: '旧バックアップが見つかりませんでした',
        }
      }

      try {
        return {
          status: 'loaded',
          generation: parseLegacyRaw(rawLegacy),
        }
      } catch (error) {
        return {
          status: 'error',
          code: 'corrupted',
          message: error instanceof Error ? error.message : '旧バックアップのデータが破損しています',
        }
      }
    }

    if (!entry.storageFileName) {
      return {
        status: 'error',
        code: 'not-found',
        message: '選択したバックアップが見つかりませんでした',
      }
    }

    try {
      const dir = await getBackupDirectory(false)

      if (!dir) {
        return {
          status: 'error',
          code: 'not-found',
          message: 'バックアップ保存先が見つかりませんでした',
        }
      }

      const generation = await readAndVerifyFile(dir, entry.storageFileName)

      return {
        status: 'loaded',
        generation,
      }
    } catch (error) {
      const storageError = error instanceof BackupStorageError
        ? error
        : new BackupStorageError('read-failed', 'バックアップの読み込みに失敗しました')

      return {
        status: 'error',
        code: storageError.code,
        message: storageError.message,
      }
    }
  }

  /**
   * 選択した1世代をOPFSから削除する。
   * Web Locks対応環境では保存・移行・上限整理と同一ロックで直列化し、非対応環境でも手動削除は許可する。
   */
  function deleteBackup(entry: BackupListEntry): Promise<DeleteBackupResult> {
    return runSerialized(async (lockUsed): Promise<DeleteBackupResult> => {
      if (entry.readOnlyLegacy || !entry.storageFileName) {
        return {
          status: 'error',
          code: 'unavailable',
          message: 'この世代はOPFS上にないため削除できません',
        }
      }

      try {
        const dir = await getBackupDirectory(false)

        if (!dir) {
          return {
            status: 'error',
            code: 'not-found',
            message: '削除対象のバックアップが見つかりませんでした',
          }
        }

        await dir.removeEntry(entry.storageFileName)

        return {
          status: 'deleted',
          lockUsed,
        }
      } catch (error) {
        if (isNotFoundError(error)) {
          return {
            status: 'error',
            code: 'not-found',
            message: '削除対象のバックアップはすでに存在しません',
          }
        }

        const storageError = error instanceof BackupStorageError
          ? error
          : new BackupStorageError('write-failed', 'バックアップの削除に失敗しました')

        return {
          status: 'error',
          code: storageError.code,
          message: storageError.message,
        }
      }
    })
  }

  return {
    migrateLegacyBackup,
    saveSnapshot,
    listBackups,
    loadBackup,
    deleteBackup,
  }
}

/** createBackupStorage の戻り値型。 */
export type BackupStorage = ReturnType<typeof createBackupStorage>
