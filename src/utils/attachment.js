import { bitable, FieldType } from "@lark-base-open/js-sdk";
import { downloadTaskImage } from "@/api/images";

async function readAttachments(field, recordId) {
  const value = await field.getValue(recordId);
  if (value != null && !Array.isArray(value)) throw new Error("图片附件内容异常，请刷新后重试");
  return value || [];
}

async function downloadImage(taskId, image) {
  const extension = image.fileName.split(".").pop().toLowerCase();
  const mimeType = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" }[extension];
  if (!mimeType) throw new Error("图片格式不支持");
  const blob = await downloadTaskImage(taskId, image.fileName);
  if (!blob.size) throw new Error("图片内容为空");
  return new File([blob], image.fileName, { type: mimeType || blob.type || "application/octet-stream" });
}

export async function writeGeneratedImages(task, images) {
  if (!Array.isArray(images) || !images.length) throw new Error("图片生成结果为空");
  const selection = await bitable.base.getSelection();
  if (selection.baseId !== task.baseId) throw new Error("当前多维表格与任务不一致，请返回原表格后重试");
  const table = await bitable.base.getTableById(task.tableId);
  const fields = await table.getFieldMetaList();
  if (!fields.some(field => field.id === task.outputFieldId && field.type === FieldType.Attachment))
    throw new Error("任务的图片附件列已删除或类型已改变");
  const field = await table.getFieldById(task.outputFieldId);
  for (const image of images) {
    if (!image?.fileName) throw new Error("图片生成结果无效");
    let existing = await readAttachments(field, task.recordId);
    // 后端文件名稳定，重试时跳过已经写入的图片。
    if (existing.some(attachment => attachment.name === image.fileName)) continue;
    const file = await downloadImage(task.taskId, image);
    const [token] = await bitable.base.batchUploadFile([file]);
    if (!token) throw new Error("图片上传未返回文件标识");
    // 上传后重新读取，保留期间新增的附件。
    existing = await readAttachments(field, task.recordId);
    if (existing.some(attachment => attachment.name === file.name)) continue;
    const success = await field.setValue(task.recordId, [...existing, {
      name: file.name, size: file.size, type: file.type, token, timeStamp: Date.now(),
    }]);
    if (success === false) throw new Error("附件写入失败，请确认数据表编辑权限");
  }
}

export async function readReferenceImages(table, record, fieldId) {
  if (!fieldId) return [];
  const attachments = record.fields[fieldId] || [];
  if (!Array.isArray(attachments)) throw new Error("参考图附件内容异常，请刷新后重试");
  const tokens = attachments
    .filter(file => ["image/png", "image/jpeg", "image/webp"].includes(file.type))
    .map(file => file.token);
  if (!tokens.length) return [];
  const urls = await table.getCellAttachmentUrls(tokens, fieldId, record.recordId);
  if (urls.length !== tokens.length || urls.some(url => !url))
    throw new Error("参考图链接获取不完整，请刷新后重试");
  return urls.map(url => ({ image_url: url }));
}
