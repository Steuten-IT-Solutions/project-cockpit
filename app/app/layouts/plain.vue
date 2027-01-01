<script setup lang="ts">
// For pages a customer looks at on the user's phone or tablet (pages/erp/sign.vue): no menu, no
// search, no counters, so nothing of the company's data is one tap away.
</script>

<template>
  <div class="min-h-screen bg-default">
    <header class="border-b border-default">
      <div class="mx-auto flex max-w-3xl items-center gap-2.5 px-4 py-3">
        <img src="/logo-s.svg" alt="" width="32" height="32" class="size-8 rounded-lg bg-ink-200 p-1">
        <span class="font-semibold text-highlighted">Steuten IT Solutions</span>
      </div>
    </header>
    <main class="mx-auto max-w-3xl px-4 py-6">
      <slot />
    </main>
  </div>
</template>
