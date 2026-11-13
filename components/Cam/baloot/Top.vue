<template>
  <CamStage>
    <div class="flex items-center justify-between overflow-visible">
      <CamPlayerSlot
        :key="`bottom-${bottom?.id}-${bottom?.url}`"
        :side="topLeftCam"
        :image-url="bottom?.url"
      />
      <CamPlayerSlot
        :key="`left-${left?.id}-${left?.url}`"
        :side="topRightCam"
        :image-url="left?.url"
      />
    </div>
    <div class="flex items-center justify-between overflow-visible">
      <CamPlayerSlot
        :key="`right-${right?.id}-${right?.url}`"
        :side="bottomLeftCam"
        :image-url="right?.url"
      />
      <CamPlayerSlot
        :key="`top-${top?.id}-${top?.url}`"
        :side="bottomRightCam"
        :image-url="top?.url"
      />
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
