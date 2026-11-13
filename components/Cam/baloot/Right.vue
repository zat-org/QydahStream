<template>
  <CamStage>
    <div class="flex items-center justify-between overflow-visible">
      <CamPlayerSlot :side="topLeftCam" :image-url="left?.url" />
      <CamPlayerSlot :side="topRightCam" :image-url="top?.url" />
    </div>
    <div class="flex items-center justify-between overflow-visible">
      <CamPlayerSlot :side="bottomLeftCam" :image-url="bottom?.url" />
      <CamPlayerSlot :side="bottomRightCam" :image-url="right?.url" />
    </div>
  </CamStage>
</template>

<script lang="ts" setup>
import { useCamThemeFrames } from "~/composables/useCamThemeFrames";

const store = useMyBalootGameStore();
const { top, bottom, left, right } = storeToRefs(store);
const { topLeftCam, topRightCam, bottomLeftCam, bottomRightCam } =
  useCamThemeFrames("baloot");
</script>
