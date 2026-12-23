import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createVuetify } from 'vuetify'
import { VAlert } from 'vuetify/components/VAlert'
import { VBtn } from 'vuetify/components/VBtn'
import { VCard, VCardActions, VCardText } from 'vuetify/components/VCard'
import { VChip } from 'vuetify/components/VChip'
import { VDialog } from 'vuetify/components/VDialog'
import { VDivider } from 'vuetify/components/VDivider'
import { VList, VListItem } from 'vuetify/components/VList'
import BackupHistoryDialog from '../BackupHistoryDialog.vue'
import { useChartData } from '../../composables/useChartData'
import { useFileIO } from '../../composables/useFileIO'
import { useBackup } from '../../composables/useBackup'
import { BACKUP_DIRECTORY_NAME, LEGACY_BACKUP_STORAGE_KEY } from '../../composables/backupStorage'
import { ControlledFileReader } from '../../composables/__tests__/controlledFileReader'
import { createDeferred, createFakeLocks, FakeDirectoryHandle } from '../../composables/__tests__/fakeOpfs'
import type { ExtendedNoteData } from '../../types'

/** テストで実際のVuetifyダイアログとボタン群を描画するためのプラグインを生成する。 */
function createDialogVuetify() {
  return createVuetify({
    components: { VAlert, VBtn, VCard, VCardActions, VCardText, VChip, VDialog, VDivider, VList, VListItem },
    defaults: { VDialog: { retainFocus: false } },
  })
}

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
  vi.stubGlobal('visualViewport', undefined)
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
      global: {
        plugins: [createDialogVuetify()],
      },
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

  it('「バックアップして復元」のOPFS書き込み待ち中にダイアログを閉じると、バックアップだけ完了し譜面は置換しない', async () => {
    let writeGate: ReturnType<typeof createDeferred<void>> | null = null
    let writeStarted: ReturnType<typeof createDeferred<void>> | null = null

    const root = new FakeDirectoryHandle('root', {
      onBeforeWrite: async () => {
        if (writeGate) {
          writeStarted?.resolve()
          await writeGate.promise
        }
      },
    })
    const chartData = useChartData()
    const preAppendNotes = ref<ExtendedNoteData[]>([
      { type: 1, lane: 1, measure: 0, position: 0, split: 4, option: [], end: [] },
    ])
    const backup = useBackup(chartData, {
      storageOptions: {
        getRootDirectory: async () => root as unknown as FileSystemDirectoryHandle,
        locks: createFakeLocks().locks,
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

    // 復元先となる世代（BPM 150）を保存し、その後編集中の譜面を BPM 195 にする。
    chartData.chartObject.value.info.bpm = 150
    await backup.saveBackup()
    chartData.history.run({ label: 'BPM変更' }, () => {
      chartData.chartObject.value.info.bpm = 195
    })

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
          })
          return res
        },
      },
      global: {
        plugins: [createDialogVuetify()],
      },
    })

    open.value = true
    await wrapper.setProps({ open: true })
    await flushDialog()

    // 復元確認画面を開き、「現在の譜面をバックアップして復元」でOPFS書き込みを待機させる。
    ;(document.querySelector('[data-testid="backup-restore-btn"]') as HTMLButtonElement).click()
    await flushDialog()

    writeGate = createDeferred<void>()
    writeStarted = createDeferred<void>()
    ;(document.querySelector('[data-testid="backup-confirm-backup-and-restore"]') as HTMLButtonElement).click()
    await writeStarted.promise

    // 書き込み待ち中にEsc／外側クリック相当でダイアログを閉じる。
    wrapper.getComponent(VDialog).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(open.value).toBe(false)

    // OPFS書き込みが完了しても、譜面と仮配置は置き換わらず、現在の譜面バックアップだけが残る。
    writeGate.resolve()
    writeGate = null
    await flushDialog()

    expect(chartData.chartObject.value.info.bpm).toBe(195)
    expect(preAppendNotes.value).toHaveLength(1)
    expect(backup.snackbarText.value).toContain('復元をキャンセルしました')
    expect(backup.snackbarText.value).toContain('バックアップは完了しています')

    const afterList = await backup.refreshBackupHistory()
    expect(afterList.entries).toHaveLength(2)
  })
})
