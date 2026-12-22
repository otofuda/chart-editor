import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import BackupHistoryDialog from '../BackupHistoryDialog.vue'
import { useChartData } from '../../composables/useChartData'
import { useFileIO } from '../../composables/useFileIO'
import { useBackup } from '../../composables/useBackup'
import { BACKUP_DIRECTORY_NAME, LEGACY_BACKUP_STORAGE_KEY } from '../../composables/backupStorage'
import { ControlledFileReader } from '../../composables/__tests__/controlledFileReader'
import { createFakeLocks, FakeDirectoryHandle } from '../../composables/__tests__/fakeOpfs'
import type { ExtendedNoteData } from '../../types'

/** 非同期の履歴読み込みとVuetify描画を安定して反映させる。 */
async function flushDialog(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

let wrapper: VueWrapper | undefined

beforeEach(() => {
  localStorage.clear()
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('BackupHistoryDialog (Vuetify連携)', () => {
  it('複数世代・旧バックアップ・破損データを表示し、未保存時のバックアップ付き復元と個別削除ができる', async () => {
    vi.stubGlobal('FileReader', ControlledFileReader)
    ControlledFileReader.instances = []

    const root = new FakeDirectoryHandle('root')
    const sharedLocks = createFakeLocks().locks
    const chartData = useChartData()
    const preAppendNotes = ref<ExtendedNoteData[]>([])
    const backup = useBackup(chartData, {
      storageOptions: {
        getRootDirectory: async () => root as unknown as FileSystemDirectoryHandle,
        locks: sharedLocks,
      },
    })
    const fileIO = useFileIO(chartData, backup.showSnackbar, undefined, preAppendNotes)

    backup.configureIntegration({
      getFileName: () => fileIO.fileName.value,
      applyFileName: fileIO.applyRestoredFileName,
      beforeApplyRestore: () => fileIO.cancelRead(),
      preAppendNotes,
      getFileReadSequence: () => fileIO.readSequence.value,
    })

    // 旧バックアップを用意し、さらにOPFSへ1世代保存して破損ファイルも1件混入させる。
    localStorage.setItem(LEGACY_BACKUP_STORAGE_KEY, JSON.stringify({ info: { bpm: 135 } }))

    const fileB = new File([''], 'song-b.json', { type: 'application/json' })
    fileIO.readFile(fileB)
    ControlledFileReader.instances[0].complete(JSON.stringify({
      info: { bpm: 180 },
      easy: [{ type: 1, lane: 1, measure: 0, position: 0, split: 4, option: [], end: [] }],
    }))
    await backup.saveBackup()

    const dir = root.directories.get(BACKUP_DIRECTORY_NAME)!
    dir.files.set('backup-broken.json', '{ invalid')

    // 現在編集中の譜面を song-a.json にして未保存変更＋仮配置を作る。
    const fileA = new File([''], 'song-a.json', { type: 'application/json' })
    fileIO.readFile(fileA)
    ControlledFileReader.instances[1].complete(JSON.stringify({ info: { bpm: 140 } }))
    chartData.history.run({ label: 'BPM変更' }, () => {
      chartData.chartObject.value.info.bpm = 155
    })
    preAppendNotes.value = [{ type: 1, lane: 2, measure: 1, position: 0, split: 4, option: [], end: [] }]

    const open = ref(false)
    wrapper = mount(BackupHistoryDialog, {
      attachTo: document.body,
      props: {
        open: open.value,
        'onUpdate:open': (value: boolean) => {
          open.value = value
          void wrapper?.setProps({ open: value })
        },
        entries: backup.historyEntries.value,
        loading: backup.isLoadingHistory.value,
        restoring: backup.isRestoringBackup.value,
        deleting: backup.isDeletingBackup.value,
        opfsAvailable: backup.opfsAvailable.value,
        legacyCorrupted: backup.legacyCorrupted.value,
        legacyMigrationError: backup.legacyMigrationError.value,
        currentFileName: fileIO.fileName.value,
        prepareRestore: backup.prepareRestoreBackup,
        confirmRestore: backup.confirmRestoreBackup,
        exportJson: backup.exportBackupAsJson,
        deleteEntry: backup.deleteBackupGeneration,
        refresh: async () => {
          const res = await backup.refreshBackupHistory()
          await wrapper?.setProps({
            entries: backup.historyEntries.value,
            loading: backup.isLoadingHistory.value,
            opfsAvailable: backup.opfsAvailable.value,
            legacyCorrupted: backup.legacyCorrupted.value,
            legacyMigrationError: backup.legacyMigrationError.value,
          })
          return res
        },
      },
      global: { plugins: [createVuetify()] },
    })

    // ダイアログを開くと履歴一覧が新しい順に表示される。
    open.value = true
    await wrapper.setProps({ open: true })
    await flushDialog()

    const rows = Array.from(document.querySelectorAll('[data-testid="backup-entry"]'))
    expect(rows).toHaveLength(3)
    expect(rows[0].textContent).toContain('song-b.json')
    expect(rows[0].textContent).toContain('EASY: 1')
    expect(rows[1].textContent).toContain('旧バックアップ')
    expect(rows[2].textContent).toContain('破損（復元不可）')

    // 破損した世代を個別削除する。
    const deleteButton = rows[2].querySelector('[data-testid="backup-delete-btn"]') as HTMLButtonElement
    deleteButton.click()
    await flushDialog()

    expect(document.querySelector('[data-testid="backup-delete-confirm"]')).not.toBeNull()
    const confirmDelete = document.querySelector('[data-testid="backup-delete-confirm-btn"]') as HTMLButtonElement
    confirmDelete.click()
    await flushDialog()
    await wrapper.setProps({ entries: backup.historyEntries.value })
    await flushDialog()

    expect(document.querySelectorAll('[data-testid="backup-entry"]')).toHaveLength(2)

    // song-b.json の復元ボタンを押すと、未保存＋仮配置警告付きの3択確認が開く。
    const firstRow = document.querySelectorAll('[data-testid="backup-entry"]')[0]
    ;(firstRow.querySelector('[data-testid="backup-restore-btn"]') as HTMLButtonElement).click()
    await flushDialog()

    const confirmCard = document.querySelector('[data-testid="backup-restore-confirm"]')!
    expect(confirmCard).not.toBeNull()
    expect(confirmCard.textContent).toContain('未保存の変更があります')
    expect(confirmCard.textContent).toContain('仮配置中のノーツ（1個）')
    expect(confirmCard.textContent).toContain('song-a.json')
    expect(confirmCard.textContent).toContain('song-b.json')

    const backupAndRestoreBtn = document.querySelector(
      '[data-testid="backup-confirm-backup-and-restore"]',
    ) as HTMLButtonElement
    expect(backupAndRestoreBtn).not.toBeNull()

    backupAndRestoreBtn.click()
    await flushDialog()

    // 現在の song-a.json がバックアップされた上で song-b.json が復元され、仮配置は破棄される。
    expect(open.value).toBe(false)
    expect(chartData.chartObject.value.info.bpm).toBe(180)
    expect(fileIO.fileName.value).toBe('song-b.json')
    expect(fileIO.loadedFile.value).toBeNull()
    expect(preAppendNotes.value).toHaveLength(0)
    expect(chartData.hasUnsavedChanges.value).toBe(true)

    const afterList = await backup.refreshBackupHistory()
    expect(afterList.entries.some(entry => entry.fileName === 'song-a.json')).toBe(true)
  })
})
