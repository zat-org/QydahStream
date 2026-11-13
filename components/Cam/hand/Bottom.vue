<template>
  <CamStage>
    <div class="flex items-center justify-between overflow-visible">
      <CamPlayerSlot :side="topLeftCam" :image-url="bottom?.imageUrl" />
      <CamPlayerSlot :side="topRightCam" :image-url="right?.imageUrl" />
    </div>
    <div class="flex items-center justify-between overflow-visible">
      <CamPlayerSlot :side="bottomLeftCam" :image-url="left?.imageUrl" />
      <CamPlayerSlot :side="bottomRightCam" :image-url="top?.imageUrl" />
    </div>
  </CamStage>
</template>

<script lang="ts" setup>
import { useCamThemeFrames } from "~/composables/useCamThemeFrames";

const store = useMyHandGameStore();
const { top, bottom, left, right } = storeToRefs(store);
const { topLeftCam, topRightCam, bottomLeftCam, bottomRightCam } =
  useCamThemeFrames("hand");
</script>
