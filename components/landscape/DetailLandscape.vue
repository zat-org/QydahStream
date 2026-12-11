<template>
  <div v-if="detailCfg">
    <video
      ref="mediaElm"
      class="video"
      muted
      playsinline
      preload="auto"
      :height="detailCfg.videoHeight"
      :width="detailCfg.videoWidth"
      :src="videoSrc"
    />

    <div
      ref="team1wrapper"
      class="teamWrap"
      :style="wrapStyle(detailCfg.team1)"
    >
      <img
        v-if="detailCfg.team1.sponsorSrc"
        :src="detailCfg.team1.sponsorSrc"
        class="teamSponsor"
        :style="sponsorStyle(detailCfg.team1)"
      />
      <p
        ref="usNameEl"
        class="teamName"
        :style="nameStyle(detailCfg.team1, usFittedPx)"
      >
        {{ usName }}
      </p>
      <p class="teamScore" :style="scoreStyle(detailCfg.team1)">
        {{ last_sakka?.usSakkaScore ?? 0 }}
      </p>
      <div class="teamDetailedScore" :style="detailListStyle(detailCfg.team1)">
        <p v-for="(e_m, i) in ended_moshtras" :key="`us-${i}`" class="roundScore">
          {{ e_m.usAbnat }}
        </p>
      </div>
    </div>

    <div
      ref="team2wrapper"
      class="teamWrap"
      :style="wrapStyle(detailCfg.team2)"
    >
      <p class="teamScore" :style="scoreStyle(detailCfg.team2)">
        {{ last_sakka?.themSakkaScore ?? 0 }}
      </p>
      <p
        ref="themNameEl"
        class="teamName"
        :style="nameStyle(detailCfg.team2, themFittedPx)"
      >
        {{ themName }}
      </p>
      <img
        v-if="detailCfg.team2.sponsorSrc"
        :src="detailCfg.team2.sponsorSrc"
        class="teamSponsor"
        :style="sponsorStyle(detailCfg.team2)"
      />
      <div class="teamDetailedScore" :style="detailListStyle(detailCfg.team2)">
        <p
          v-for="(e_m, i) in ended_moshtras"
          :key="`them-${i}`"
          class="roundScore"
        >
          {{ e_m.themAbnat }}
        </p>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
/**
 * Shared landscape Detail shell.
 * Harvested timing/layout from Qydha baloot detail Vue + config skin.
 */
import gsap from "gsap";
import type {
  GameType,
  LandscapeDetailConfig,
  LandscapeDetailTeamLayout,
} from "~/config/themes/types";
import { themeFontCss } from "~/config/themes/fonts";
import {
  pauseVideoOnly,
  playbackBudgetMs,
  playVideoFrom,
  rewindVideo,
  seekVideoTo,
  videoDurationSec,
  waitForPresentedFrame,
  waitForVideoEnd,
  waitForVideoMediaTime,
  waitForVideoMetadata,
} from "~/utils/video-media-time";
import { useCachedVideoSrc } from "~/utils/video-preload";
import { useVideoHealth } from "~/utils/video-health";
import { useScreenHandoffMember } from "~/composables/useScreenHandoff";

const props = withDefaults(
  defineProps<{
    game?: GameType;
  }>(),
  { game: "baloot" },
);

const { theme } = useRouteTheme("zat");
const { sleep } = useSleep();

const store = useMyBalootGameStore();
const { snapshot, usName, themName, last_sakka, ended_moshtras } =
  storeToRefs(store);
const { gameService } = store;

const themeId = computed(() => theme.value);
const { config: resolvedTheme } = useResolvedThemeConfig(themeId);

const detailCfg = computed<LandscapeDetailConfig | null>(() => {
  return resolvedTheme.value?.landscape?.[props.game]?.detail ?? null;
});

const { src: videoSrc, whenReady: whenVideoSrcReady } = useCachedVideoSrc(
  () => detailCfg.value?.video,
);

const mediaElm = ref<HTMLVideoElement>();
const team1wrapper = ref<HTMLElement | null>(null);
const team2wrapper = ref<HTMLElement | null>(null);
const currentDetailState = ref<string | null>(null);
const lastHandledSendState = ref<string | null>(null);
let mountTimeline: gsap.core.Timeline | null = null;
let unmountTimeline: gsap.core.Timeline | null = null;

const { usNameEl, themNameEl, usFittedPx, themFittedPx, refit } =
  useFitNameFontSize();

function refitNames() {
  const cfg = detailCfg.value;
  if (!cfg) return;
  refit(cfg.team1.nameFontSizePx, cfg.team2.nameFontSizePx);
}

watch(
  [usName, themName, detailCfg],
  () => {
    refitNames();
  },
  { flush: "post" },
);

function wrapStyle(team: LandscapeDetailTeamLayout) {
  return {
    left: `${team.wrapLeftPx}px`,
    top: `${team.wrapTopPx}px`,
    width: `${team.wrapWidthPx}px`,
    height: `${team.wrapHeightPx}px`,
  };
}

function nameStyle(
  team: LandscapeDetailTeamLayout,
  fittedPx: number | null = null,
) {
  const style: Record<string, string> = {
    left: `${team.nameLeftPx}px`,
    width: `${team.nameWidthPx}px`,
    whiteSpace: "nowrap",
  };
  if (team.nameTopPx != null) style.top = `${team.nameTopPx}px`;
  if (team.nameColor) style.color = team.nameColor;
  const size = fittedPx ?? team.nameFontSizePx;
  if (size != null) style.fontSize = `${size}px`;
  const font = themeFontCss(team.nameFontFamily);
  if (font) style.fontFamily = `"${font}"`;
  return style;
}

function scoreStyle(team: LandscapeDetailTeamLayout) {
  const style: Record<string, string> = {};
  if (team.scoreLeftPx != null) style.left = `${team.scoreLeftPx}px`;
  if (team.scoreRightPx != null) style.right = `${team.scoreRightPx}px`;
  if (team.scoreTopPx != null) style.top = `${team.scoreTopPx}px`;
  if (team.scoreColor) style.color = team.scoreColor;
  if (team.scoreFontSizePx != null) style.fontSize = `${team.scoreFontSizePx}px`;
  return style;
}

function detailListStyle(team: LandscapeDetailTeamLayout) {
  const style: Record<string, string> = {
    top: `${team.detailTopPx}px`,
    width: `${team.detailWidthPx}px`,
  };
  if (team.detailLeftPx != null) style.left = `${team.detailLeftPx}px`;
  if (team.detailRightPx != null) style.right = `${team.detailRightPx}px`;
  return style;
}

function sponsorStyle(team: LandscapeDetailTeamLayout) {
  const style: Record<string, string> = {};
  if (team.sponsorLeftPx != null) style.left = `${team.sponsorLeftPx}px`;
  if (team.sponsorRightPx != null) style.right = `${team.sponsorRightPx}px`;
  if (team.sponsorTopPx != null) style.top = `${team.sponsorTopPx}px`;
  if (team.sponsorWidthPx != null) style.width = `${team.sponsorWidthPx}px`;
  if (team.sponsorHeightPx != null) style.height = `${team.sponsorHeightPx}px`;
  return style;
}

function teamEls(): HTMLElement[] {
  return [team1wrapper.value, team2wrapper.value].filter(
    (el): el is HTMLElement => el != null,
  );
}

function hideTeams() {
  const els = teamEls();
  if (!els.length) return;
  gsap.killTweensOf(els);
  gsap.set(els, { opacity: 0 });
}

async function waitForDetailDom(tries = 40): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    await nextTick();
    if (mediaElm.value && teamEls().length >= 2) return true;
    await new Promise((r) => setTimeout(r, 16));
  }
  return !!(mediaElm.value && teamEls().length >= 2);
}

const detailStateKey = computed(() => {
  if (snapshot.value.matches("detail.intro")) return "detail.intro";
  if (snapshot.value.matches("detail.main")) return "detail.main";
  if (snapshot.value.matches("detail.outro")) return "detail.outro";
  return null;
});

const { isVisible, markReady } = useScreenHandoffMember(
  "detail",
  computed(() => detailStateKey.value != null),
);

const { report: reportVideo } = useVideoHealth({
  screen: "detail",
  video: mediaElm,
  url: () => detailCfg.value?.video,
  state: () => detailStateKey.value,
});

function sendOnce(stateKey: string, type: "NEXT" | "TO_OUTRO" | "CHECK_END") {
  if (lastHandledSendState.value === `${stateKey}:${type}`) return;
  gameService.send({ type });
  lastHandledSendState.value = `${stateKey}:${type}`;
}

function pauseVideo() {
  pauseVideoOnly(mediaElm.value);
}

const detailMount = () => {
  const cfg = detailCfg.value;
  const els = teamEls();
  if (!cfg || !els.length) return;
  mountTimeline?.kill();
  hideTeams();
  mountTimeline = gsap.timeline({ delay: Math.max(0, cfg.mountDelaySec) });
  mountTimeline.fromTo(
    els,
    { opacity: 0 },
    {
      duration: cfg.mountFadeSec,
      opacity: 1,
      ease: "linear",
    },
  );
};

const detailUnMount = () => {
  const cfg = detailCfg.value;
  const els = teamEls();
  if (!cfg || !els.length) return;
  unmountTimeline?.kill();
  unmountTimeline = gsap.timeline();
  unmountTimeline.to(els, {
    duration: cfg.unmountFadeSec,
    opacity: 0,
    ease: "linear",
  });
};

let applyGeneration = 0;

async function applyDetailState(newState: string) {
  const cfg = detailCfg.value;
  if (!cfg) return;

  const generation = ++applyGeneration;
  currentDetailState.value = newState;
  lastHandledSendState.value = null;

  const domReady = await waitForDetailDom();
  if (generation !== applyGeneration) return;
  if (!domReady || !mediaElm.value) return;

  await whenVideoSrcReady();
  if (generation !== applyGeneration) return;
  if (!mediaElm.value) return;

  const hasMetadata = await waitForVideoMetadata(mediaElm.value);
  if (generation !== applyGeneration) return;
  if (!hasMetadata) reportVideo("metadata_timeout", { phase: newState });

  if (newState === "detail.intro") {
    const video = mediaElm.value;
    if (!video) return;
    const started = await playVideoFrom(video, cfg.introStartSec, 1, {
      isCancelled: () => generation !== applyGeneration,
    });
    if (generation !== applyGeneration) return;
    if (!started) {
      // Park on the hold frame and keep the screen up for its usual intro length
      reportVideo("play_failed", { phase: newState });
      await seekVideoTo(video, cfg.introEndSec);
      if (generation !== applyGeneration) return;
      pauseVideoOnly(video);
      markReady();
      detailMount();
      await sleep((cfg.introEndSec - cfg.introStartSec) * 1000);
      if (generation !== applyGeneration) return;
      sendOnce(newState, "NEXT");
      return;
    }
    void waitForPresentedFrame(video).then((presented) => {
      if (generation !== applyGeneration) return;
      markReady();
      if (!presented) reportVideo("no_frames", { phase: newState });
    });
    detailMount();
    const reached = await waitForVideoMediaTime(video, cfg.introEndSec, {
      isCancelled: () =>
        generation !== applyGeneration ||
        currentDetailState.value !== newState,
      timeoutMs: playbackBudgetMs(cfg.introStartSec, cfg.introEndSec),
      onTimeout: () => reportVideo("watchdog", { phase: newState }),
    });
    if (!reached) return;
    if (generation !== applyGeneration) return;
    if (currentDetailState.value !== newState) return;
    pauseVideo();
    sendOnce(newState, "NEXT");
  }

  if (newState === "detail.main") {
    pauseVideo();
    await sleep(cfg.mainHoldMs);
    if (generation !== applyGeneration) return;
    if (currentDetailState.value !== newState) return;
    sendOnce(newState, "TO_OUTRO");
  }

  if (newState === "detail.outro") {
    detailUnMount();
    const video = mediaElm.value;
    const isCancelled = () => generation !== applyGeneration;
    if (!video) {
      sendOnce(newState, "CHECK_END");
      return;
    }
    const started = await playVideoFrom(
      video,
      cfg.introEndSec,
      cfg.outroPlaybackRate,
      { isCancelled },
    );
    if (isCancelled()) return;
    if (!started) {
      // Let the text fade out over the hold frame, then move on
      reportVideo("play_failed", { phase: newState });
      await sleep(cfg.unmountFadeSec * 1000);
      if (isCancelled()) return;
      sendOnce(newState, "CHECK_END");
      return;
    }
    const outcome = await waitForVideoEnd(video, {
      timeoutMs: playbackBudgetMs(
        cfg.introEndSec,
        videoDurationSec(video, cfg.introEndSec),
        cfg.outroPlaybackRate,
      ),
      isCancelled,
    });
    if (outcome === "cancelled") return;
    if (outcome === "timeout") reportVideo("watchdog", { phase: newState });
    sendOnce(newState, "CHECK_END");
  }
}

/** Left the detail state: stop the flow but keep the last frame on air for the handoff. */
function deactivate() {
  applyGeneration++;
  currentDetailState.value = null;
  lastHandledSendState.value = null;
}

/** Hidden after handoff: clear overlays and park the video for the next intro. */
function resetStage() {
  mountTimeline?.kill();
  unmountTimeline?.kill();
  mountTimeline = null;
  unmountTimeline = null;
  hideTeams();
  rewindVideo(mediaElm.value, detailCfg.value?.introStartSec ?? 0);
}

watch(isVisible, (visible) => {
  if (!visible) resetStage();
});

watch(
  [detailStateKey, detailCfg],
  ([newState], [oldState, oldCfg]) => {
    if (!newState) {
      if (currentDetailState.value) deactivate();
      return;
    }
    if (!detailCfg.value) return;

    const stateChanged = newState !== oldState;
    const cfgJustReady = !oldCfg && !!detailCfg.value;
    const videoChanged =
      !!oldCfg &&
      !!detailCfg.value &&
      oldCfg.video !== detailCfg.value.video;

    if (!stateChanged && !cfgJustReady && !videoChanged) return;

    const sameStateAlreadyHandled =
      !stateChanged && currentDetailState.value === newState && !videoChanged;
    if (sameStateAlreadyHandled && !cfgJustReady) return;

    void applyDetailState(newState);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  applyGeneration++;
  mountTimeline?.kill();
  unmountTimeline?.kill();
  mountTimeline = null;
  unmountTimeline = null;
});
</script>

<style scoped>
.video {
  @apply relative top-0 left-0 z-[-1];
}

.teamWrap {
  @apply text-[white] text-center absolute opacity-0;
  font-family: "arefBold";
}

.teamName {
  @apply absolute text-[2rem] h-[81px] flex justify-center items-center top-2 overflow-hidden;
}

.teamScore {
  @apply absolute text-slate-700 text-[2.8rem] w-[100px] h-[97px] flex justify-center items-center top-0;
  font-family: "CairoSemiBold";
}

.teamDetailedScore {
  @apply text-[white] absolute text-[1.8rem];
  font-family: "CairoSemiBold";
}

.teamSponsor {
  @apply absolute w-[110px] h-[100px] top-[-5px];
}

.roundScore {
  @apply font-extrabold text-5xl leading-[3rem] m-0 p-0;
}
</style>
