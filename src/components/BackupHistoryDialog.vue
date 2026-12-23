<template>
  <v-dialog
    :model-value="open"
    width="860"
    scrollable
    @update:model-value="handleOpenChange"
  >
    <v-card
      v-if="open && pendingRestore"
      rounded="xl"
      prepend-icon="mdi-file-restore"
      title="バックアップからの復元確認"
      data-testid="backup-restore-confirm"
    >
      <template #append>
        <v-btn
          icon="mdi-close"
          variant="text"
          @click="cancelRestoreConfirmation"
        ></v-btn>
      </template>

      <v-divider></v-divider>

      <v-card-text class="d-flex flex-column ga-3">
        <p class="mb-0">
          以下のバックアップ世代で現在の譜面を置き換えますか？
        </p>

        <v-card variant="outlined" rounded="lg" class="pa-3">
          <div class="d-flex flex-wrap align-center ga-2 mb-1">
            <strong>{{ displayFileName(pendingRestore.generation.summary.fileName) }}</strong>
            <v-chip
              v-if="pendingRestore.generation.summary.source === 'legacy'"
              size="x-small"
              color="secondary"
              variant="tonal"
            >
              旧バックアップ
            </v-chip>
            <span class="text-caption text-medium-emphasis">
              {{ formatBackupTimestamp(pendingRestore.generation.summary.savedAt) }}
            </span>
          </div>

          <div class="d-flex flex-wrap ga-2 text-caption">
            <span
              v-for="difficulty in difficultyBadges"
              :key="difficulty.key"
              class="backup-note-count"
            >
              <strong>{{ difficulty.label }}</strong>:
              {{ pendingRestore.generation.summary.noteCounts[difficulty.key] }}
            </span>
          </div>
        </v-card>

        <v-alert
          v-if="pendingRestore.hasUnsavedChangesAtPrepare"
          type="warning"
          variant="tonal"
          density="compact"
          rounded="lg"
        >
          現在の譜面には未保存の変更があります。復元後も操作履歴の「元に戻す」で1回で戻せますが、必要に応じて先に現在の譜面をバックアップできます。
        </v-alert>

        <v-alert
          v-if="pendingRestore.draftNotesCountAtPrepare > 0"
          type="warning"
          variant="tonal"
          density="compact"
          rounded="lg"
        >
          仮配置中のノーツ（{{ pendingRestore.draftNotesCountAtPrepare }}個）があります。復元を確定すると仮配置は破棄されます（仮配置はバックアップ対象外です）。
        </v-alert>

        <v-alert
          v-if="willChangeExportFileName"
          type="info"
          variant="tonal"
          density="compact"
          rounded="lg"
        >
          書き出し名が「{{ currentFileName }}」から「{{ pendingRestore.generation.summary.fileName }}」へ切り替わります（元に戻す／やり直すでも連動します）。
        </v-alert>
      </v-card-text>

      <v-divider></v-divider>

      <v-card-actions class="flex-wrap justify-end ga-2 pa-4">
        <v-btn
          variant="outlined"
          data-testid="backup-confirm-cancel"
          @click="cancelRestoreConfirmation"
        >
          キャンセル
        </v-btn>

        <template v-if="pendingRestore.hasUnsavedChangesAtPrepare">
          <v-btn
            color="warning"
            variant="outlined"
            :disabled="restoring"
            data-testid="backup-confirm-restore-only"
            @click="executeRestore(false)"
          >
            バックアップせず復元
          </v-btn>
          <v-btn
            color="primary"
            variant="flat"
            :loading="restoring"
            :disabled="restoring"
            data-testid="backup-confirm-backup-and-restore"
            @click="executeRestore(true)"
          >
            現在の譜面をバックアップして復元
          </v-btn>
        </template>

        <v-btn
          v-else
          color="primary"
          variant="flat"
          :loading="restoring"
          :disabled="restoring"
          data-testid="backup-confirm-restore-only"
          @click="executeRestore(false)"
        >
          復元する
        </v-btn>
      </v-card-actions>
    </v-card>

    <v-card
      v-else-if="open && pendingDelete"
      rounded="xl"
      prepend-icon="mdi-delete-outline"
      title="バックアップの削除確認"
      data-testid="backup-delete-confirm"
    >
      <template #append>
        <v-btn
          icon="mdi-close"
          variant="text"
          :disabled="deleting"
          @click="pendingDelete = null"
        ></v-btn>
      </template>

      <v-divider></v-divider>

      <v-card-text class="d-flex flex-column ga-3">
        <p class="mb-0">
          以下のバックアップ世代をブラウザ内（OPFS）から削除しますか？この操作は取り消せません。
        </p>

        <v-card variant="outlined" rounded="lg" class="pa-3">
          <div class="d-flex flex-wrap align-center ga-2">
            <strong>{{ displayFileName(pendingDelete.fileName) }}</strong>
            <v-chip
              v-if="pendingDelete.source === 'legacy'"
              size="x-small"
              color="secondary"
              variant="tonal"
            >
              旧バックアップ
            </v-chip>
            <v-chip
              v-if="pendingDelete.status === 'corrupted'"
              size="x-small"
              color="error"
              variant="tonal"
            >
              破損（復元不可）
            </v-chip>
            <span class="text-caption text-medium-emphasis">
              {{ formatBackupTimestamp(pendingDelete.savedAt) }}
            </span>
          </div>
        </v-card>
      </v-card-text>

      <v-divider></v-divider>

      <v-card-actions class="justify-end ga-2 pa-4">
        <v-btn
          variant="outlined"
          :disabled="deleting"
          data-testid="backup-delete-cancel"
          @click="pendingDelete = null"
        >
          キャンセル
        </v-btn>
        <v-btn
          color="error"
          variant="flat"
          :loading="deleting"
          :disabled="deleting"
          data-testid="backup-delete-confirm-btn"
          @click="executeDelete"
        >
          削除する
        </v-btn>
      </v-card-actions>
    </v-card>

    <v-card
      v-else-if="open"
      rounded="xl"
      prepend-icon="mdi-history"
      title="バックアップ履歴"
      data-testid="backup-history-list"
    >
      <template #append>
        <v-btn
          icon="mdi-refresh"
          variant="text"
          title="一覧を再読み込み"
          :disabled="loading || busy"
          data-testid="backup-refresh-btn"
          @click="refresh()"
        ></v-btn>
        <v-btn
          icon="mdi-close"
          variant="text"
          @click="closeDialog"
        ></v-btn>
      </template>

      <v-divider></v-divider>

      <v-card-text class="d-flex flex-column ga-3">
        <v-alert
          v-if="!opfsAvailable"
          type="warning"
          variant="tonal"
          density="compact"
          rounded="lg"
          data-testid="backup-opfs-unavailable"
        >
          このブラウザ環境ではOPFSを利用できないため、新規バックアップは保存できません。通常の「名前をつけて保存」でJSONを書き出してください。
          <span v-if="entries.length > 0">
            残っている旧バックアップの参照・復元・JSON書き出しのみ行えます。
          </span>
        </v-alert>

        <v-alert
          v-if="legacyCorrupted"
          type="warning"
          variant="tonal"
          density="compact"
          rounded="lg"
          data-testid="backup-legacy-corrupted"
        >
          旧バックアップ（localStorage）のデータが破損しているため移行できませんでした。自動削除せずそのまま保持しています。
        </v-alert>

        <v-alert
          v-else-if="legacyMigrationError"
          type="warning"
          variant="tonal"
          density="compact"
          rounded="lg"
          data-testid="backup-legacy-migration-error"
        >
          旧バックアップの移行に失敗しました：{{ legacyMigrationError }}（残っている旧バックアップは一覧から読み取り専用で復元・JSON書き出しできます）
        </v-alert>

        <v-alert
          type="info"
          variant="tonal"
          density="compact"
          rounded="lg"
        >
          Ctrl+S（Cmd+S）で保存した履歴を新しい順に表示しています（最新50件まで保存されます。破損した履歴は自動では消えません）。バックアップはこのブラウザ内に保存されるため、サイトデータを削除すると消えます。
        </v-alert>

        <div v-if="loading" class="py-6 text-center text-medium-emphasis">
          バックアップ履歴を読み込んでいます…
        </div>

        <div
          v-else-if="entries.length === 0"
          class="py-6 text-center text-medium-emphasis"
          data-testid="backup-empty"
        >
          保存されたバックアップはありません。Ctrl+S（Cmd+S）で現在の譜面をバックアップできます。
        </div>

        <v-list v-else lines="three" class="pa-0">
          <template v-for="(entry, index) in entries" :key="`${entry.source}:${entry.id}:${index}`">
            <v-list-item
              class="px-2 py-2"
              data-testid="backup-entry"
              :data-backup-id="entry.id"
              :data-backup-status="entry.status"
            >
              <div class="d-flex flex-column flex-sm-row justify-space-between align-sm-center ga-2">
                <div class="flex-grow-1">
                  <div class="d-flex flex-wrap align-center ga-2 mb-1">
                    <strong class="backup-entry-filename">{{ displayFileName(entry.fileName) }}</strong>
                    <v-chip
                      v-if="entry.source === 'legacy'"
                      size="x-small"
                      color="secondary"
                      variant="tonal"
                    >
                      旧バックアップ
                    </v-chip>
                    <v-chip
                      v-if="entry.status === 'corrupted'"
                      size="x-small"
                      color="error"
                      variant="tonal"
                    >
                      破損（復元不可）
                    </v-chip>
                    <span class="text-caption text-medium-emphasis">
                      {{ formatBackupTimestamp(entry.savedAt) }}
                    </span>
                  </div>

                  <div
                    v-if="entry.status === 'valid'"
                    class="d-flex flex-wrap ga-2 text-caption"
                  >
                    <span
                      v-for="difficulty in difficultyBadges"
                      :key="difficulty.key"
                      class="backup-note-count"
                    >
                      <strong>{{ difficulty.label }}</strong>: {{ entry.noteCounts[difficulty.key] }}
                    </span>
                  </div>

                  <div v-else class="text-caption text-error">
                    {{ entry.reason }}
                  </div>
                </div>

                <div class="d-flex flex-wrap align-center ga-1">
                  <v-btn
                    v-if="entry.status === 'valid'"
                    size="small"
                    color="primary"
                    variant="outlined"
                    prepend-icon="mdi-file-restore"
                    :disabled="busy"
                    data-testid="backup-restore-btn"
                    @click="handleSelectRestore(entry)"
                  >
                    復元
                  </v-btn>

                  <v-btn
                    v-if="entry.status === 'valid'"
                    size="small"
                    color="success"
                    variant="outlined"
                    prepend-icon="mdi-download"
                    :disabled="busy"
                    data-testid="backup-export-btn"
                    @click="handleExportJson(entry)"
                  >
                    JSON書き出し
                  </v-btn>

                  <v-btn
                    v-if="!entry.readOnlyLegacy"
                    size="small"
                    color="error"
                    variant="text"
                    prepend-icon="mdi-delete-outline"
                    :disabled="busy"
                    data-testid="backup-delete-btn"
                    @click="pendingDelete = entry"
                  >
                    削除
                  </v-btn>
                </div>
              </div>
            </v-list-item>

            <v-divider v-if="index < entries.length - 1"></v-divider>
          </template>
        </v-list>
      </v-card-text>

      <v-divider></v-divider>

      <v-card-actions class="justify-end pa-3">
        <v-btn variant="text" @click="closeDialog">閉じる</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { BackupListEntry, DeleteBackupResult } from '../composables/backupStorage'
import type {
  ConfirmRestoreResult,
  PreparedBackupRestore,
  PrepareRestoreResult,
} from '../composables/useBackup'
import type { DifficultyString } from '../types'

/** 進行中の復元適用を中断するためのキャンセル制御。 */
interface RestoreCancellation {
  cancelled: boolean
}

/** 履歴一覧の各難易度ノーツ数表示に使うラベル定義。 */
const difficultyBadges: { key: DifficultyString; label: string }[] = [
  { key: 'raku', label: 'RAKU' },
  { key: 'easy', label: 'EASY' },
  { key: 'normal', label: 'NORMAL' },
  { key: 'hard', label: 'HARD' },
  { key: 'extra', label: 'EXTRA' },
]

const props = defineProps<{
  open: boolean
  entries: BackupListEntry[]
  loading: boolean
  restoring: boolean
  deleting: boolean
  opfsAvailable: boolean
  legacyCorrupted: boolean
  legacyMigrationError: string | null
  currentFileName: string
  prepareRestore: (entry: BackupListEntry) => Promise<PrepareRestoreResult>
  confirmRestore: (
    prepared: PreparedBackupRestore,
    options: { backupCurrent: boolean; isCancelled?: () => boolean },
  ) => Promise<ConfirmRestoreResult>
  exportJson: (entry: BackupListEntry) => Promise<boolean>
  deleteEntry: (entry: BackupListEntry) => Promise<DeleteBackupResult>
  refresh: () => Promise<unknown>
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
}>()

/** 読み込み・検証が完了し、ユーザーの最終確認を待っている復元候補。 */
const pendingRestore = ref<PreparedBackupRestore | null>(null)

/** 削除確認ダイアログで選択中の世代。 */
const pendingDelete = ref<BackupListEntry | null>(null)

/** 検証または書き出しの非同期処理中かどうか。 */
const working = ref(false)

/** 開閉ごとにインクリメントし、閉じた後に完了した非同期読み込み結果の反映を防ぐ。 */
let dialogSessionId = 0

/** 進行中の復元適用をキャンセルするための制御オブジェクト。 */
let activeRestoreCancellation: RestoreCancellation | null = null

/** いずれかの非同期処理が進行中の間は二重実行を抑止する。 */
const busy = computed(() => working.value || props.restoring || props.deleting)

/** 復元によって現在の書き出し名が別ファイル名へ切り替わるかどうか。 */
const willChangeExportFileName = computed(() => {
  const targetName = pendingRestore.value?.generation.summary.fileName

  return Boolean(targetName && targetName !== props.currentFileName)
})

/** 進行中の復元処理があればキャンセル印を付け、バックアップ完了後の譜面置換を中止させる。 */
function cancelActiveRestore(): void {
  if (activeRestoreCancellation) {
    activeRestoreCancellation.cancelled = true
    activeRestoreCancellation = null
  }
}

/** ダイアログを開いたときに古い確認状態を消して最新の履歴を読み直す。 */
watch(
  () => props.open,
  (isOpen) => {
    dialogSessionId++
    cancelActiveRestore()
    pendingRestore.value = null
    pendingDelete.value = null

    if (isOpen) {
      void props.refresh()
    }
  },
)

onBeforeUnmount(() => {
  dialogSessionId++
  cancelActiveRestore()
})

/** ファイル名が不明な世代（旧バックアップ等）を表示用文字列へ整える。 */
function displayFileName(fileName: string | null): string {
  return fileName ?? 'ファイル名不明'
}

/** ISO日時文字列をローカル時刻の見やすい形式へ変換する。不明時は明示ラベルを返す。 */
function formatBackupTimestamp(savedAt: string | null): string {
  if (!savedAt) {
    return '日時不明'
  }

  const date = new Date(savedAt)

  if (Number.isNaN(date.getTime())) {
    return '日時不明'
  }

  const pad = (value: number) => String(value).padStart(2, '0')
  const year = date.getFullYear()
  const month = pad(date.getMonth() + 1)
  const day = pad(date.getDate())
  const hours = pad(date.getHours())
  const minutes = pad(date.getMinutes())
  const seconds = pad(date.getSeconds())

  return `${year}/${month}/${day} ${hours}:${minutes}:${seconds}`
}

/** ダイアログ開閉の更新を受け取り、閉じるときは進行中の復元適用と未確定の確認状態を中止・破棄する。 */
function handleOpenChange(nextOpen: boolean): void {
  if (!nextOpen) {
    dialogSessionId++
    cancelActiveRestore()
    pendingRestore.value = null
    pendingDelete.value = null
  }

  emit('update:open', nextOpen)
}

/** ダイアログを明示的に閉じる。 */
function closeDialog(): void {
  handleOpenChange(false)
}

/** 復元確認または進行中の復元適用をキャンセルして履歴一覧へ戻る。 */
function cancelRestoreConfirmation(): void {
  cancelActiveRestore()
  pendingRestore.value = null
}

/** 選択した世代を読み込み・検証してから置換確認画面へ進める。 */
async function handleSelectRestore(entry: BackupListEntry): Promise<void> {
  if (busy.value) {
    return
  }

  const session = dialogSessionId
  working.value = true

  try {
    const result = await props.prepareRestore(entry)

    if (session !== dialogSessionId || !props.open) {
      return
    }

    if (result.status === 'ready') {
      pendingRestore.value = result.prepared
    } else {
      await props.refresh()
    }
  } finally {
    working.value = false
  }
}

/**
 * 確認済みの復元を実行する。
 * 待機中にダイアログが閉じられた・キャンセルされた場合は、バックアップ書き込みだけ完了させて譜面置換は中止する。
 */
async function executeRestore(backupCurrent: boolean): Promise<void> {
  const prepared = pendingRestore.value

  if (!prepared || busy.value) {
    return
  }

  const session = dialogSessionId
  const cancellation: RestoreCancellation = { cancelled: false }
  activeRestoreCancellation = cancellation

  try {
    const result = await props.confirmRestore(prepared, {
      backupCurrent,
      isCancelled: () => cancellation.cancelled,
    })

    if (activeRestoreCancellation === cancellation) {
      activeRestoreCancellation = null
    }

    if (cancellation.cancelled || session !== dialogSessionId || !props.open) {
      return
    }

    if (result.status === 'restored') {
      pendingRestore.value = null
      emit('update:open', false)
      return
    }

    // 古い確認状態のまま再実行できないよう破棄し、最新の履歴を再取得する。
    pendingRestore.value = null
    await props.refresh()
  } finally {
    if (activeRestoreCancellation === cancellation) {
      activeRestoreCancellation = null
    }
  }
}

/** 選択した世代を編集画面へ適用せず通常の譜面JSONとして書き出す。 */
async function handleExportJson(entry: BackupListEntry): Promise<void> {
  if (busy.value) {
    return
  }

  const session = dialogSessionId
  working.value = true

  try {
    const exported = await props.exportJson(entry)

    if (!exported && session === dialogSessionId && props.open) {
      await props.refresh()
    }
  } finally {
    working.value = false
  }
}

/** 削除確認済みの世代をOPFSから削除する。 */
async function executeDelete(): Promise<void> {
  const target = pendingDelete.value

  if (!target || busy.value) {
    return
  }

  await props.deleteEntry(target)
  pendingDelete.value = null
}
</script>

<style scoped>
.backup-entry-filename {
  word-break: break-all;
}

.backup-note-count {
  white-space: nowrap;
}
</style>
