import type { Ref } from "vue";
import { pushLog } from "~/utils/firebase-logger";

/**
 * Video health reporting for the stream screens.
 * Issues go to the console, to Firebase `/log` (type "video"), and to
 * `lastVideoIssues` for the `?obsDebug=1` panel.
 */
export type VideoIssue =
  /** <video> fired `error` (404, unsupported codec, decode failure). */
  | "load_error"
  /** No metadata (load error or timeout) — video never loaded, overlay may show alone. */
  | "metadata_timeout"
  /** play() rejected or never started; screen parked on its hold frame. */
  | "play_failed"
  /** Playback "started" but no frame reached the screen — text over nothing. */
  | "no_frames"
  /** Buffering mid-play for longer than STALL_REPORT_MS. */
  | "stalled"
  /** A step ran past its time budget; the watchdog moved the flow on. */
  | "watchdog";

export type VideoDiagnostics = {
  url: string | null;
  source: "memory" | "network" | "none";
  readyState: number;
  networkState: number;
  currentTime: number;
  duration: number | null;
  paused: boolean;
  ended: boolean;
  errorCode: number | null;
  errorMessage: string | null;
};

export type VideoIssueRecord = {
  issue: VideoIssue;
  at: number;
  state: string | null;
  diag: VideoDiagnostics | null;
};

const STALL_REPORT_MS = 700;
/** Same issue on the same screen is logged at most once per window. */
const DEDUPE_MS = 30_000;

const lastSentAt = new Map<string, number>();

export const lastVideoIssues = reactive<Record<string, VideoIssueRecord>>({});

export function videoDiagnostics(
  video: HTMLVideoElement,
  url: string | null = null,
): VideoDiagnostics {
  const src = video.currentSrc || video.src || "";
  return {
    url,
    source: !src ? "none" : src.startsWith("blob:") ? "memory" : "network",
    readyState: video.readyState,
    networkState: video.networkState,
    currentTime: Number(video.currentTime.toFixed(2)),
    duration: Number.isFinite(video.duration)
      ? Number(video.duration.toFixed(2))
      : null,
    paused: video.paused,
    ended: video.ended,
    errorCode: video.error?.code ?? null,
    errorMessage: video.error?.message || null,
  };
}

export function useVideoHealth(opts: {
  screen: string;
  video: Ref<HTMLVideoElement | undefined | null>;
  url: () => string | null | undefined;
  state: () => string | null;
}) {
  function report(issue: VideoIssue, extra?: Record<string, unknown>) {
    // Background tabs don't present frames; not a real failure
    if (issue === "no_frames" && document.hidden) return;
    const video = opts.video.value;
    const diag = video ? videoDiagnostics(video, opts.url() ?? null) : null;
    const state = opts.state();
    lastVideoIssues[opts.screen] = { issue, at: Date.now(), state, diag };
    console.warn(`[video] ${opts.screen}: ${issue}`, { state, ...diag, ...extra });

    const key = `${opts.screen}:${issue}`;
    const now = Date.now();
    if (now - (lastSentAt.get(key) ?? 0) < DEDUPE_MS) return;
    lastSentAt.set(key, now);

    void pushLog({
      type: "video",
      level: issue === "stalled" ? "warn" : "error",
      message: `Video ${issue} on ${opts.screen} (${state ?? "inactive"})`,
      payload: {
        video: { screen: opts.screen, issue, state, ...diag, ...extra },
      },
    });
  }

  let stallTimer: number | undefined;
  const clearStall = () => {
    window.clearTimeout(stallTimer);
    stallTimer = undefined;
  };
  const onError = () => report("load_error");
  const onWaiting = () => {
    if (!opts.state()) return;
    clearStall();
    stallTimer = window.setTimeout(() => report("stalled"), STALL_REPORT_MS);
  };

  watch(
    opts.video,
    (video, prev) => {
      prev?.removeEventListener("error", onError);
      prev?.removeEventListener("waiting", onWaiting);
      prev?.removeEventListener("playing", clearStall);
      prev?.removeEventListener("pause", clearStall);
      video?.addEventListener("error", onError);
      video?.addEventListener("waiting", onWaiting);
      video?.addEventListener("playing", clearStall);
      video?.addEventListener("pause", clearStall);
    },
    { immediate: true },
  );

  onBeforeUnmount(() => {
    clearStall();
    const video = opts.video.value;
    video?.removeEventListener("error", onError);
    video?.removeEventListener("waiting", onWaiting);
    video?.removeEventListener("playing", clearStall);
    video?.removeEventListener("pause", clearStall);
  });

  return { report };
}
