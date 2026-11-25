<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { bitable, FieldType } from "@lark-base-open/js-sdk";
import { useUser } from "@/stores/user";
import { createTasks, getTask, cancelTasks } from "@/api/images";
import { readReferenceImages, writeGeneratedImages } from "@/utils/attachment";
import BaseCard from "@/components/BaseCard.vue";
import BaseButton from "@/components/BaseButton.vue";
import BaseSelect from "@/components/Select/BaseSelect.vue";
import BaseOption from "@/components/Select/BaseOption.vue";
import Alert from "@/components/Alert.vue";
import BaseTabs from "@/components/BaseTabs.vue";
import UserCard from "./components/UserCard.vue";

const user = useUser();
const userCard = ref(null);

const activeTab = ref("text");
const isImageMode = computed(() => activeTab.value === "image");
const tabs = ref([
  { label: '文生图', value: 'text' },
  { label: '图生图', value: 'image' }
]);
const tables = ref([]);
const fields = ref([]);
const form = reactive({
  tableId: "",
  promptFieldId: "",
  referenceFieldId: "",
  imageSize: "1024x1024",
  imageFormat: "png",
});
const baseId = ref("");
const loading = ref(false);
const submitting = ref(false);
const syncing = ref(false);
const stopping = ref(false);
const stopRequested = ref(false);
const cancellationPending = ref(false);
const error = ref("");
const batch = ref(null);
const completedProgress = ref(null);
const previewRows = ref([]);
const selectedIds = ref([]);
const recordsLoading = ref(false);
const promptFields = computed(() => fields.value.filter(field => field.type === FieldType.Text));
const referenceFields = computed(() => fields.value.filter(field => field.type === FieldType.Attachment));
const rows = computed(() => batch.value?.rows || []);
const tableRows = computed(() => {
  const taskRows = new Map(rows.value.map(row => [row.recordId, row]));
  return previewRows.value.map(row => taskRows.get(row.recordId) || row);
});
const selectableRows = computed(() => previewRows.value.filter(row => !row.hasImage && row.prompt && row.status === "NOT_SUBMITTED"));
const allSelected = computed(() => selectableRows.value.length > 0
  && selectedIds.value.length === selectableRows.value.length);
const someSelected = computed(() => selectedIds.value.length > 0 && !allSelected.value);
const locked = computed(() => loading.value || recordsLoading.value || submitting.value || syncing.value || !!batch.value);
const canFinish = computed(() => rows.value.length > 0
  && rows.value.every(row => ["WRITTEN", "FAILED", "CANCELLED"].includes(row.status)));
const summary = computed(() => ({
  succeeded: rows.value.filter(row => ["SUCCEEDED", "WRITTEN"].includes(row.status)).length,
  failed: rows.value.filter(row => row.status === "FAILED").length,
  cancelled: rows.value.filter(row => row.status === "CANCELLED").length,
  written: rows.value.filter(row => row.status === "WRITTEN").length,
}));
const progress = computed(() => batch.value
  ? { total: rows.value.length, ...summary.value }
  : completedProgress.value);
const progressType = computed(() => batch.value
  ? (rows.value.some(row => rowError(row)) ? "warning" : "info")
  : progress.value?.failed ? "warning" : "success");
const progressTitle = computed(() => batch.value
  ? "正在生成 " + (summary.value.written + summary.value.failed + summary.value.cancelled) + " / " + rows.value.length
  : progress.value?.cancelled ? "生成已结束" : "生成完成");
const progressMessage = computed(() => progress.value
  ? "共 " + progress.value.total + " 条 · 生成成功 " + progress.value.succeeded
  + " 条 · 失败 " + progress.value.failed + " 条 · 已写入 " + progress.value.written
  + " 条 · 已取消 " + progress.value.cancelled
  + " 条 · 已扣 " + progress.value.succeeded + " 点"
  : "");
const labels = {
  TOO_MANY_REFERENCES: "参考图过多", NO_REFERENCE: "缺少参考图", EMPTY: "提示词为空", INVALID: "提示词过长", NOT_SUBMITTED: "等待提交", QUEUED: "排队中", RUNNING: "生成中",
  SUCCEEDED: "生成中", WRITTEN: "已完成", FAILED: "生成失败", CANCELLED: "已取消"
};
let timer;
let observedChargedCount = 0;
let disposed = false;
let fieldVersion = 0;
let recordVersion = 0;

function promptText(value) {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(part => part?.text || "").join("").trim();
  return "";
}

async function ensureImageOutputField(table) {
  const name = "生成图片";
  function findAttachment(fields) {
    const field = fields.find(field => field.name === name);
    if (field && field.type !== FieldType.Attachment)
      throw new Error('“生成图片”列已存在，但不是附件类型，请先修改列名或类型');
    return field?.id;
  }
  const existingId = findAttachment(await table.getFieldMetaList());
  if (existingId) return existingId;
  try {
    return await table.addField({ name, type: FieldType.Attachment });
  } catch (error) {
    // 并发创建或响应丢失时重新确认，已创建则直接复用。
    const createdId = findAttachment(await table.getFieldMetaList());
    if (createdId) return createdId;
    throw error;
  }
}

async function readPromptRows(table, fieldId, outputFieldId, referenceId) {
  const rows = [];
  const seen = new Set();
  let pageToken;
  do {
    const page = await table.getRecords({ pageSize: 200, pageToken });
    for (const record of page.records) {
      if (seen.has(record.recordId)) continue;
      seen.add(record.recordId);
      const prompt = promptText(record.fields[fieldId]);
      if (!prompt) continue;
      const attachments = outputFieldId ? record.fields[outputFieldId] : null;
      if (attachments != null && !Array.isArray(attachments))
        throw new Error("记录 " + record.recordId + " 的生成图片附件内容异常，请刷新后重试");
      const images = await readReferenceImages(table, record, referenceId);
      rows.push({ recordId: record.recordId, prompt, images, hasImage: !!attachments?.length });
    }
    if (!page.hasMore) break;
    if (!page.pageToken || page.pageToken === pageToken) throw new Error("读取数据表分页异常");
    pageToken = page.pageToken;
  } while (true);
  return rows;
}

async function loadFields() {
  const version = ++fieldVersion;
  fields.value = [];
  form.promptFieldId = "";
  form.referenceFieldId = "";
  if (!form.tableId) return;
  loading.value = true;
  error.value = "";
  try {
    const table = await bitable.base.getTableById(form.tableId);
    const result = await table.getFieldMetaList();
    if (disposed || version !== fieldVersion) return;
    fields.value = result;
  } catch (e) {
    if (!disposed && version === fieldVersion) error.value = e.message || "字段加载失败";
  } finally {
    if (version === fieldVersion) loading.value = false;
  }
}
watch(() => form.tableId, loadFields);

async function loadRecords() {
  const version = ++recordVersion;
  previewRows.value = [];
  selectedIds.value = [];
  recordsLoading.value = false;
  if (batch.value || !form.tableId || !form.promptFieldId || (isImageMode.value && !form.referenceFieldId)) return;
  const targetTable = form.tableId;
  const targetField = form.promptFieldId;
  const referenceId = activeTab.value === "image" ? form.referenceFieldId : "";
  recordsLoading.value = true;
  error.value = "";
  try {
    const table = await bitable.base.getTableById(targetTable);
    const metadata = await table.getFieldMetaList();
    if (!metadata.some(field => field.id === targetField && field.type === FieldType.Text))
      throw new Error("提示词列已变更，请重新选择");
    if (referenceId && !metadata.some(field => field.id === referenceId && field.type === FieldType.Attachment))
      throw new Error("参考图列已变更，请重新选择");
    const output = metadata.find(field => field.name === "生成图片");
    if (output && output.type !== FieldType.Attachment)
      throw new Error("“生成图片”列已存在，但不是附件类型");
    const result = await readPromptRows(table, targetField, output?.id, referenceId);
    if (disposed || version !== recordVersion || batch.value
      || targetTable !== form.tableId || targetField !== form.promptFieldId) return;
    previewRows.value = result.map(row => ({
      ...row,
      status: row.hasImage ? "WRITTEN" : !row.prompt ? "EMPTY"
        : Array.from(row.prompt).length > 32000 ? "INVALID"
          : isImageMode.value && !row.images.length ? "NO_REFERENCE"
            : isImageMode.value && row.images.length > 16 ? "TOO_MANY_REFERENCES" : "NOT_SUBMITTED",
    }));
  } catch (e) {
    if (!disposed && version === recordVersion) error.value = e.message || "记录加载失败";
  } finally {
    if (version === recordVersion) recordsLoading.value = false;
  }
}
watch([() => form.tableId, () => form.promptFieldId, () => form.referenceFieldId, activeTab], () => {
  completedProgress.value = null;
  loadRecords();
});

function toggleAll(event) {
  if (locked.value) return;
  selectedIds.value = event.target.checked ? selectableRows.value.map(row => row.recordId) : [];
}

function rowError(row) {
  if (row.status === "TOO_MANY_REFERENCES") return "每条记录最多支持16张参考图";
  if (row.status === "INVALID") return "提示词超过32000个字符，请修改后刷新";
  return row.writeError || row.errorMessage || "";
}

function rowStatus(row) {
  if (row.writeError) return "写入失败";
  return labels[row.status] || "等待提交";
}

async function initialize() {
  loading.value = true;
  error.value = "";
  try {
    const [selection, list] = await Promise.all([
      bitable.base.getSelection(), bitable.base.getTableMetaList(),
    ]);
    if (disposed) return;
    if (!selection.baseId) throw new Error("无法获取当前多维表格");
    baseId.value = selection.baseId;
    tables.value = list;
  } catch (e) {
    error.value = e.message || "加载数据表失败，请在飞书插件中打开";
  } finally {
    loading.value = false;
  }
  if (!disposed && !batch.value) await loadRecords();
}

async function start() {
  if (locked.value || !form.tableId || !form.promptFieldId) return;
  if (isImageMode.value && !form.referenceFieldId) {
    error.value = "请选择参考图列";
    return;
  }
  const selected = selectableRows.value.filter(row => selectedIds.value.includes(row.recordId));
  error.value = "";
  if (!selected.length) { error.value = "请勾选要生成的记录"; return; }
  submitting.value = true;
  try {
    const selection = await bitable.base.getSelection();
    if (selection.baseId !== baseId.value) throw new Error("多维表格已切换，请刷新表格列表");
    const table = await bitable.base.getTableById(form.tableId);
    const latest = await table.getFieldMetaList();
    if (!latest.some(field => field.id === form.promptFieldId && field.type === FieldType.Text))
      throw new Error("提示词列已变更，请刷新后重新选择");
    const referenceId = activeTab.value === "image" ? form.referenceFieldId : "";
    if (activeTab.value === "image" && !latest.some(field => field.id === referenceId && field.type === FieldType.Attachment))
      throw new Error("请选择有效的参考图列");
    const outputFieldId = await ensureImageOutputField(table);
    // 提交前重新读取，跳过预览后已生成图片、提示词清空或被删除的记录。
    const eligible = await readPromptRows(table, form.promptFieldId, outputFieldId, referenceId);
    const byId = new Map(eligible.map(row => [row.recordId, row]));
    const pending = selected.map(row => byId.get(row.recordId)).filter(row => row && !row.hasImage && row.prompt);
    if (!pending.length) throw new Error("所选记录已无待生成内容，请刷新记录");
    for (const row of pending) {
      if (referenceId && (!row.images.length || row.images.length > 16))
        throw new Error("每条记录需要1到16张参考图，请检查参考图列");
      const length = Array.from(row.prompt).length;
      if (length > 32000) throw new Error("所选记录的提示词超过32000个字符，请修改后刷新");
    }
    if (disposed) return;
    await user.refresh();
    if (user.balance == null || user.balance < pending.length)
      throw new Error("点数不足，本次需要 " + pending.length + " 点，请充值后再生成");
    if (disposed) return;
    completedProgress.value = null;
    stopRequested.value = false;
    cancellationPending.value = false;
    observedChargedCount = 0;
    batch.value = {
      context: {
        baseId: baseId.value, tableId: form.tableId,
        promptFieldId: form.promptFieldId, outputFieldId
      },
      rows: pending.map(row => ({
        recordId: row.recordId, prompt: row.prompt, images: row.images,
        requestId: crypto.randomUUID().replaceAll("-", ""),
        taskId: null, status: "NOT_SUBMITTED",
        errorMessage: "", writeError: "",
      })),
    };
  } catch (e) {
    if (!disposed) error.value = e.message || "任务提交失败";
  } finally {
    submitting.value = false;
  }
  if (!disposed && batch.value) await processBatch();
}

function submissionBatches(taskRows) {
  const batches = [];
  let current = [];
  let length = 0;
  for (const row of taskRows) {
    const promptLength = Array.from(row.prompt).length;
    if (current.length && (current.length >= 5 || length + promptLength > 100000)) {
      batches.push(current);
      current = [];
      length = 0;
    }
    current.push(row);
    length += promptLength;
  }
  if (current.length) batches.push(current);
  return batches;
}

async function queryTask(row) {
  const item = await getTask(row.taskId);
  if (disposed) return;
  if (!["QUEUED", "RUNNING", "SUCCEEDED", "WRITTEN", "FAILED", "CANCELLED"].includes(item?.status))
    throw new Error("任务状态无效");
  const succeeded = ["SUCCEEDED", "WRITTEN"].includes(item.status);
  if (succeeded && (!Array.isArray(item.images) || !item.images.length))
    throw new Error("任务图片结果不完整");
  row.status = item.status === "WRITTEN" ? "SUCCEEDED" : item.status;
  row.errorMessage = item.errorMessage || "";
  return item.images || [];
}

async function cancelPendingTasks() {
  if (stopping.value || !batch.value) return;
  stopping.value = true;
  try {
    const currentRows = rows.value;
    for (let i = 0; i < currentRows.length; i += 100) {
      const group = currentRows.slice(i, i + 100);
      const accepted = await cancelTasks(group.map(row => row.requestId));
      if (disposed) return;
      if (accepted.length !== group.length)
        throw new Error("取消任务响应不完整，请重试停止");
      for (const item of accepted) {
        const row = group.find(row => row.requestId === item.requestId);
        row.taskId = item.taskId;
        // 运行中任务仍需查询真实状态并完成写回。
        if (row.status === "NOT_SUBMITTED") row.status = "QUEUED";
      }
    }
    cancellationPending.value = false;
  } catch (e) {
    if (!disposed) error.value = e.message || "取消排队任务失败，将自动重试";
  } finally {
    stopping.value = false;
  }
}

async function stop() {
  if (!batch.value || stopping.value) return;
  stopRequested.value = true;
  cancellationPending.value = true;
  await cancelPendingTasks();
  if (!disposed && !syncing.value) await processBatch();
}

// 提交使用稳定 requestId；轮询只查询已接受任务，不重新生成。
async function processBatch(retryWrites = false) {
  clearTimeout(timer);
  if (disposed || syncing.value || submitting.value || !batch.value) return;
  syncing.value = true;
  error.value = "";
  try {
    if (cancellationPending.value) await cancelPendingTasks();
    const pendingRows = stopRequested.value ? [] : rows.value.filter(row => !row.taskId && row.status === "NOT_SUBMITTED");
    for (const pending of submissionBatches(pendingRows)) {
      if (disposed) return;
      if (stopRequested.value) break;
      const accepted = await createTasks(
        pending.map(row => ({ requestId: row.requestId, prompt: row.prompt, images: row.images, size: form.imageFormat === "gif" ? "auto" : form.imageSize, outputFormat: form.imageFormat }))
      );
      if (disposed) return;
      const byRequest = new Map(pending.map(row => [row.requestId, row]));
      if (!Array.isArray(accepted) || accepted.length !== pending.length
        || new Set(accepted.map(item => item?.requestId)).size !== pending.length
        || new Set(accepted.map(item => item?.taskId)).size !== pending.length
        || accepted.some(item => !byRequest.has(item?.requestId)
          || !/^[a-f0-9]{32}$/.test(item?.taskId)))
        throw new Error("批量提交响应不完整，请点击重试确认，勿重新开始");
      for (const item of accepted) {
        const row = byRequest.get(item.requestId);
        row.taskId = item.taskId;
        row.status = "QUEUED";
      }
    }
    const context = batch.value.context;
    for (const row of rows.value) {
      if (disposed) return;
      if (!row.taskId || ["WRITTEN", "FAILED", "CANCELLED"].includes(row.status)
        || (row.writeError && !retryWrites)) continue;
      row.writeError = "";
      try {
        const images = await queryTask(row);
        if (disposed) return;
        if (row.status !== "SUCCEEDED") continue;
        await writeGeneratedImages({ ...context, taskId: row.taskId, recordId: row.recordId }, images);
        row.status = "WRITTEN";
      } catch (e) {
        if (disposed) return;
        if (row.status === "SUCCEEDED") row.writeError = e.message || "图片写入失败";
        else error.value = e.message || "任务查询失败，请重试";
      }
    }
  } catch (e) {
    if (!disposed) {
      error.value = e.message || "批量任务处理失败，请重试";
      if (e.code === 402) {
        for (const row of rows.value.filter(row => !row.taskId)) {
          row.status = "FAILED";
          row.errorMessage = e.message;
        }
      }
    }
  } finally {
    if (!disposed) {
      if (summary.value.succeeded !== observedChargedCount || canFinish.value) {
        observedChargedCount = summary.value.succeeded;
        await userCard.value?.refresh();
      }
      if (canFinish.value && !stopping.value && !cancellationPending.value) {
        completedProgress.value = { total: rows.value.length, ...summary.value };
        batch.value = null;
        await loadRecords();
      } else if (cancellationPending.value || stopping.value || rows.value.some(row => ["QUEUED", "RUNNING"].includes(row.status))) {
        timer = setTimeout(() => processBatch(), 3000);
      }
    }
    syncing.value = false;
  }
}

onMounted(initialize);
onUnmounted(() => { disposed = true; fieldVersion++; recordVersion++; clearTimeout(timer); });
</script>

<template>
  <div class="page">
    <UserCard ref="userCard" />

    <BaseTabs v-model="activeTab" :options="tabs.map(tab => ({ ...tab, disabled: locked }))" />

    <BaseCard shadow="never" border>
      <div class="flex gap-12">
        <div class="flex">
          <label class="field-label">数据表</label>
          <BaseSelect v-model="form.tableId" :options="tables" value-key="id" label-key="name" :disabled="locked"
            placeholder="请选择数据表" aria-label="数据表" />
        </div>

        <div class="flex">
          <label class="field-label">提示词</label>
          <BaseSelect v-model="form.promptFieldId" :options="promptFields" value-key="id" label-key="name"
            :disabled="locked" placeholder="请选择文本列" aria-label="提示词列" />
        </div>

        <div class="flex">
          <label class="field-label">格式</label>
          <BaseSelect v-model="form.imageFormat" :disabled="locked">
            <BaseOption value="png">PNG</BaseOption>
            <BaseOption value="gif">GIF</BaseOption>
          </BaseSelect>
        </div>

        <p v-if="form.imageFormat === 'gif'" class="description">GIF 使用自动尺寸，不支持手动选择尺寸。</p>

        <div v-if="form.imageFormat !== 'gif'" class="flex">
          <label class="field-label">尺寸大小</label>
          <BaseSelect v-model="form.imageSize" :disabled="locked">
            <BaseOption value="1024x1024">1024x1024</BaseOption>
            <BaseOption value="1536x1024">1536x1024</BaseOption>
            <BaseOption value="1024x1536">1024x1536</BaseOption>
          </BaseSelect>
        </div>

        <div v-if="isImageMode" class="flex">
          <label class="field-label">参考图</label>
          <BaseSelect v-model="form.referenceFieldId" :options="referenceFields" value-key="id" label-key="name"
            :disabled="locked" placeholder="请选择参考图列" aria-label="参考图列" />
        </div>

        <p v-if="isImageMode" class="description">按每行提示词编辑参考图，支持 PNG、JPEG、WebP，每条记录1～16张。</p>
        <p class="description">每条生成成功收费 1 点，失败不扣点。图片自动写入“生成图片”附件列，不存在时创建。</p>

        <div class="records-toolbar">
          <span class="description">
            共 {{ tableRows.length }} 条
            <template v-if="!batch"> · 已选 {{ selectedIds.length }} 条</template>
          </span>
          <BaseButton text size="small" :disabled="locked || !form.promptFieldId" @click="loadRecords">刷新记录</BaseButton>
        </div>

        <div class="records-table-wrap" :aria-busy="recordsLoading || submitting || syncing">
          <table class="records-table" aria-label="图片生成记录">
            <thead>
              <tr>
                <th class="check-column" scope="col">
                  <input type="checkbox" :checked="allSelected" :indeterminate="someSelected"
                    :disabled="locked || !selectableRows.length" aria-label="选择全部待生成记录" @change="toggleAll" />
                </th>
                <th class="index-column" scope="col">序号</th>
                <th scope="col">提示词</th>
                <th class="status-column" scope="col">状态</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="recordsLoading || !tableRows.length">
                <td colspan="4" class="empty-state">
                  {{ recordsLoading ? '正在读取记录…' : !form.promptFieldId ? '请选择提示词列' : isImageMode &&
                    !form.referenceFieldId ?
                    '请选择参考图列' :
                    '当前数据表暂无记录' }}
                </td>
              </tr>
              <tr v-for="(row, index) in tableRows" :key="row.recordId">
                <td class="check-column">
                  <input v-model="selectedIds" type="checkbox" :value="row.recordId"
                    :disabled="locked || row.status !== 'NOT_SUBMITTED'" :aria-label="'选择第 ' + (index + 1) + ' 条记录'" />
                </td>
                <td class="index-column">{{ index + 1 }}</td>
                <td>
                  <p class="prompt-content" :title="row.prompt">{{ row.prompt }}</p>
                  <div v-if="isImageMode" class="reference-images">
                    <img v-for="image in (row.images || []).slice(0, 3)" :key="image.image_url" :src="image.image_url"
                      alt="参考图" loading="lazy" referrerpolicy="no-referrer" />
                    <span class="description">共 {{ row.images?.length || 0 }} 张</span>
                  </div>
                  <p v-if="rowError(row)" class="task-error row-error">{{ rowError(row) }}</p>
                </td>
                <td class="status-column">
                  <span class="status-tag" :class="{
                    'is-success': row.status === 'WRITTEN',
                    'is-error': !!rowError(row) || row.status === 'FAILED',
                    'is-active': ['QUEUED', 'RUNNING'].includes(row.status) && !rowError(row)
                  }">{{ rowStatus(row) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="batch" class="task-actions">
          <BaseButton v-if="batch && (!stopRequested || cancellationPending)" :loading="stopping"
            :disabled="stopping" @click="stop">{{ stopRequested ? '重试停止' : '停止生成' }}</BaseButton>
          <BaseButton v-if="batch && (error || rows.some(row => row.writeError))" :disabled="syncing || submitting"
            @click="processBatch(true)">重试处理</BaseButton>
        </div>
        <p v-if="batch && stopRequested" class="description" role="status">
          {{ cancellationPending ? '已停止后续提交，正在取消排队任务…' : '已取消排队任务，正在生成的任务将继续完成并写回，成功后扣点。' }}
        </p>
        <p v-if="loading" class="description" role="status">正在读取数据表…</p>
        <p v-if="error" class="task-error" role="alert">{{ error }}</p>
        <Alert v-if="batch || submitting" type="warning" title="任务执行提示" show-icon
          message="图片在后台批量生成，请保持插件页面打开以查询进度和写回。刷新或关闭后，后台任务仍会继续生成和扣点，但当前页面将无法继续写回图片。执行期间请勿删除目标记录、修改“生成图片”列或手动编辑其附件。" />
        <Alert v-if="progress" :type="progressType" :title="progressTitle" :message="progressMessage" show-icon
          aria-live="polite" />
      </div>
    </BaseCard>

    <BaseButton v-if="!batch" type="primary" width="100%" :loading="submitting"
      :disabled="locked || !selectedIds.length || (isImageMode && !form.referenceFieldId)" @click="start">
      生成图片
    </BaseButton>
  </div>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.field-label {
  font-size: 13px;
  font-weight: 500;
}

.task-actions,
.records-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.records-toolbar {
  justify-content: space-between;
}

.task-error {
  color: #d03050;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.row-error {
  margin-top: 6px;
  font-size: 12px;
}

.records-table-wrap {
  max-height: 420px;
  overflow: auto;
  border: 1px solid #e5e6eb;
  border-radius: 8px;
}

.records-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-size: 12px;
}

.records-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: #f5f6f8;
  color: #646a73;
  font-weight: 500;
  text-align: left;
}

.records-table th,
.records-table td {
  padding: 10px 6px;
  border-bottom: 1px solid #eef0f3;
  vertical-align: top;
}

.records-table tbody tr:last-child td {
  border-bottom: 0;
}

.records-table .check-column {
  width: 30px;
  text-align: center;
}

.records-table .index-column {
  width: 40px;
  text-align: center;
}

.records-table .status-column {
  width: 76px;
}

.records-table input[type="checkbox"] {
  accent-color: var(--primary);
  cursor: pointer;
}

.records-table input:disabled {
  cursor: not-allowed;
}

.reference-images {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.reference-images img {
  width: 40px;
  height: 40px;
  object-fit: cover;
  border: 1px solid #e5e6eb;
  border-radius: 4px;
}

.prompt-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.7;
}

.status-tag {
  display: inline-block;
  padding: 2px 5px;
  border-radius: 4px;
  color: #646a73;
  background: #f2f3f5;
  font-size: 11px;
  line-height: 1.6;
}

.status-tag.is-active {
  color: #1677ff;
  background: #edf4ff;
}

.status-tag.is-success {
  color: #16803c;
  background: #eaf8ef;
}

.status-tag.is-error {
  color: #d03050;
  background: #fff0f2;
}

.records-table .empty-state {
  padding: 28px 10px;
  color: #8f959e;
  text-align: center;
}
</style>
