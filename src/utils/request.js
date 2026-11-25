import axios from "axios";

let accessToken = "";
let authorizeRequest = null;

export function configureAuthorization(handler) {
  authorizeRequest = handler;
}

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(value) {
  accessToken = value;
}

const service = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ||
    (import.meta.env.DEV ? "/api" : "https://api.bigbrain.work/image-gen/api"),
  timeout: 15000,
});

service.interceptors.request.use(async config => {
  if (config.url !== "/auth") {
    if (!authorizeRequest) throw new Error("免登初始化尚未完成");
    await authorizeRequest();
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

service.interceptors.response.use(
  async response => {
    let result = response.data;
    if (response.config.responseType === "blob") {
      if (!result.type.includes("application/json")) return result;
      result = JSON.parse(await result.text());
    }
    if (result.code !== 0) {
      if (result.code === 401) setAccessToken("");
      const error = new Error(result.message || "请求失败");
      error.code = result.code;
      return Promise.reject(error);
    }
    return result.data;
  },
  async error => {
    if (!axios.isAxiosError(error)) return Promise.reject(error);
    if (error.response?.status === 401) setAccessToken("");
    let result = error.response?.data;
    if (result instanceof Blob && result.type.includes("application/json")) {
      try { result = JSON.parse(await result.text()); } catch { /* 使用通用错误信息 */ }
    }
    const requestError = new Error(result?.message ||
      (error.code === "ECONNABORTED" ? "请求超时，请重试" : "无法连接服务，请确认后端已启动"));
    requestError.code = result?.code ?? error.response?.status;
    return Promise.reject(requestError);
  }
);

export default service;
