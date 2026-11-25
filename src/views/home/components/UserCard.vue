<script setup>
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { RefreshCw, BookOpen, Users } from "@lucide/vue";
import { useUser } from "@/stores/user";
import BaseCard from "@/components/BaseCard.vue";
import BaseButton from "@/components/BaseButton.vue";

const user = useUser();
const router = useRouter();
const accountLoading = ref(false);
const accountError = ref("");
async function refresh() {
  accountLoading.value = true;
  accountError.value = "";
  try { await user.refresh(); }
  catch (e) { accountError.value = e instanceof Error ? e.message : "账户加载失败，请重试"; }
  finally { accountLoading.value = false; }
}

onMounted(refresh);

defineExpose({ refresh });
</script>

<template>
    <BaseCard class="balance-card" shadow="never" border>
      <div class="balance-header">
        <h2 class="balance-title">我的点数</h2>
        <BaseButton text icon :loading="accountLoading" aria-label="刷新余额" @click="refresh">
          <RefreshCw :size="15" />
        </BaseButton>
      </div>
      <div class="balance-main">
        <div class="balance-info">
          <p class="balance" aria-live="polite">
            <span class="balance-value">{{ user.balance === null ? "—" : user.balance }}</span>
            <span class="balance-label">可用点数</span>
          </p>
          <p v-if="user.expireTime" class="balance-expiry" :title="'有效期至 ' + user.expireTime">
            有效期至 {{ user.expireTime.slice(0, 10) }}
          </p>
        </div>
        <BaseButton class="recharge-button" type="primary" @click="router.push('/plans')">
          购买点数
        </BaseButton>
      </div>
      <p v-if="accountError" class="balance-error generation-error" role="alert">{{ accountError }}</p>
      <div class="balance-footer">
        <span class="usage-note">每条生成成功消耗 1 点</span>
        <nav class="link-group" aria-label="帮助与支持">
          <a href="" target="_blank" rel="noopener noreferrer">
            <BookOpen :size="13" aria-hidden="true" />说明文档
          </a>
          <a href="" target="_blank" rel="noopener noreferrer">
            <Users :size="13" aria-hidden="true" />用户群
          </a>
        </nav>
      </div>
    </BaseCard>
</template>

<style scoped>
.balance-header,
.balance-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.balance-title {
  color: #646a73;
  font-size: 14px;
  font-weight: 500;
}

.balance-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid #f0f2f5;
  font-size: 12px;
  line-height: 1.6;
}

.usage-note {
  color: #8f959e;
}

.usage-note strong {
  color: #646a73;
  font-weight: 500;
}

.link-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
}

.link-group a {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 0;
  color: #646a73;
  border-radius: 3px;
  white-space: nowrap;
  transition: color 0.15s ease;
}

.link-group a:hover {
  color: var(--primary);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.balance-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.balance {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;
}

.balance-value {
  color: #1f2329;
  font-size: 36px;
  font-weight: 650;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.balance-label {
  color: #8f959e;
  font-size: 12px;
}

.recharge-button {
  flex-shrink: 0;
}

.balance-notes {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
  color: #8f959e;
  font-size: 12px;
  line-height: 1.6;
}

.balance-expiry {
  color: #8f959e;
  font-size: 12px;
  line-height: 1.5;
}

.balance-error {
  margin-top: 12px;
}

.generation-error {
  color: #d03050;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
</style>
