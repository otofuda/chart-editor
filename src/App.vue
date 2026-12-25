<template>
  <v-app
    id="app"
    :class="{
      'layout-stacked': layout === 'stacked',
      'layout-narrow-side': layout === 'side-by-side' && narrow
    }"
  >
    <div class="editor-layout">
      <!-- 狭い画面で左右分割を選んだ場合は、この領域全体を横スクロールする。 -->
      <div class="editor-canvas">
        <!-- 譜面は、画面幅と手動選択から決まるレイアウトで表示する。 -->
        <Preview
          ref="previewRef"
          :layout="layout"
          :contained="contained"
          controlsTarget="#preview-controls"
          :currentChart="currentChart"
          :currentDifficulty="currentDifficulty"
          :infoObject="chartInfo"
          :measureData="measureData"
          :audioVolume="audioVolume"
          :previewAudio="previewAudio"
          :appendNote="getAppendNote"
          :preAppendNotes="preAppendNotes"
          :isShowDetail="isShowDetail"
          :isCaptureMode="isCaptureMode"
          :isPreviewMode="isPreviewMode"
          :isImageMode="isImageMode"
          :placementSplit="appendNote.split"
          :beatHeight="beatHeight"
        />

        <!-- 編集用の操作パネル。上下分割では譜面と独立してスクロールする。 -->
        <v-container fluid class="panel">
          <!-- Previewの再生コントロールを、状態を保ったまま受け入れる移動先。 -->
          <div id="preview-controls"></div>

          <img
            src="https://otofuda.github.io/chart-editor/logo.png"
            alt="Otofuda Chart Editor V2"
            class="logo"
          />

          <h3>譜面ファイル</h3>

          <v-row>
            <v-file-input
              accept=".json, application/json"
              label="ファイルを選択"
              hide-details
              variant="outlined"
              density="compact"
              prepend-icon="mdi-folder"
              :model-value="loadedFile"
              :clearable="false"
              @update:model-value="readFile"
              @change="resetChartFileInput"
              @cancel="cancelRead"
            ></v-file-input>
            <v-col>
              <v-select
                :items="difficulties"
                label="難易度"
                v-model="currentDifficulty"
                align="left"
                hide-details
                variant="outlined"
                density="compact"
                :menu-props="{}"
              ></v-select>
            </v-col>
          </v-row>

          <div
            v-if="hasCustomFileName"
            class="text-caption text-medium-emphasis mb-2"
            data-testid="export-file-name"
          >
            現在の書き出し名：{{ fileName }}
          </div>

          <v-btn-group density="compact" class="difficulty-select">
            <v-btn size="small" theme="dark" color="blue" @click="currentDifficulty = 'raku'">
              RAKU
            </v-btn>
            <v-btn size="small" theme="dark" color="green" @click="currentDifficulty = 'easy'">
              EASY
            </v-btn>
            <v-btn size="small" theme="dark" color="orange" @click="currentDifficulty = 'normal'">
              NORMAL
            </v-btn>
            <v-btn size="small" theme="dark" color="#ff0984" @click="currentDifficulty = 'hard'">
              HARD
            </v-btn>
            <v-btn size="small" theme="dark" color="purple" @click="currentDifficulty = 'extra'">
              EXTRA
            </v-btn>
          </v-btn-group>

          <HistoryControls
            v-model:open="dialog.history"
            :history="history"
            @undo="undo"
            @redo="redo"
            @update:open="handleHistoryVisibility"
          />

          <h3>ノートの挿入（仮配置：{{ preAppendNotes.length }}個）</h3>

          <v-checkbox
            v-model="isAppendMode"
            label="ノート挿入モード"
            :title="shortcutTitle('toggleAppendMode')"
            density="compact"
            hide-details
            class="mb-2"
          />

          <v-card
            v-show="isAppendMode"
            class="append-card pa-4"
            rounded="0"
            data-editor-placement
          >
            <v-row align="center" justify="space-between">
              <v-checkbox
                v-model="isAutoFollow"
                label="編集小節を自動追従"
                class="mt-0"
                hide-details
                density="compact"
              ></v-checkbox>
              <div class="append-actions d-flex justify-end ga-2 ml-auto">
                <v-btn
                  v-if="canGenerateNotes(appendNote.type)"
                  color="primary"
                  size="small"
                  variant="outlined"
                  append-icon="mdi-auto-fix"
                  @click="dialog.generator = true"
                >
                  ノーツジェネレーター
                </v-btn>
                <v-btn
                  color="orange"
                  size="small"
                  variant="outlined"
                  append-icon="mdi-plus-circle-outline"
                  @click="appendSimultaneously(appendNote)"
                >
                  このノートのみを全難易度に同時挿入
                </v-btn>
              </div>
            </v-row>
            <v-row>
              <!-- 種別を代入する前に変更元を参照し、フリック間で入力済みのoptionを引き継ぐ。 -->
              <v-col cols="12" sm="3">
                <v-select
                  :items="noteTypes"
                  hide-details
                  label="ノート種別"
                  @update:model-value="changeAppendNoteType"
                  :model-value="appendNote.type"
                  variant="outlined"
                  density="compact"
                >
                </v-select>
              </v-col>
              <!-- Measure -->
              <v-col cols="12" sm="3">
                <v-text-field
                  v-model.number="appendNote.measure"
                  label="measure"
                  variant="outlined"
                  density="compact"
                  hide-details
                  type="number"
                  min="0"
                ></v-text-field>
              </v-col>
              <!-- Position -->
              <v-col cols="12" sm="3">
                <v-text-field
                  v-model.number="appendNote.position"
                  label="position"
                  variant="outlined"
                  density="compact"
                  hide-details
                  min="0"
                  :max="appendNote.split - 1"
                  bg-color="editor-highlight"
                  @keydown.enter="handlePositionEnter($event, () => placeNotes(appendNote))"
                  @keydown.left="appendNoteToLeft"
                  @keydown.right="appendNoteToRight"
                  @keydown.up="appendNoteToUp"
                  @keydown.down="appendNoteToDown"
                ></v-text-field>
              </v-col>
              <!-- Split -->
              <v-col cols="12" sm="3">
                <v-combobox
                  v-model.number="appendNote.split"
                  :items="[4, 8, 16, 32, 12, 24, 48]"
                  label="split"
                  variant="outlined"
                  hide-details
                  density="compact"
                  :menu-props="{}"
                ></v-combobox>
              </v-col>
            </v-row>

            <FxFields v-if="appendNote.type === 88" :note="appendNote" draft />

            <!-- オプション入力欄(汎用) -->
            <div
              v-for="(opt, i) in noteOptionsForAppendNote"
              :key="`option_${i}`"
              class="my-4"
            >
              <v-text-field
                v-model="appendNote.option[i]"
                hide-details
                :label="opt.label"
                :type="opt.type"
                append-outer-icon="mdi-help"
                variant="outlined"
                density="compact"
                @click:append-outer="
                  showSnackbar(`${opt.label}の説明：${opt.desc}`)
                "
              ></v-text-field>
            </div>

            <!-- Type94 テクスチャ選択 -->
            <v-menu
              v-if="appendNote.type === 94"
              v-model="dialog.texture"
              :close-on-content-click="false"
              max-width="600"
              offset-overflow
            >
              <template v-slot:activator="{ props }">
                <v-btn color="indigo" variant="outlined" v-bind="props">
                  テクスチャをデータベースから探す
                </v-btn>
              </template>

              <v-card rounded="lg">
                <v-tabs v-model="textureCurrentTab" show-arrows color="primary">
                  <v-tab v-for="tabName in textureTabs" :key="tabName">
                    {{ tabName }}
                  </v-tab>
                </v-tabs>

                <v-window v-model="textureCurrentTab">
                  <v-window-item
                    v-for="tabName in textureTabs"
                    :key="tabName"
                    class="px-2"
                  >
                    <v-row>
                      <v-col
                        v-for="texture in texturePayload.contents.filter(tx =>
                          tx.tab.includes(tabName)
                        )"
                        :key="texture.id"
                        cols="12"
                        sm="6"
                        md="4"
                      >
                        <v-card rounded="lg" class="texture-card" elevation="2">
                          <v-img
                            :src="
                              texture.url.startsWith('texture')
                              ? `https://db.otofuda.com/${texture.url}`
                              : texture.url
                            "
                            height="100px"
                          >
                            <span class="texture-card__name">
                              {{ texture.name }}
                            </span>
                          </v-img>

                          <v-card-actions class="justify-end pa-0">
                            <v-btn
                              small
                              variant="text"
                              color="primary"
                              @click="setTexture(texture)"
                            >
                              これにする
                            </v-btn>
                          </v-card-actions>
                        </v-card>
                      </v-col>
                    </v-row>
                  </v-window-item>
                </v-window>
              </v-card>
            </v-menu>

            <!-- Type96 カラーピッカー -->
            <v-row v-if="appendNote.type === 96" class="pl-2">
              <v-color-picker
                v-model="appendNoteColorOption"
                :swatches="colorSwatches"
                show-swatches
                elevation="2"
                class="mr-4 mb-2"
                hide-inputs
              ></v-color-picker>
              <div>
                <div><strong>特殊な色を設定</strong></div>
                <v-btn
                  variant="outlined"
                  color="primary"
                  @click="appendNote.option = ['-1', '-1', '-1']"
                  class="my-2"
                >
                  青赤(default)に戻す
                </v-btn>
                <p><code>['-1', '-1', '-1']</code> を設定します</p>
              </div>
            </v-row>

            <v-row>
              <v-radio-group
                v-model="appendNote.lane"
                inline
                :max-width="240"
                hide-details
                prepend-icon="mdi-view-column-outline"
                :disabled="isLanelessNote(appendNote)"
              >
                <v-radio v-for="n in 5" :key="n" :value="n"></v-radio>
              </v-radio-group>
              <v-spacer></v-spacer>
              <div>
                <v-btn
                  class="ml-1"
                  color="green"
                  :title="shortcutTitle('placeNotes')"
                  @click="placeNotes(appendNote)"
                >
                  ノートを仮配置
                  <v-icon right>mdi-keyboard-return</v-icon>
                </v-btn>
                <v-badge
                  overlap
                  color="orange darken-4"
                  :model-value="preAppendNotes.length > 0"
                  :content="preAppendNotes.length"
                >
                  <v-btn
                    class="ml-4"
                    color="orange"
                    theme="dark"
                    append-icon="mdi-plus-circle-outline"
                    :title="shortcutTitle('appendNotes')"
                    @click="appendNotes(...preAppendNotes)"
                  >
                    挿入する
                  </v-btn>
                </v-badge>
              </div>
            </v-row>

            <div
              class="my-4"
              v-show="appendNote.type === 2 || (appendNote.type == 90 && Number(appendNote.option[0]) === 2)"
            >
              <v-row align="center" justify="space-between">
                <h4>ロングノーツ編集</h4>
                <v-btn
                  color="green"
                  prepend-icon="mdi-plus-circle-outline"
                  @click="addEndToAppendNote"
                >
                  終点を追加
                </v-btn>
              </v-row>

              <EndForm
                v-for="(end, i) in appendNote.end"
                :key="`append_end_${i}`"
                :end="end"
                :parent="appendNote"
                :index="i"
                :max-measure="maxMeasure"
                @delete-end="deleteEndOfAppendNote"
                @shift-lane="shiftAppendLongLane"
                @shift-position="shiftAppendLongPosition"
                @place-notes="placeNotes(appendNote)"
              >
              </EndForm>

              <v-alert
                v-if="appendNote.end.length === 0"
                class="mt-2"
                density="compact"
                type="warning"
                rounded="lg"
              >
                終点が1つもありません
              </v-alert>
            </div>
          </v-card>

          <h3>プレビュー領域の設定</h3>

          <h5>現在のハイスピードの速度値:{{ (musicBpm * beatHeight) / 100 }}</h5>

          <v-slider
            v-model="beatHeight"
            :thumb-size="24"
            color="primary"
            thumb-label="always"
            min="20"
            max="300"
            append-icon="mdi-magnify-plus-outline"
            prepend-icon="mdi-magnify-minus-outline"
            @click:append="zoomIn"
            @click:prepend="zoomOut"
            step="10"
            hide-details
          ></v-slider>

          <v-row align="center">
            <v-col cols="12" sm="6">
              <v-file-input
                accept="audio/*"
                label="楽曲ファイル選択"
                variant="outlined"
                density="compact"
                prepend-icon="mdi-music"
                @update:model-value="readAudioFile"
                hide-details
              ></v-file-input>
            </v-col>
            <v-col cols="12" sm="6">
              <v-slider
                v-model="audioVolume"
                :thumb-size="24"
                color="primary"
                thumb-label="hover"
                min="0"
                max="100"
                prepend-icon="mdi-volume-high"
                step="5"
                hide-details
              ></v-slider>
            </v-col>
          </v-row>

          <v-row align="center" class="mb-4">
            <v-text-field
              v-model.number="scrollTo"
              suffix="小節へ"
              variant="outlined"
              density="compact"
              hide-details
            ></v-text-field>
            <v-btn
              prepend-icon="mdi-arrow-right"
              color="primary"
              @click="scrollToMeasure(scrollTo)"
            >
              遷移
            </v-btn>
          </v-row>

          <h3>プレビュー表示モード</h3>

          <v-row class="my-0">
            <v-checkbox
              prepend-icon="mdi-format-align-justify"
              v-model="isShowDetail"
              label="ノーツ詳細を表示"
              hide-details
              density="compact"
            ></v-checkbox>
          </v-row>
          <v-row class="my-0">
            <v-checkbox
              prepend-icon="mdi-camera"
              :disabled="!isShowDetail"
              v-model="isCaptureMode"
              label="キャプチャ用モード"
              hide-details
              density="compact"
            ></v-checkbox>
          </v-row>
          <v-row class="my-0">
            <v-checkbox
              prepend-icon="mdi-play-circle-outline"
              :disabled="!isShowDetail || !isCaptureMode || isImageMode"
              v-model="isPreviewMode"
              label="譜面プレビュー用"
              hide-details
              density="compact"
            ></v-checkbox>
          </v-row>
          <v-row class="my-0">
            <v-checkbox
              prepend-icon="mdi-image"
              :disabled="!isShowDetail || !isCaptureMode || isPreviewMode"
              v-model="isImageMode"
              label="譜面画像生成用"
              hide-details
              density="compact"
            ></v-checkbox>
          </v-row>
          <v-row class="my-0">
            <v-checkbox
              prepend-icon="mdi-stop-circle"
              v-model="isSimulateStop"
              label="譜面停止をシミュレート"
              density="compact"
            ></v-checkbox>
          </v-row>

          <h3>選択ノーツ（選択中：{{ selectionNumber }}個）</h3>

          <v-row align="center" class="py-2">
            <v-btn
              data-testid="select-all"
              color="primary"
              variant="outlined"
              prepend-icon="mdi-select-all"
              :title="shortcutTitle('selectAll')"
              @click="selectionAll"
            >
              すべて選択
            </v-btn>

            <v-btn
              color="primary"
              variant="outlined"
              prepend-icon="mdi-checkbox-marked-circle-outline"
              @click="dialog.batchcheck = true"
            >
              ノーツの一括選択
            </v-btn>

            <v-btn
              color="warning"
              variant="outlined"
              prepend-icon="mdi-select-off"
              :title="shortcutTitle('clearSelection')"
              @click="selectionClear"
            >
              すべて選択解除
            </v-btn>

            <v-dialog v-model="dialog.selectionDelete" width="500">
              <template v-slot:activator="{ props }">
                <v-btn
                  color="error"
                  variant="outlined"
                  prepend-icon="mdi-delete-forever"
                  :title="shortcutTitle('deleteSelection')"
                  :disabled="selectionNumber === 0"
                  @click="openSelectionDelete"
                  v-bind="props"
                >
                  選択ノーツを削除
                </v-btn>
              </template>
              <v-card>
                <v-card-title class="headline">確認</v-card-title>
                <v-card-text>
                  本当に選択したノーツ{{ selectionNumber }}個をすべて削除しますか？
                </v-card-text>
                <v-divider></v-divider>
                <v-card-actions>
                  <v-spacer></v-spacer>
                  <v-btn
                    color="primary"
                    variant="outlined"
                    @click="dialog.selectionDelete = false"
                  >
                    キャンセル
                  </v-btn>
                  <v-btn color="error" variant="outlined" @click="selectionDelete">
                    削除する
                  </v-btn>
                </v-card-actions>
              </v-card>
            </v-dialog>

            <v-btn
              color="primary"
              variant="outlined"
              prepend-icon="mdi-auto-fix"
              @click="dialog.checked = true"
            >
              ノーツの一括操作
            </v-btn>
          </v-row>

          <h3>譜面情報</h3>

          <v-row align="center">
            <v-col>
              <v-text-field
                v-model.number="chartObject.info.offset"
                v-history-field="infoField('オフセットを変更')"
                label="オフセット"
                required
                variant="outlined"
                density="compact"
                hide-details
              ></v-text-field>
            </v-col>
            <v-col>
              <v-text-field
                v-model.number="chartObject.info.bpm"
                v-history-field="infoField('BPMを変更')"
                label="BPM"
                required
                variant="outlined"
                density="compact"
                hide-details
              ></v-text-field>
            </v-col>
            <v-col>
              <v-text-field
                v-model.number="chartObject.info.beat"
                v-history-field="infoField('拍子を変更')"
                label="拍子"
                required
                variant="outlined"
                density="compact"
                hide-details
              ></v-text-field>
            </v-col>
            <v-col>
              <v-text-field
                v-model.number="chartObject.info.version"
                label="譜面ver"
                variant="outlined"
                density="compact"
                disabled
                hide-details
              ></v-text-field>
            </v-col>
          </v-row>

          <v-row>
            <v-btn
              color="primary"
              @click="dialog.help = true"
              :title="shortcutTitle('help')"
              variant="outlined"
              prepend-icon="mdi-help-circle"
            >
              使い方
            </v-btn>
            <v-btn
              color="primary"
              @click="toggleMessageLog"
              variant="outlined"
              prepend-icon="mdi-message-outline"
            >
              メッセージログ
            </v-btn>
            <v-btn
              color="primary"
              @click="analyze"
              variant="outlined"
              prepend-icon="mdi-chart-timeline-variant"
            >
              譜面分析
            </v-btn>
            <ThemeToggle />
            <!-- ダークモードの隣で、自動判定と手動のレイアウト指定を切り替える。 -->
            <v-btn-group
              class="layout-switch"
              rounded="lg"
              divided
              density="compact"
              role="group"
              aria-label="レイアウト"
            >
              <!-- 共通の角丸設定を上書きし、グループの両端だけを丸める。 -->
              <v-btn
                v-for="option in layoutOptions"
                :key="option.value"
                :aria-pressed="preference === option.value"
                :variant="preference === option.value ? 'flat' : 'outlined'"
                :prepend-icon="option.icon"
                color="primary"
                size="small"
                rounded
                @click="preference = option.value"
              >
                {{ option.label }}
              </v-btn>
            </v-btn-group>
          </v-row>
          <v-row>
            <v-btn
              color="success"
              @click="saveFile"
              variant="outlined"
              prepend-icon="mdi-content-save"
            >
              名前をつけて保存
            </v-btn>
            <v-btn
              color="success"
              @click="restoreBackup"
              variant="outlined"
              prepend-icon="mdi-file-restore"
            >
              復元
            </v-btn>
          </v-row>

          <v-card
            v-if="dialog.logs"
            class="mx-auto message-log"
            elevation="2"
            rounded="lg"
            title="メッセージログ"
          >
            <template #prepend>
              <v-btn icon="mdi-close" variant="text" @click="dialog.logs = false" />
            </template>

            <v-list subheader>
              <v-list-item v-for="item in logs.slice().reverse()" :key="item.date.getTime()">
                <p class="mb-2 d-flex">
                  <v-chip class="flex-shrink-0 mr-2" label>
                    {{ item.type }}
                  </v-chip>
                  {{ item.message }}
                </p>
                <v-list-item-subtitle>
                  {{ item.date.toLocaleString("ja-JP") }}
                </v-list-item-subtitle>
              </v-list-item>
            </v-list>
          </v-card>
        </v-container>
      </div>
    </div>

    <v-dialog v-model="dialog.generator" width="1080" scrollable aria-label="ノーツジェネレーター">
      <NoteGeneratorDialog
        v-if="dialog.generator"
        :note="appendNote"
        @close="dialog.generator = false"
      />
    </v-dialog>

    <v-dialog v-model="dialog.help" width="800" scrollable>
      <v-card rounded="xl" title="エディタの使い方" prepend-icon="mdi-help-circle">
        <template #append>
          <v-btn icon="mdi-close" variant="text" @click="dialog.help = false" />
        </template>
        <v-divider></v-divider>
        <v-card-text style="max-height: 70vh; overflow-y: auto;">
          <div v-html="renderedUsage" class="usage-content"></div>
        </v-card-text>
      </v-card>
    </v-dialog>

    <v-dialog v-model="dialog.analyzer" width="800" scrollable>
      <v-card
        rounded="xl"
        prepend-icon="mdi-chart-timeline-variant"
        :title="`譜面分析 (${currentDifficulty})`"
      >
        <v-divider></v-divider>
        <v-card-text>
          ノーツ数：{{ analysisData.notesCount }}
          <br />
          オブジェクト数：{{ currentChart.length }}
          <br />
          平均密度：{{
            (analysisData.notesCount / (measureData.at(-1)?.measureReachTime ?? 1)) *
              1000
          }}Notes / 秒
          <v-divider></v-divider>
          <DensityGraph
            v-if="dialog.analyzer"
            :trend-values="analysisData.trendValues"
            :otofuda-notes="analysisData.otofudaNotes"
            @jump="handleJumpToMeasure"
          />
          <v-table>
            <thead>
              <tr>
                <th class="text-left">
                  種類別ノーツ数
                </th>
                <th class="text-left">
                  数
                </th>
                <th class="text-left">
                  割合
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="type in noteTypes" :key="`note_count_${type.value}`">
                <td>{{ type.title }}</td>
                <td>{{ analysisData.typeCount[type.value] }}</td>
                <td>
                  {{
                    [1, 2, 3, 4, 5, 6, 7].includes(type.value)
                      ? analysisData.notesCount === 0 ? '0％' : `${Math.floor(
                          (analysisData.typeCount[type.value] /
                            analysisData.notesCount) *
                            10000
                        ) / 100}％`
                      : "－"
                  }}
                </td>
              </tr>
            </tbody>
          </v-table>
          <NoteTypePie :type-count="analysisData.typeCount" />
        </v-card-text>
      </v-card>
    </v-dialog>

    <v-dialog v-model="dialog.checked" width="800">
      <v-card rounded="xl" prepend-icon="mdi-auto-fix" title="選択ノーツへの一括操作">
        <template #append>
          <v-btn
            icon="mdi-close"
            variant="text"
            @click="dialog.checked = false"
          />
        </template>
        <v-divider></v-divider>
        <v-card-text>
          <v-btn
            color="primary"
            prepend-icon="mdi-flip-horizontal"
            :disabled="selectionNumber === 0"
            @click="selectionMirror"
          >
            左右反転
          </v-btn>
        </v-card-text>
        <v-divider></v-divider>
        <v-card-text>
          <strong>
            種別の変更
          </strong>
          <p>
            選択したノーツ(ロングノーツと音札ノーツを除く)を特定の種別に一括で変更します。
          </p>
          <v-row align="center" class="mx-1">
            <v-text-field
              type="number"
              v-model.number="selectionTypeTo"
              min="1"
              max="99"
              prefix="Type："
              variant="outlined"
              density="compact"
              hide-details
            ></v-text-field>
            <v-btn
              prepend-icon="mdi-auto-fix"
              color="primary"
              @click="selectionChangeType(selectionTypeTo)"
            >
              選択ノーツを全て種別変更
            </v-btn>
          </v-row>
        </v-card-text>
        <v-divider></v-divider>
        <!-- 同じtype、または上下左右フリックの共通optionを一括変更する。 -->
        <v-card-text data-testid="selection-options">
          <strong>
            オプションの変更
          </strong>

          <p>
            同じtypeのノーツ、または上下左右のフリックを1つ以上選択すると、チェックした項目だけを一括変更できます。
            チェックした項目が空欄の場合は値を消去します。保存時は既存の規則で省略・既定値補完されます。
            ロングノーツは始点のオプションのみ変更します。
          </p>

          <!-- 実行できない場合は、選択条件に応じた理由を表示する。 -->
          <v-alert
            v-if="selectionOptionsDisabledReason"
            type="info"
            variant="tonal"
            density="compact"
            class="my-2"
          >
            {{ selectionOptionsDisabledReason }}
          </v-alert>

          <v-row
            v-for="(opt, i) in selectionOptionDefinitions"
            :key="`selection_option_${i}`"
            align="center"
            class="mx-1"
          >
            <v-col
              cols="12"
              sm="4"
            >
              <v-checkbox
                v-model="selectionOptionFields[i].checked"
                :label="`${opt.label}を変更`"
                density="compact"
                hide-details
              />
            </v-col>

            <v-col
              cols="12"
              sm="8"
            >
              <!-- 混在値は空欄で表示し、チェック前の入力を無効にする。 -->
              <v-text-field
                v-model="selectionOptionFields[i].value"
                :label="opt.label"
                :type="opt.type === 'number' ? 'number' : 'text'"
                :disabled="!selectionOptionFields[i].checked"
                :placeholder="selectionOptionFields[i].mixed ? '値が混在' : undefined"
                :hint="[
                  selectionOptionFields[i].mixed ? '値が混在' : '',
                  opt.desc,
                ].filter(Boolean).join('｜')"
                persistent-hint
                variant="outlined"
                density="compact"
              />
            </v-col>
          </v-row>

          <v-btn
            prepend-icon="mdi-auto-fix"
            color="primary"
            class="mt-2"
            :disabled="
              Boolean(selectionOptionsDisabledReason) ||
              !selectionOptionFields.some(field => field.checked)
            "
            @click="applySelectionOptions"
          >
            選択ノーツのオプションを変更
          </v-btn>
        </v-card-text>
        <v-divider></v-divider>
        <v-card-text>
          <strong>
            レーンの変更
          </strong>
          <p>
            選択したノーツ(ロングノーツと音札ノーツを除く)を特定のレーンに一括で移動します。(選択範囲、または対象レーンに対して)同時押しを含む範囲に対して実行すると重複が発生します。
          </p>
          <v-row align="center" class="mx-1">
            <v-text-field
              type="number"
              v-model.number="selectionLaneTo"
              min="1"
              max="5"
              prefix="Lane："
              variant="outlined"
              density="compact"
              hide-details
            ></v-text-field>
            <v-btn
              prepend-icon="mdi-auto-fix"
              color="primary"
              @click="selectionChangeLane(selectionLaneTo)"
            >
              選択ノーツを全てレーン移動
            </v-btn>
          </v-row>
        </v-card-text>
        <v-card-text>
          <strong>
            レーンの加算／減算
          </strong>
          <p>
            選択したノーツ(ロングノーツと音札ノーツを除く)のそれぞれのレーンを1～5の範囲内で加算または減算します。入力は「－4」～「＋4」の範囲。
          </p>
          <v-row align="center" class="mx-1">
            <v-text-field
              type="number"
              v-model.number="selectionLaneAddition"
              min="-4"
              max="4"
              prefix="値："
              variant="outlined"
              density="compact"
              hide-details
            ></v-text-field>
            <v-btn
              prepend-icon="mdi-auto-fix"
              color="primary"
              @click="selectionAddLane(selectionLaneAddition)"
            >
              各選択ノーツのレーンを加算／減算
            </v-btn>
          </v-row>
        </v-card-text>
        <v-divider></v-divider>
        <v-card-text>
          <strong>
            小節の移動
          </strong>
          <p>
            選択したノーツの配置小節位置を加算または減算します。入力は正または負の整数。
          </p>
          <v-row align="center" class="mx-1">
            <v-text-field
              type="number"
              v-model.number="selectionMeasureAddition"
              min="-4"
              max="4"
              prefix="値："
              variant="outlined"
              density="compact"
              hide-details
            ></v-text-field>
            <v-btn
              prepend-icon="mdi-auto-fix"
              color="primary"
              @click="selectionAddMeasure(selectionMeasureAddition)"
            >
              選択ノーツの小節を加算／減算
            </v-btn>
          </v-row>
        </v-card-text>
      </v-card>
    </v-dialog>

    <v-dialog v-model="dialog.batchcheck" width="800">
      <v-card rounded="xl" prepend-icon="mdi-checkbox-marked-circle-outline" title="ノーツの一括選択">
        <template #append>
          <v-btn
            icon="mdi-close"
            @click="dialog.batchcheck = false"
            variant="text"
          >
          </v-btn>
        </template>
        <v-divider></v-divider>
        <v-card-text>
          <strong>
            対象Type
          </strong>
          <p>
            対象Typeに合致するノーツを選択対象に加えます。
            <v-btn
              color="primary"
              variant="text"
              @click="batchSelectTypes = noteTypes.map(t => t.value)"
            >
              すべて選択
            </v-btn>
            <v-btn
              color="primary"
              variant="text"
              @click="batchSelectTypes = []"
            >
              すべて解除
            </v-btn>
          </p>
          <v-checkbox
            class="d-inline-block mr-4"
            v-for="(type) in noteTypes"
            :key="`batch-select-type_${type.value}`"
            v-model="batchSelectTypes"
            :label="type.title"
            :value="type.value"
            hide-details
            density="compact"
          ></v-checkbox>
        </v-card-text>
        <v-divider></v-divider>
        <v-card-text>
          <strong>
            対象小節
          </strong>
          <p>
            対象小節の範囲内のノーツを選択対象に加えます。終了小節を0にすると譜面の最後までを対象とします。
          </p>
          <v-row align="center">
            <v-text-field
              v-model.number="batchSelectStart"
              type="number"
              min="0"
              prefix="開始："
              suffix="小節"
              variant="outlined"
              density="compact"
              hide-details
            ></v-text-field>
            <v-text-field
              v-model.number="batchSelectEnd"
              type="number"
              min="0"
              prefix="終了："
              suffix="小節"
              variant="outlined"
              density="compact"
              hide-details
            ></v-text-field>
          </v-row>
          <p>予測される選択個数：{{ batchSelectTarget.length }}</p>
        </v-card-text>
        <template #actions>
          <v-spacer></v-spacer>
          <v-btn
            color="primary"
            variant="outlined"
            prepend-icon="mdi-checkbox-marked-circle-outline"
            @click="batchSelect"
          >
            すべて選択する
          </v-btn>
        </template>
      </v-card>
    </v-dialog>

    <BackupHistoryDialog
      v-model:open="dialog.backupHistory"
      :entries="backupHistoryEntries"
      :loading="isLoadingBackupHistory"
      :restoring="isRestoringBackup"
      :deleting="isDeletingBackup"
      :opfs-available="opfsAvailable"
      :legacy-corrupted="legacyCorrupted"
      :legacy-migration-error="legacyMigrationError"
      :current-file-name="fileName"
      :prepare-restore="prepareRestoreBackup"
      :confirm-restore="confirmRestoreBackup"
      :export-json="exportBackupAsJson"
      :delete-entry="deleteBackupGeneration"
      :refresh="refreshBackupHistory"
    />

    <v-snackbar v-model="snackbar" rounded="lg" vertical>
      {{ snackbarText }}
      <template v-slot:actions>
        <v-btn color="error" variant="text" @click="snackbar = false">
          閉じる
        </v-btn>
      </template>
    </v-snackbar>
  </v-app>
</template>

<script setup lang="ts">
import FxFields from './components/FxFields.vue'
import {
  ref,
  computed,
  provide,
  nextTick,
  onMounted,
  onBeforeUnmount,
  watch,
} from 'vue'

import Preview from './components/Preview.vue'
import EndForm from './components/EndForm.vue'
import DensityGraph from './components/DensityGraph.vue'
import NoteTypePie from './components/NoteTypePie.vue'
import ThemeToggle from './components/ThemeToggle.vue'
import HistoryControls from './components/HistoryControls.vue'
import NoteGeneratorDialog from './components/NoteGeneratorDialog.vue'
import BackupHistoryDialog from './components/BackupHistoryDialog.vue'
import { canGenerateNotes } from './composables/noteGenerator'
import { vHistoryField } from './composables/useHistoryField'
import {
  handlePositionEnter,
  shortcutTitle,
  useEditorShortcuts,
  type EditorShortcutId,
} from './composables/useEditorShortcuts'

import usageContent from '../Usage.md?raw'

import { useChartData } from './composables/useChartData'
import { useNoteEditor } from './composables/useNoteEditor'
import { useSelection } from './composables/useSelection'
import { useFileIO } from './composables/useFileIO'
import { useTextureDB } from './composables/useTextureDB'
import { useBackup } from './composables/useBackup'
import { usePersistedRef } from './composables/usePersistedRef'
import { useEditorLayout, type LayoutPreference } from './composables/useEditorLayout'
import { noteTypes, noteOptions } from './composables/useNoteTypes'
import { getOtofudaMismatchWarnings, isLanelessNote } from './composables/useNoteCheck'
import {
  showSnackbarKey,
  otofudaWarningKey,
  deleteNotesKey,
  cancelNoteKey,
  appendNotesKey,
  noteGeneratorKey,
  getMovedNoteKey,
  copyNotesToDifficultyKey,
  mirrorMeasureNotesKey,
  setAppendNoteInfoKey,
  chartHistoryKey,
} from './composables/injectionKeys'

// --- composable の初期化 ---
// 自動判定・手動選択と、ボタングループの表示項目をまとめて管理する。
const { preference, layout, narrow, contained } = useEditorLayout()
const layoutOptions: { value: LayoutPreference; label: string; icon: string }[] = [
  { value: 'auto', label: '自動', icon: 'mdi-monitor-cellphone' },
  { value: 'side-by-side', label: '左右', icon: 'mdi-view-column' },
  { value: 'stacked', label: '上下', icon: 'mdi-view-agenda' },
]
const chartData = useChartData()
const { history } = chartData
const {
  chartObject,
  currentChart,
  currentDifficulty,
  measureData,
  beatHeight,
  maxMeasure,
  isSimulateStop,
  musicBpm,
  difficulties,
} = chartData

const otofudaWarnings = computed(() => getOtofudaMismatchWarnings(chartObject.value, difficulties))

const backup = useBackup(chartData)
const {
  snackbar,
  snackbarText,
  logs,
  analysisData,
  historyEntries: backupHistoryEntries,
  isLoadingHistory: isLoadingBackupHistory,
  isRestoringBackup,
  isDeletingBackup,
  opfsAvailable,
  legacyCorrupted,
  legacyMigrationError,
  showSnackbar,
  saveBackup,
  refreshBackupHistory,
  prepareRestoreBackup,
  confirmRestoreBackup,
  exportBackupAsJson,
  deleteBackupGeneration,
  analyze: runAnalyze,
} = backup

/** 譜面情報の入力欄を、難易度共通の履歴へ接続する設定を生成する。 */
function infoField(label: string) {
  return { history, meta: { label, difficulties: [] } }
}

/** 直前の操作を取り消し、取り消した操作名を通知する。 */
function undo() {
  const entry = history.undo()

  if (entry) {
    showSnackbar(`${entry.label}：元に戻しました`)
  }
}

/** 取り消した操作をやり直し、再実行した操作名を通知する。 */
function redo() {
  const entry = history.redo()

  if (entry) {
    showSnackbar(`${entry.label}：やり直しました`)
  }
}

/**
 * 指定した小節の存在を確認し、譜面領域をスクロールする。
 *
 * @param measureNumber 移動先の小節番号
 */
function scrollToMeasure(measureNumber: number): void {
  const measure = measureData.value[measureNumber]
  const last = measureData.value.at(-1)

  if (!measure || !last) {
    showSnackbar(`${measureNumber}小節はありません`)
    return
  }

  previewRef.value?.scrollToMeasure(measureNumber)
}

const noteEditor = useNoteEditor(chartData, showSnackbar, scrollToMeasure)
const {
  appendNote, preAppendNotes, isAppendMode, isAutoFollow,
  appendNoteColorOption, appendNotes, placeNotes, appendSimultaneously,
  addEndToAppendNote, deleteEndOfAppendNote, changeAppendNoteType,
  appendNoteToLeft, appendNoteToRight, appendNoteToUp, appendNoteToDown,
  shiftAppendLongLane, shiftAppendLongPosition,
  setAppendNoteInfo, cancelNote, copyNotesToDifficulty, getMovedNote,
} = noteEditor

const selection = useSelection(chartData, showSnackbar)
const {
  batchSelectTypes,
  batchSelectStart,
  batchSelectEnd,
  batchSelectTarget,
  selectionNumber,
  selectionLaneTo,
  selectionLaneAddition,
  selectionTypeTo,
  selectionMeasureAddition,
  selectionAll,
  selectionClear,
  selectionMirror,
  mirrorMeasureNotes,
  selectionDelete: doSelectionDelete,
  selectionChangeType,
  selectionChangeLane,
  selectionAddLane,
  selectionAddMeasure,
  batchSelect,
  selectionNotes,
  selectionOptionDefinitions,
  selectionOptionsDisabledReason,
  selectionChangeOptions,
} = selection

/** 再生・停止・スクロールなど、譜面領域に属する操作の呼び出し先。 */
const previewRef = ref<InstanceType<typeof Preview> | null>(null)

// 親のクラスを書き換える前に譜面位置を記録し、DOM更新後に復元する。
watch([layout, contained], async ([nextLayout]) => {
  const restore = previewRef.value?.prepareLayoutChange(nextLayout)
  await nextTick()
  restore?.()
}, { flush: 'sync' })

const removeHistoryRestore = history.onBeforeRestore(() => {
  previewRef.value?.stop()
  previewRef.value?.cancelDrag()
})
onBeforeUnmount(removeHistoryRestore)

const {
  fileName, hasCustomFileName, loadedFile, readSequence, needsDiscardConfirmation,
  previewAudio, audioVolume, applyRestoredFileName, readFile, cancelRead, saveFile, readAudioFile,
} = useFileIO(
  chartData,
  showSnackbar,
  () => previewRef.value?.stop(),
  preAppendNotes,
)

backup.configureIntegration({
  getFileName: () => fileName.value,
  applyFileName: applyRestoredFileName,
  beforeApplyRestore: () => {
    cancelRead()
    previewRef.value?.stop()
  },
  preAppendNotes,
  getFileReadSequence: () => readSequence.value,
})

/** Vuetifyが選択を通知した後に実際の入力を空にして、同じファイルの再選択を可能にする。 */
function resetChartFileInput(event: Event): void {
  if (event.target instanceof HTMLInputElement && event.target.type === 'file') {
    event.target.value = ''
  }
}

/** バックアップ履歴ダイアログを開き、世代を選択して復元・書き出し・削除できるようにする。 */
function restoreBackup(): void {
  dialog.value.backupHistory = true
}

const textureDB = useTextureDB(appendNote, showSnackbar)
const { texturePayload, textureTabs, textureCurrentTab, setTexture } = textureDB

// --- ローカル UI 状態 ---
const dialog = ref({
  generator: false,
  selectionDelete: false,
  analyzer: false,
  help: false,
  logs: false,
  history: false,
  backupHistory: false,
  checked: false,
  batchcheck: false,
  texture: false,
})

// 読み込み完了や難易度切替の直後に、旧設定で新しい対象の候補を作らない。
// 配列内の編集や拍子変更は監視せず、確定時に同じ譜面で再確認する。
watch([chartObject, currentChart, currentDifficulty, history.revision], () => {
  dialog.value.generator = false
}, { flush: 'sync' })

/** 削除はキー・ボタンとも、対象がある場合だけ確認へ進む。 */
function openSelectionDelete(): void {
  if (selectionNumber.value > 0) {
    dialog.value.selectionDelete = true
  }
}

/**
 * モードや選択数に応じて、現在実行できるショートカットを判断する。
 *
 * @param id 利用可否を調べる操作の識別子
 * @returns 操作対象が存在し、実行できる状態ならtrue
 */
function isEditorShortcutEnabled(id: EditorShortcutId): boolean {
  switch (id) {
    case 'togglePlayback':
      return previewRef.value !== null
    case 'placeNotes':
      return isAppendMode.value
    case 'appendNotes':
      return isAppendMode.value && preAppendNotes.value.length > 0
    case 'deleteSelection':
    case 'clearSelection':
      return selectionNumber.value > 0
    case 'escape':
      return Boolean(previewRef.value?.isPlaying) || selectionNumber.value > 0
    default:
      return true
  }
}

// ボタンと同じ処理を登録し、キー操作専用の履歴や編集経路を作らない。
useEditorShortcuts({
  undo,
  redo,
  saveBackup: () => {
    void saveBackup()
  },
  togglePlayback: () => previewRef.value?.togglePlayback(),
  toggleAppendMode: () => {
    isAppendMode.value = !isAppendMode.value
  },
  placeNotes: () => placeNotes(appendNote.value),
  appendNotes: () => appendNotes(...preAppendNotes.value),
  selectAll: selectionAll,
  clearSelection: selectionClear,
  deleteSelection: openSelectionDelete,
  escape: () => {
    // 一回のEscで再生停止と選択解除の両方を行わない。
    if (previewRef.value?.isPlaying) {
      previewRef.value.stopPlayback()
    } else {
      selectionClear()
    }
  },
  help: () => {
    dialog.value.help = true
  },
}, {
  isDragging: () => previewRef.value?.isDragging ?? false,
  enabled: isEditorShortcutEnabled,
})

/** 一括変更フォームの入力状態。値が混在している項目は空欄で表示する。 */
type SelectionOptionField = {
  checked: boolean
  value: string
  mixed: boolean
}

const selectionOptionFields = ref<SelectionOptionField[]>([])

/** 共通値を読み直し、変更対象のチェックと未確定の入力を初期化する。 */
function resetSelectionOptions(): void {
  selectionOptionFields.value = selectionOptionDefinitions.value.map((_, index) => {
    const value = selectionNotes.value[0]?.option[index] ?? ''
    const mixed = selectionNotes.value.some(note => (note.option[index] ?? '') !== value)

    return {
      checked: false,
      value: mixed ? '' : value,
      mixed,
    }
  })
}

// 件数が同じでも、選択対象の入れ替えやダイアログの再表示で入力を持ち越さない。
// 混在フリック間で方向だけが変わった場合も、各ノーツのtypeを監視して初期化する。
watch(
  [
    selectionNotes,
    () => selectionNotes.value.map(note => note.type),
    currentDifficulty,
    () => dialog.value.checked,
  ],
  resetSelectionOptions,
  { immediate: true }
)

/** チェックした項目だけを渡し、成功時はダイアログを開いたまま再初期化する。 */
function applySelectionOptions(): void {
  const changes: Record<number, string> = {}

  selectionOptionFields.value.forEach((field, index) => {
    if (field.checked) {
      // 空欄も値の消去として適用し、チェックしていない項目は渡さない。
      changes[index] = field.value ?? ''
    }
  })

  if (selectionChangeOptions(changes)) {
    resetSelectionOptions()
  }
}

/** 操作履歴を開く際に、同じ位置に表示するメッセージログを閉じる。 */
function handleHistoryVisibility(isOpen: boolean): void {
  if (isOpen) {
    dialog.value.logs = false
  }
}

/** メッセージログの表示を切り替え、開く際は操作履歴を閉じる。 */
function toggleMessageLog(): void {
  dialog.value.logs = !dialog.value.logs

  if (dialog.value.logs) {
    dialog.value.history = false
  }
}

const scrollTo = ref(0)

// プレビュー表示モードは、無効化された子項目の選択状態も保持する。
const isShowDetail = usePersistedRef('chart-editor__show-detail', false)
const isCaptureMode = usePersistedRef('chart-editor__capture-mode', false)
const isPreviewMode = usePersistedRef('chart-editor__preview-mode', false)
const isImageMode = usePersistedRef('chart-editor__image-mode', false)

const colorSwatches = [
  ['#ff5151', '#000000'],
  ['#44a5ff', '#202020'],
  ['#ff0000', '#505050'],
  ['#00ff00', '#a0a0a0'],
  ['#0000ff', '#ffffff'],
]

// getAppendNote
const getAppendNote = computed(() => isAppendMode.value ? appendNote.value : null)

// noteOptionsForAppendNote
const noteOptionsForAppendNote = computed(() => noteOptions(appendNote.value))

// infoObject (version を必須に正規化)
const chartInfo = computed(() => ({
  ...chartObject.value.info,
  version: chartObject.value.info.version ?? 2,
}))

// selectionDelete (ダイアログを閉じるコールバック付き)
function selectionDelete() {
  doSelectionDelete(() => { dialog.value.selectionDelete = false })
}

// analyze (ダイアログ開く)
function analyze() {
  runAnalyze()
  dialog.value.analyzer = true
}

// 密度グラフの小節クリックでジャンプ
function handleJumpToMeasure(measure: number) {
  dialog.value.analyzer = false
  setTimeout(() => {
    scrollToMeasure(measure)
  }, 250)
}

// Usage.md をシンプルなHTMLに変換（行ごとの状態管理パーサー）
const renderedUsage = computed((): string => {
  const inline = (s: string) => s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')

  const out: string[] = []
  let inTable = false
  let tableInBody = false

  for (const line of usageContent.split('\n')) {
    const t = line.trim()
    const isRow = t.startsWith('|') && t.endsWith('|') && t.length > 1
    // セパレータ行: | --- | または |:---|---:| など
    const isSep = isRow && /^\|[- |:=]+\|$/.test(t)

    if (isSep) {
      // ヘッダー → ボディへ切り替え
      out.push('</thead><tbody>')
      tableInBody = true
      continue
    }

    if (isRow) {
      if (!inTable) {
        out.push('<table style="border-collapse:collapse;width:100%;margin:8px 0"><thead>')
        inTable = true
        tableInBody = false
      }
      const cells = t.slice(1, -1).split('|').map(c => inline(c.trim()))
      const tag = tableInBody ? 'td' : 'th'
      out.push(`<tr>${cells.map(c => `<${tag}>${c}</${tag}>`).join('')}</tr>`)
      continue
    }

    // テーブル外の行: テーブルを閉じる
    if (inTable) {
      out.push('</tbody></table>')
      inTable = false
      tableInBody = false
    }

    if (/^### /.test(line))       out.push(inline(line).replace(/^### (.+)$/, '<h4 class="text-subtitle-1 font-weight-bold mt-3 mb-1">$1</h4>'))
    else if (/^## /.test(line))   out.push(inline(line).replace(/^## (.+)$/, '<h3 class="text-h6 mt-4 mb-1">$1</h3>'))
    else if (/^# /.test(line))    out.push(inline(line).replace(/^# (.+)$/, '<h2 class="text-h5 mt-4 mb-2">$1</h2>'))
    else if (/^\- /.test(line))   out.push(inline(line).replace(/^\- (.+)$/, '<li style="margin-left:20px">$1</li>'))
    else if (t === '---')         out.push('<hr style="margin:16px 0">')
    else if (/^> /.test(line))    out.push(inline(line).replace(/^> (.+)$/, '<blockquote>$1</blockquote>'))
    else if (t === '')            out.push('<br>')
    else                          out.push(inline(line))
  }

  if (inTable) out.push('</tbody></table>')

  return out.join('\n')
})

// zoom
function zoomIn() { beatHeight.value = (beatHeight.value + 10) || 100 }
function zoomOut() { beatHeight.value = Math.max((beatHeight.value - 10) || 0, 0) }

// --- Provide (typed) ---
provide(showSnackbarKey, showSnackbar)
provide(otofudaWarningKey, note => otofudaWarnings.value.get(note) ?? false)
provide(chartHistoryKey, history)
provide(deleteNotesKey, chartData.deleteNotes)
provide(cancelNoteKey, cancelNote)
provide(appendNotesKey, appendNotes)
provide(noteGeneratorKey, noteEditor.generator)
provide(getMovedNoteKey, getMovedNote)
provide(copyNotesToDifficultyKey, copyNotesToDifficulty)
provide(mirrorMeasureNotesKey, mirrorMeasureNotes)
provide(setAppendNoteInfoKey, setAppendNoteInfo)

/** 離脱時に破棄されるものがある間は、ブラウザ標準の確認を要求する。 */
function confirmBeforeUnload(event: BeforeUnloadEvent): void {
  if (needsDiscardConfirmation.value) {
    event.preventDefault()
    // preventDefaultに対応していないブラウザでも離脱確認を要求する。
    event.returnValue = true
  }
}

watch(needsDiscardConfirmation, needsConfirmation => {
  if (needsConfirmation) {
    window.addEventListener('beforeunload', confirmBeforeUnload)
  } else {
    window.removeEventListener('beforeunload', confirmBeforeUnload)
  }
}, { immediate: true })

onMounted(() => {
  void textureDB.fetchTextures()
  void backup.migrateLegacyOnStartup()
})
onBeforeUnmount(() => {
  cancelRead()
  window.removeEventListener('beforeunload', confirmBeforeUnload)
})

</script>

<style lang="scss">
// ダイアログは #app の外に描画されるため、譜面の書体を明示的に共有する。
#app,
.shadow-preview .sheet {
  font-family: "Open Sans", "Noto Sans JP", Avenir, Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

#app {
  background: #202020;
  .layout-switch {
    flex-shrink: 0;
    margin-left: 8px;
    .v-btn {
      min-width: 0;
    }
  }
  .append-card {
    margin: 0 -32px;
  }
  // 狭い操作パネルでもボタンの左右関係を保ち、ラベルだけを折り返す。
  .append-actions {
    max-width: 100%;
    .v-btn {
      flex-shrink: 1;
      height: auto;
      min-height: 28px;
      padding-block: 4px;
    }
    .v-btn__content {
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
  .panel {
    position: fixed;
    background: rgb(var(--v-theme-editor-panel));
    color: rgb(var(--v-theme-on-surface));
    top: 0;
    left: 0;
    width: calc(100% - 420px);
    height: 100vh;
    overflow-y: auto;
    padding: 12px 32px;
    .logo {
      margin-left: -12px;
      max-height: 96px;
      max-width: calc(100vw - 720px);
    }
    h3,
    h5 {
      margin: 8px -12px;
    }
  }
  .difficulty-select {
    margin-top: 8px;
    .v-btn {
      width: 90px;
      border-radius: 0;
      &:first-child {
        border-radius: 8px 0 0 8px;
      }
      &:last-child {
        border-radius: 0 8px 8px 0;
      }
    }
  }
  .v-menu__content {
    z-index: 111 !important;
  }
  .row {
    margin-top: 0;
    margin-bottom: 10px;
  }
}

// 通常の左右分割は従来の固定配置を使い、分割領域が必要な場合だけ上書きする。
#app.layout-stacked {
  .editor-layout {
    position: fixed;
    inset: 0;
    height: 100vh;
    height: 100dvh;
    display: grid;
    grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
    overflow: hidden;
  }
  .editor-canvas {
    display: contents;
  }
  .panel {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    min-width: 0;
    overscroll-behavior: contain;
    border-top: 1px solid rgba(var(--v-theme-on-surface), 0.25);
    .logo {
      max-width: 100%;
    }
  }
}

// 狭い画面の手動左右分割では、操作パネル348pxと譜面420pxの幅を確保する。
#app.layout-narrow-side {
  .editor-layout {
    position: fixed;
    inset: 0;
    height: 100vh;
    height: 100dvh;
    overflow: auto;
    overscroll-behavior: contain;
  }
  .editor-canvas {
    position: relative;
    width: 768px;
    height: 100%;
  }
  .preview-host {
    position: absolute;
    top: 0;
    left: 348px;
    width: 420px;
  }
  .panel {
    position: absolute;
    width: 348px;
    height: 100%;
  }
}

#app.layout-stacked,
#app.layout-narrow-side {
  .panel {
    container-type: inline-size;
    .logo {
      max-width: 100%;
    }
    .message-log,
    .history-log {
      position: relative;
      top: auto;
      left: auto;
      width: 100%;
      > .v-list {
        height: auto;
        max-height: 300px;
        max-height: min(300px, 30dvh);
      }
    }
  }
}

// 画面幅ではなく操作パネルの幅に合わせて、入力欄やボタンを折り返す。
@container (width < 600px) {
  #app .panel {
    .difficulty-select {
      width: 100%;
      .v-btn {
        width: auto;
        min-width: 0;
        flex: 1;
        padding-inline: 4px;
      }
    }
    > .v-row {
      gap: 8px 0;
    }
    > .v-row > .v-col {
      flex: 1 1 140px;
      max-width: 100%;
    }
    > .v-row > .v-file-input {
      flex: 1 1 100%;
    }
    .v-row {
      min-width: 0;
    }
    .v-input {
      min-width: 0;
    }
    .v-btn:not(.v-btn--icon) {
      white-space: normal;
      height: auto;
      min-height: 32px;
      max-width: 100%;
    }
    .v-btn__content {
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
}

// スマートフォンでは余白を減らし、メニューとダイアログを画面内に収める。
@media (width < 768px) {
  #app .panel {
    padding-inline: 16px;
    .append-card {
      margin-inline: -16px;
    }
  }
  .v-overlay__content {
    max-width: calc(100vw - 24px);
  }
  .v-dialog > .v-overlay__content {
    max-height: calc(100vh - 24px);
    max-height: calc(100dvh - 24px);
  }
  .v-dialog > .v-overlay__content > .v-card {
    overflow-y: auto;
  }
}

.usage-content {
  code {
    background: rgb(var(--v-theme-surface-light));
    color: rgb(var(--v-theme-on-surface));
    padding: 1px 4px;
    border-radius: 3px;
  }
  th, td {
    padding: 4px 8px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.25);
  }
  th {
    background: rgb(var(--v-theme-surface-light));
    text-align: left;
  }
  blockquote {
    border-left: 4px solid rgba(var(--v-theme-on-surface), 0.35);
    padding-left: 12px;
    color: rgba(var(--v-theme-on-surface), 0.75);
    margin: 8px 0;
  }
  a { color: rgb(var(--v-theme-primary)); }
}
.note {
  position: absolute;
  z-index: 100;
  color: #606060;
  background: linear-gradient(
    to left,
    transparent 3.99%,
    #ffffff 4%,
    #ffffff 96%,
    transparent 96.01%
  );
  height: 4px;
  overflow: visible;
  color: transparent;
  text-align: right;
  transition: 0.1s all ease;
  strong {
    color: #a0a0a0;
    &.speed { color: #f08080; }
    &.orbit { color: #87cefa; }
  }
  input[type="checkbox"] {
    position: absolute;
    right: 0;
    top: -20px;
    display: none;
  }
  > img {
    width: 100%;
  }
  &.menu {
    box-shadow: 0 0 4px 4px rgba(125, 255, 125, 0.5);
  }
  &:hover {
    color: #909090;
  }
  &.type2 {
    background: linear-gradient(
      to left,
      transparent 3.99%,
      #e9b75c 4%,
      #e9b75c 96%,
      transparent 96.01%
    );
    width: 60px;
  }
  &.type3 {
    z-index: 99;
    height: 6px;
    background: #87cefa;
    &::before {
      content: "";
      display: inline-block;
      position: absolute;
      left: -10px;
      top: -7.5px;
      height: 0;
      width: 0;
      border-top: 10px solid transparent;
      border-right: 20px solid #87cefa;
      border-bottom: 10px solid transparent;
    }
  }
  &.type4 {
    z-index: 99;
    height: 6px;
    background: #f08080;
    &::after {
      content: "";
      display: inline-block;
      position: absolute;
      right: -10px;
      top: -7.5px;
      height: 0;
      width: 0;
      border-top: 10px solid transparent;
      border-left: 20px solid #f08080;
      border-bottom: 10px solid transparent;
    }
  }
  &.type5 {
    height: 8px;
    background: linear-gradient(to right, gold, #fde08d, gold);
  }
  &.type6 {
    z-index: 99;
    height: 6px;
    background: #87f080;
    &::after {
      content: "";
      display: inline-block;
      position: absolute;
      left: calc(50% - 20px);
      top: -16px;
      height: 0;
      width: 0;
      border-left: 20px solid transparent;
      border-right: 20px solid transparent;
      border-bottom: 20px solid #87f080;
    }
  }
  &.type7 {
    z-index: 99;
    height: 6px;
    background: #ec80f0;
    &::after {
      content: "";
      display: inline-block;
      position: absolute;
      left: calc(50% - 20px);
      top: 2px;
      height: 0;
      width: 0;
      border-left: 20px solid transparent;
      border-right: 20px solid transparent;
      border-top: 20px solid #ec80f0;
    }
  }
  &.type88 {
    z-index: 98;
    height: 0;
    border-top: 3px dashed #54dfdc;
    background: transparent;
    text-align: center;

    // 他の制御のラベルは線の下に出るため、FXの説明だけを線の上に置く。
    .fx-label {
      position: absolute;
      bottom: 3px;
      left: 0;
      width: 100%;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
      cursor: pointer;
    }
  }
  &.type89 {
    height: 0;
    background: transparent;

    & + .note-hold {
      border-radius: 5px 5px 0 0;
    }
  }
  &.type94 {
    z-index: 1;
    height: auto;
    background: transparent;
    line-height: 0;
    > i {
      position: absolute;
    }
    &:hover {
      background: rgba(255, 255, 255, 0.25);
    }
  }
  &.type91 {
    z-index: 98;
    height: 3px;
    height: 0;
    text-align: right;
    border-top: 5px dotted #50dcff;
  }
  &.type95 {
    z-index: 98;
    height: 1px;
    background: #a0a0a0;
    &.hidden {
      background: transparent;
    }
  }
  &.type96 {
    z-index: 98;
    height: 40px;
    background: gray;
    border: 3px solid rgba(255, 255, 255, 0.5);
    border-radius: 6px;
  }
  &.type92 {
    z-index: 98;
    height: 3px;
    height: 0;
    text-align: center;
    border-top: 4px dotted #d950ff;
  }
  &.type93 {
    z-index: 98;
    height: 3px;
    height: 0;
    text-align: center;
    border-top: 4px dotted #70ff50;
  }
  &.type97 {
    z-index: 98;
    height: 1px;
    background: greenyellow;
    text-align: left;
  }
  &.type98 {
    z-index: 98;
    height: 1px;
    background: yellow;
  }
  &.type99 {
    z-index: 98;
    height: 0;
    border-top: 2px dashed #ff5050;
  }
  &.type100 {
    background: transparent;
    height: 20px;
    > .v-input {
      display: none;
      position: absolute;
      bottom: 20px;
      right: 0;
      min-width: 180px;
    }
    &:hover > .v-input {
      display: block;
    }
  }
}
.playing .note.type88,
.preview.detail.capture_mode .note.type88 {
  display: none;
}

.preview.detail .note {
  color: #f0f0f0;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.5);
}
.preview.checkbox .note.type88 .fx-label {
  padding-right: 16px;
}
.preview.checkbox .note.type88 input[type="checkbox"] {
  z-index: 1;
}
.preview.checkbox .note input[type="checkbox"] {
  display: block;
}

// キャプチャ用モード
.preview.detail.capture_mode {
  .note,
  .note-invisible-badge,
  .note-midpoint {
    color: #a0a0a0;
    > .v-icon {
      display: none;
    }
    .speed,
    .orbit {
      visibility: hidden;
    }
  }
  .note.type94,
  .note.type95 {
    color: transparent;
    text-shadow: none;
  }
  .note.type96,
  .note.type100 {
    visibility: hidden;
  }
  // 譜面プレビュー用モード
  &.preview_mode {
    .measure > .v-btn {
      opacity: 0;
    }
    .measure__number {
      visibility: hidden;
    }
    .note,
    .note-invisible-badge,
    .note-midpoint {
      color: transparent;
      text-shadow: none;

      .speed,
      .orbit {
        visibility: hidden;
      }
    }
    .note.type5 {
      box-shadow: 0 0 16px 0 gold;
    }
    .note.type91,
    .note.type92,
    .note.type93,
    .note.type97,
    .note.type98,
    .note.type99 {
      visibility: hidden;
    }
  }
  // 譜面画像生成用モード
  &.image_mode {
    margin-bottom: 0 !important;

    .measure > .v-btn {
      opacity: 0;
    }
    .note,
    .note-invisible-badge,
    .note-midpoint {
      color: transparent;
      text-shadow: none;
      &.shadow,
      &.type91,
      &.type97,
      &.type98,
      &.type99 {
        visibility: hidden;
      }
      &.type96 {
        visibility: visible;
        height: 20px;
        border-width: 2px;
        border-radius: 4px;
        width: 20px !important;
        left: -40px !important;
      }
      .speed,
      .orbit {
        visibility: hidden;
      }
    }
  }
}

.flick-effect {
  position: absolute;
  bottom: 0px;
  width: 120px;
  height: 100px;
  left: 0px;
  transform-origin: bottom center;
  filter: blur(16px);
  animation-iteration-count: 1;
  &.-left {
    background: radial-gradient(
      at 50% 100%,
      #87cefaf0 0%,
      #87cefaa0 5%,
      #87cefa00 60%
    );
    animation: 250ms flickLeft ease;
  }
  &.-right {
    background: radial-gradient(
      at 50% 100%,
      #f08080f0 0%,
      #f08080a0 5%,
      #f0808000 60%
    );
    animation: 250ms flickRight ease;
  }
  &.-up {
    background: radial-gradient(
      at 50% 100%,
      #87f080f0 0%,
      #87f080a0 5%,
      #87f08000 60%
    );
    animation: 250ms flickUp ease;
  }
  &.-down {
    background: radial-gradient(
      at 50% 100%,
      #ec80f0f0 0%,
      #ec80f0a0 5%,
      #ec80f000 60%
    );
    animation: 250ms flickDown ease;
  }
}

@keyframes flickLeft {
  from {
    transform: scaleX(2) scaleY(1);
  }
  to {
    transform: scaleX(0.5) scaleY(0) translateX(-100%);
  }
}
@keyframes flickRight {
  from {
    transform: scaleX(2) scaleY(1);
  }
  to {
    transform: scaleX(0.5) scaleY(0) translateX(100%);
  }
}
@keyframes flickUp {
  from {
    transform: scaleY(0);
  }
  to {
    transform: scaleY(2);
    opacity: 0;
  }
}
@keyframes flickDown {
  from {
    transform: scaleY(1);
  }
  to {
    transform: scaleY(0);
    opacity: 0;
  }
}

// テクスチャセレクター
.texture-card {
  width: 180px;
  &__name {
    display: inline-block;
    font-size: 12px;
    padding: 4px;
    margin-left: 6px;
    margin-top: 4px;
    border-radius: 4px;
    color: #ffffff;
    background: rgba(0, 0, 0, 0.5);
  }
}

.note-hold {
  position: absolute;
  z-index: 98;
  background: #ffffec;
  opacity: 0.9;
  width: 38px;
  margin: 0 11px;
  border-left: 4px solid #6ecc6e;
  border-right: 4px solid #6ecc6e;
  transition: 0.1s all ease;
}

// ロングノーツの帯（SVG）
.long-note-svg {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 420px;
  z-index: 98;
  pointer-events: none;
  overflow: visible;

  .hold-fill {
    fill: #ffffec;
    fill-opacity: 0.9;
    transition: 0.1s all ease;
  }
  .hold-border {
    fill: none;
    stroke: #6ecc6e;
    stroke-width: 4;
    stroke-linecap: round;
  }

  // 他難易度シャドー表示時
  &.shadow {
    opacity: 0.6;
  }

  // ノート仮配置時
  &.preappend {
    opacity: 0.85;
  }
}

// ロングノーツのコンボ加算中点（type: 1 の中間中継点）
.note-midpoint {
  position: absolute;
  z-index: 101;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #ffffff;
  border: 2px solid #6ecc6e;
  box-sizing: border-box;
  transition: 0.1s all ease;
  pointer-events: auto;

  .midpoint-badges {
    position: absolute;
    left: 13px;
    top: -5px;
    white-space: nowrap;
    line-height: 1;
    pointer-events: none;

    strong {
      color: #a0a0a0;
      &.speed { color: #f08080; }
      &.orbit { color: #87cefa; margin-left: 2px; }
    }
  }

  // 他難易度シャドー表示時
  &.shadow {
    opacity: 0.6;
  }

  // ノート仮配置時
  &.preappend {
    opacity: 0.85;
  }
}

// 不可視ノード（type: 89）の speed / orbit バッジ表示用アンカー
.note-invisible-badge {
  position: absolute;
  z-index: 100;
  height: 4px;
  overflow: visible;
  text-align: right;
  pointer-events: auto;

  strong {
    color: #a0a0a0;
    &.speed { color: #f08080; }
    &.orbit { color: #87cefa; margin-left: 2px; }
  }

  // 他難易度シャドー表示時
  &.shadow {
    opacity: 0.6;
  }

  // ノート仮配置時
  &.preappend {
    opacity: 0.85;
  }
}

.message-log,
.history-log {
  position: fixed;
  // Vuetifyのカードの既定値（0）を上書きし、後続の編集カードより前面に表示する。
  z-index: 120;
  top: 20px;
  left: 20px;
  width: 400px;

  > .v-list {
    height: 300px;
    overflow-y: scroll;
  }
}
</style>
