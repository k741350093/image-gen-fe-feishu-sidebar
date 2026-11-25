import request from "@/utils/request";

export function createTasks(tasks) {
  return request({
    url: "/image-tasks/batch",
    method: "post",
    data: { tasks },
  });
}

export function getTask(taskId) {
  return request({
    url: `/image-tasks/${taskId}`,
    method: "get",
  });
}

export function downloadTaskImage(taskId, fileName) {
  return request({
    url: `/image-tasks/${taskId}/images/${encodeURIComponent(fileName)}`,
    method: "get",
    responseType: "blob",
    timeout: 60000,
  });
}

export function cancelTasks(requestIds) {
  return request({
    url: "/image-tasks/cancellations",
    method: "post",
    data: { requestIds },
  });
}
