<script setup lang="ts">
// Under the pages a customer opens from an e-mail (/bestaetigen, /widerruf).
const SITE = 'https://www.steuten-it-solutions.de'
defineProps<{ withdrawal?: boolean }>()
</script>

<template>
  <footer class="mt-8 flex flex-wrap gap-x-4 gap-y-2 border-t border-default pt-4 text-sm text-muted">
    <a :href="`${SITE}/impressum/`" target="_blank" rel="noopener" class="underline">Impressum</a>
    <a :href="`${SITE}/datenschutz/`" target="_blank" rel="noopener" class="underline">Datenschutz</a>
    <NuxtLink v-if="withdrawal" to="/widerruf" class="underline">
      Vertrag widerrufen
    </NuxtLink>
  </footer>
</template>
