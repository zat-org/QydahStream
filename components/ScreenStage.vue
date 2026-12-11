<template>
  <div ref="stageEl" class="screenStage">
    <div
      v-if="showVideoDebug"
      class="videoDebug"
      dir="ltr"
    >
      <div v-for="row in debugRows" :key="row.screen">
        <span :class="row.active ? 'text-white' : 'text-zinc-400'">
          {{ row.screen }}{{ row.active ? "*" : "" }}
        </span>
        {{ row.visible ? "shown" : "hidden" }}
        <template v-if="row.diag">
          | {{ row.diag.source }} rs{{ row.diag.readyState }}
          {{ row.diag.currentTime }}/{{ row.diag.duration ?? "?" }}s
          {{ row.diag.paused ? "paused" : "playing" }}
          <span v-if="row.diag.errorCode" class="text-red-400">
            err{{ row.diag.errorCode }}
          </span>
        </template>
        <span v-if="row.issue" class="text-amber-300">
          | {{ row.issue.issue }} {{ row.issue.ago }}s ago
        </span>
      </div>
    </div>

    <div class="screenLayer" :class="layerClass('score')">
      <component :is="score" v-if="shouldRender('score', score)" />
    </div>

    <div class="screenLayer" :class="layerClass('detail')">
      <component :is="detail" v-if="shouldRender('detail', detail)" />
    </div>

    <div class="screenLayer" :class="layerClass('statics')">
      <transition name="fade" mode="out-in">
        <component :is="statics" v-if="shouldRender('statics', statics)" />
      </transition>
    </div>

    <div class="screenLayer" :class="layerClass('winner')">
      <transition name="fade" mode="out-in">
        <component :is="winner" v-if="shouldRender('winner', winner)" />
      </transition>
    </div>
  </div>
</template>

<script lang="ts" setup>
/**
 * Score / detail / statics / winner layers for the Baloot stream pages.
 * Config-driven shells stay mounted so their videos are warm on every swap;
 * legacy screens still mount only while their state is active.
 */
import type { Component } from "vue";
import { isPersistentScreen } from "~/config/themeRegistry";
import {
  provideScreenHandoff,
  type StageScreen,
} from "~/composables/useScreenHandoff";
import { lastVideoIssues, videoDiagnostics } from "~/utils/video-health";

const props = defineProps<{
  score: Component | null;
  detail: Component | null;
  statics: Component | null;
  winner: Component | null;
}>();

const store = useMyBalootGameStore();
const { snapshot, game } = storeToRefs(store);

const SCREENS: StageScreen[] = ["score", "detail", "statics", "winner"];

const activeScreen = computed<StageScreen | null>(
  () => SCREENS.find((s) => snapshot.value.matches(s)) ?? null,
);

function componentFor(screen: StageScreen): Component | null {
  return props[screen];
}

const handoff = provideScreenHandoff(activeScreen, (screen) =>
  isPersistentScreen(componentFor(screen)),
);

function shouldRender(screen: StageScreen, component: Component | null) {
  if (!component || !game.value) return false;
  return isPersistentScreen(component) || snapshot.value.matches(screen);
}

function layerClass(screen: StageScreen) {
  return {
    screenLayerActive: activeScreen.value === screen,
    screenLayerHidden: !handoff.isVisible(screen),
  };
}

const route = useRoute();
const showVideoDebug = computed(() =>
  ["obsDebug", "debugErrors"].some(
    (key) => route.query[key] === "1" || route.query[key] === "true",
  ),
);

const stageEl = ref<HTMLElement | null>(null);
const debugTick = ref(0);
let debugTimer: number | undefined;

watch(
  showVideoDebug,
  (on) => {
    window.clearInterval(debugTimer);
    if (on) debugTimer = window.setInterval(() => debugTick.value++, 500);
  },
  { immediate: true },
);
onBeforeUnmount(() => window.clearInterval(debugTimer));

const debugRows = computed(() => {
  void debugTick.value;
  const layers = stageEl.value?.querySelectorAll<HTMLElement>(".screenLayer");
  return SCREENS.map((screen, i) => {
    const video = layers?.[i]?.querySelector("video");
    const issue = lastVideoIssues[screen];
    return {
      screen,
      active: activeScreen.value === screen,
      visible: handoff.isVisible(screen),
      diag: video ? videoDiagnostics(video) : null,
      issue: issue
        ? { issue: issue.issue, ago: Math.round((Date.now() - issue.at) / 1000) }
        : null,
    };
  });
});
</script>

<style scoped>
.screenStage {
  @apply relative;
}

.screenLayer {
  @apply absolute top-0 left-0 z-[1];
}

/* Incoming screen paints above the outgoing one during a handoff */
.screenLayerActive {
  @apply z-[2];
}

.screenLayerHidden {
  @apply invisible;
}

.videoDebug {
  @apply fixed bottom-2 left-2 z-[9998] rounded border border-amber-700/80 bg-black/85 px-2 py-1.5 font-mono text-[10px] leading-snug text-emerald-300;
}
</style>
