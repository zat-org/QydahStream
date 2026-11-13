<template>
  <div
    class="flex flex-col justify-between overflow-hidden"
    :style="camStageStyle()"
  >
    <slot />
  </div>
</template>

<script lang="ts" setup>
import { camStageStyle } from "~/utils/cam-theme";
</script>
