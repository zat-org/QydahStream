<template>
  <CamStage>
    <div class="flex items-center justify-between overflow-visible">
      <CamPlayerSlot :side="topLeftCam" :image-url="right?.imageUrl" />
      <CamPlayerSlot :side="topRightCam" :image-url="bottom?.imageUrl" />
    </div>
    <div class="flex items-center justify-between overflow-visible">
      <CamPlayerSlot :side="bottomLeftCam" :image-url="top?.imageUrl" />
      <CamPlayerSlot :side="bottomRightCam" :image-url="left?.imageUrl" />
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
