<template>
    <!-- battlestack:theme-logo -->
    <BsLogo :wordmark="!compact" />
    <!-- /battlestack:theme-logo -->
    <!-- battlestack:app-name-logo -->
    <span class="font-bold">{{ compact ? String($config.public.appName || 'App').charAt(0) : $config.public.appName || 'App' }}</span>
    <!-- /battlestack:app-name-logo -->
</template>

<script setup lang="ts">
// `compact`: the mark alone, for places with no room for the name.
defineProps<{ compact?: boolean }>()
</script>
