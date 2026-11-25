<script setup>
import { message } from "@/components/Message";
import { RouterView } from "vue-router";
import { useUser } from "@/stores/user";
import { ref, onMounted } from "vue";
import BaseCard from "@/components/BaseCard.vue";
import BaseButton from "@/components/BaseButton.vue";
const user = useUser();
const loading = ref(true);
const error = ref("");
async function load() {
  loading.value = true;
  error.value = "";
  try {
    await user.authorize();
  } catch (e) {
    error.value = e instanceof Error ? e.message : "操作失败，请重试";
    message.error(error.value);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
</script>
<template>
  <header class="header">
    <h1 class="title">GPT Image 图片生成助手</h1>
  </header>
  <div v-if="loading || error" style="padding: 12px">
    <BaseCard v-if="loading" shadow="never" border>
      <p role="status" class="description">正在授权登录…</p>
    </BaseCard>
    <BaseCard v-else shadow="never" border>
      <div class="stack compact">
        <p class="description">加载失败，请重试</p>
        <BaseButton class="align-start" @click="load">重试</BaseButton>
      </div>
    </BaseCard>
  </div>
  <RouterView v-else class="main" />
</template>

<style scoped>
.header {
  background-color: #000;
  display: grid;
  place-items: center;
  min-height: 80px;
  padding: 8px 12px;
  text-align: center;
}

.title {
  color: #fff;
  font-size: 20px;
  line-height: 1.3;
}

.main {
  padding: 12px;
}
</style>
