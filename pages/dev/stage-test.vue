<template>
  <div>
    <ScreenStage
      :score="screen('score')"
      :detail="screen('detail')"
      :statics="null"
      :winner="screen('winner')"
    />

    <div class="controls" dir="ltr">
      <div class="font-bold">Stage test (fake game, dev only)</div>
      <div>
        state: <span class="text-emerald-300">{{ stateLabel }}</span>
      </div>
      <div class="flex gap-1 flex-wrap">
        <NuxtLink
          v-for="t in themes"
          :key="t"
          :to="{ query: { ...route.query, theme: t, orientation: 'landscape' } }"
          class="btn"
          :class="{ 'bg-emerald-800': theme === t }"
          external
        >
          {{ t }}
        </NuxtLink>
      </div>
      <div class="flex gap-1 flex-wrap">
        <button class="btn" :disabled="!onScoreMain" @click="nextRound">
          Score → detail → score
        </button>
        <button class="btn" :disabled="!onScoreMain" @click="endGame">
          Score → detail → winner
        </button>
        <button class="btn" @click="addPoints">+10 points</button>
      </div>
      <label class="flex items-center gap-1">
        <input v-model="autoLoop" type="checkbox" />
        auto-loop rounds (ends game every 3rd)
      </label>
      <div class="text-zinc-400">
        rounds: {{ rounds }} · buttons work when state is score.main
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
import ScreenStage from "~/components/ScreenStage.vue";
import { resolveConfigDrivenScreen } from "~/config/themeRegistry";
import type { ScreenId } from "~/config/themes/types";

if (!import.meta.dev) {
  throw createError({ statusCode: 404, statusMessage: "Not found" });
}

const route = useRoute();
const { theme, orientation } = useRouteTheme("zat");
const themes = ["zat", "qydha", "newzat"];

const store = useMyBalootGameStore();
const { snapshot } = storeToRefs(store);
const { gameService } = store;

store.game = {
  usName: "Team A",
  themName: "Team B",
  usPlayers: [],
  themPlayers: [],
  state: "Running",
  winner: "Us",
  usGameScore: 1,
  themGameScore: 0,
  sakkas: [
    {
      usSakkaScore: 42,
      themSakkaScore: 17,
      isMashdoda: false,
      moshtaras: [
        { id: 1, usAbnat: 26, themAbnat: 0, state: "Ended" },
        { id: 2, usAbnat: 16, themAbnat: 17, state: "Ended" },
      ],
    },
  ],
} as never;

function screen(id: ScreenId) {
  return resolveConfigDrivenScreen({
    theme: theme.value,
    orientation: orientation.value,
    game: "baloot",
    screen: id,
  });
}

const stateLabel = computed(() => JSON.stringify(snapshot.value.value));
const onScoreMain = computed(() => snapshot.value.matches("score.main"));

const rounds = ref(0);
const autoLoop = ref(false);

function addPoints() {
  const sakka = store.game?.sakkas.at(-1);
  if (sakka) sakka.usSakkaScore += 10;
}

function nextRound() {
  rounds.value++;
  addPoints();
  gameService.send({ type: "UPDATE_CONTEXT", ended: false } as never);
  gameService.send({ type: "TO_OUTRO" });
}

function endGame() {
  rounds.value++;
  gameService.send({ type: "UPDATE_CONTEXT", ended: true } as never);
  gameService.send({ type: "TO_OUTRO" });
}

watch(onScoreMain, (onMain) => {
  if (!onMain || !autoLoop.value) return;
  window.setTimeout(() => {
    if (!autoLoop.value || !onScoreMain.value) return;
    if ((rounds.value + 1) % 3 === 0) endGame();
    else nextRound();
  }, 1500);
});
watch(autoLoop, (on) => {
  if (on && onScoreMain.value) nextRound();
});
</script>

<style scoped>
.controls {
  @apply fixed top-2 right-2 z-[9999] flex flex-col gap-1.5 rounded border border-zinc-600 bg-black/85 p-2 font-mono text-[11px] text-white;
}

.btn {
  @apply rounded border border-zinc-500 px-2 py-0.5 hover:bg-zinc-700 disabled:opacity-40;
}
</style>
