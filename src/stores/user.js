import { defineStore } from "pinia";
import { ref } from "vue";
import { bitable } from "@lark-base-open/js-sdk";
import { getAccessToken, setAccessToken } from "@/utils/request";
import { authorize as authorizeAccount, getProfile, getCredits } from "@/api/account";

export const useUser = defineStore("user", () => {
  const user = ref(null);
  const balance = ref(null);
  const expireTime = ref(null);
  let authorization = null;

  async function login() {
    user.value = null;
    balance.value = null;
    expireTime.value = null;
    const [tenantKey, baseUserId] = await Promise.all([
      bitable.bridge.getTenantKey(),
      bitable.bridge.getBaseUserId(),
    ]);
    if (!tenantKey?.trim() || !baseUserId?.trim())
      throw new Error("无法获取飞书身份，请在飞书多维表格插件中打开后重试");
    const result = await authorizeAccount(tenantKey, baseUserId);
    if (typeof result?.token !== "string" || !result.token.trim())
      throw new Error("免登授权响应缺少令牌");
    setAccessToken(result.token);
  }

  async function authorize() {
    if (getAccessToken()) return;
    // 并发请求共享一次登录，结束后允许重新授权。
    authorization ??= login().finally(() => {
      authorization = null;
    });
    return authorization;
  }

  async function refresh() {
    const [profile, credits] = await Promise.all([
      getProfile(),
      getCredits(),
    ]);
    user.value = profile;
    balance.value = credits.balance;
    expireTime.value = credits.expireTime;
  }

  return { user, balance, expireTime, refresh, authorize };
});
