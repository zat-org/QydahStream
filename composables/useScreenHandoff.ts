import type { InjectionKey, Ref } from "vue";

export type StageScreen = "score" | "detail" | "statics" | "winner";

type ScreenHandoff = {
  isVisible: (screen: StageScreen) => boolean;
  markReady: (screen: StageScreen) => void;
};

const SCREEN_HANDOFF_KEY: InjectionKey<ScreenHandoff> = Symbol("screenHandoff");

/** Upper bound for keeping the previous screen on air if the next never reports ready. */
const HANDOFF_TIMEOUT_MS = 800;

/**
 * Double-buffered screen swap: when the state machine moves to a new screen,
 * the previous screen stays visible underneath until the new one has painted
 * its first video frame (or the timeout passes).
 */
export function provideScreenHandoff(
  active: Ref<StageScreen | null>,
  waitsForReady: (screen: StageScreen) => boolean,
) {
  const outgoing = ref<StageScreen | null>(null);
  let timer: number | undefined;

  function release() {
    window.clearTimeout(timer);
    timer = undefined;
    outgoing.value = null;
  }

  watch(active, (next, prev) => {
    release();
    if (!prev || !next || prev === next || !waitsForReady(next)) return;
    outgoing.value = prev;
    timer = window.setTimeout(release, HANDOFF_TIMEOUT_MS);
  });

  onScopeDispose(release);

  const handoff: ScreenHandoff = {
    isVisible: (screen) =>
      active.value === screen || outgoing.value === screen,
    markReady: (screen) => {
      if (active.value === screen) release();
    },
  };
  provide(SCREEN_HANDOFF_KEY, handoff);
  return handoff;
}

/** For screens that stay mounted: `isVisible` drops after the next screen takes over. */
export function useScreenHandoffMember(
  screen: StageScreen,
  isActive: Ref<boolean>,
) {
  const handoff = inject(SCREEN_HANDOFF_KEY, null);
  const isVisible = computed(() =>
    handoff ? handoff.isVisible(screen) : isActive.value,
  );
  function markReady() {
    handoff?.markReady(screen);
  }
  return { isVisible, markReady };
}
