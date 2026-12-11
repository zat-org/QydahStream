/** Extra wall-clock time a video step gets before its watchdog gives up. */
export const WATCHDOG_SLACK_MS = 1500;

/** Wall-clock budget for playing fromSec → toSec at playbackRate, plus slack. */
export function playbackBudgetMs(
  fromSec: number,
  toSec: number,
  playbackRate = 1,
): number {
  const mediaSec = Math.max(0, toSec - fromSec);
  return (mediaSec / Math.max(0.1, playbackRate)) * 1000 + WATCHDOG_SLACK_MS;
}

/**
 * Wait until video.currentTime reaches targetSec, then resolve.
 * Does not seek or pause — caller should pause() only (no currentTime write).
 * With timeoutMs, resolves true anyway once it passes (after onTimeout),
 * so a stalled video can't hold the flow.
 */
export function waitForVideoMediaTime(
  video: HTMLVideoElement,
  targetSec: number,
  opts?: {
    isCancelled?: () => boolean;
    timeoutMs?: number;
    onTimeout?: () => void;
  },
): Promise<boolean> {
  const isCancelled = opts?.isCancelled ?? (() => false);
  const target = Math.max(0, targetSec);

  if (isCancelled()) return Promise.resolve(false);
  if (video.currentTime >= target - 0.001) return Promise.resolve(true);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let rafId = 0;
    let rvfcId: number | null = null;
    const timer =
      opts?.timeoutMs != null
        ? window.setTimeout(() => {
            if (isCancelled()) {
              finish(false);
              return;
            }
            opts.onTimeout?.();
            finish(true);
          }, opts.timeoutMs)
        : undefined;

    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("pause", onPauseCheck);
      if (rafId) cancelAnimationFrame(rafId);
      const v = video as HTMLVideoElement & {
        cancelVideoFrameCallback?: (id: number) => void;
      };
      if (rvfcId != null && typeof v.cancelVideoFrameCallback === "function") {
        v.cancelVideoFrameCallback(rvfcId);
      }
    };

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ok);
    };

    const check = () => {
      if (isCancelled()) {
        finish(false);
        return;
      }
      if (video.currentTime >= target - 0.001) {
        finish(true);
      }
    };

    const onTime = () => check();
    const onEnded = () => finish(!isCancelled());
    const onPauseCheck = () => {
      // External pause mid-wait — still resolve if we already reached target
      if (video.currentTime >= target - 0.001) finish(true);
    };

    video.addEventListener("timeupdate", onTime);
    video.addEventListener("ended", onEnded);
    video.addEventListener("pause", onPauseCheck);

    const v = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (
        cb: (now: number, meta: { mediaTime: number }) => void,
      ) => number;
    };

    if (typeof v.requestVideoFrameCallback === "function") {
      const tick = (_now: number, meta: { mediaTime: number }) => {
        if (settled) return;
        if (isCancelled()) {
          finish(false);
          return;
        }
        if (meta.mediaTime >= target - 0.001 || video.currentTime >= target - 0.001) {
          finish(true);
          return;
        }
        rvfcId = v.requestVideoFrameCallback!(tick);
      };
      rvfcId = v.requestVideoFrameCallback(tick);
    } else {
      const tick = () => {
        if (settled) return;
        check();
        if (!settled) rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }

    check();
  });
}

/** Seek to atSec and resolve after `seeked` (or immediately if already there). */
export function seekVideoTo(
  video: HTMLVideoElement,
  atSec: number,
): Promise<void> {
  const target = Math.max(0, atSec);
  if (
    Math.abs(video.currentTime - target) <= 0.05 &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  ) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener("seeked", finish);
      resolve();
    };
    video.addEventListener("seeked", finish);
    try {
      video.currentTime = target;
    } catch {
      finish();
      return;
    }
    if (Math.abs(video.currentTime - target) <= 0.05) finish();
    window.setTimeout(finish, 1500);
  });
}

function waitCanPlay(video: HTMLVideoElement, timeoutMs = 1200): Promise<void> {
  if (video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener("canplay", finish);
      resolve();
    };
    video.addEventListener("canplay", finish);
    window.setTimeout(finish, timeoutMs);
  });
}

async function startPlayback(video: HTMLVideoElement): Promise<boolean> {
  video.muted = true;
  video.playsInline = true;
  try {
    await video.play();
  } catch {
    return false;
  }
  return !video.paused && !video.ended;
}

/**
 * Seek once to start, wait for seeked, then play.
 * Returns false when playback did not actually start (load / autoplay race).
 */
export async function playVideoFrom(
  video: HTMLVideoElement,
  atSec: number,
  playbackRate = 1,
  opts?: { isCancelled?: () => boolean },
): Promise<boolean> {
  const isCancelled = opts?.isCancelled ?? (() => false);
  if (isCancelled()) return false;

  video.playbackRate = playbackRate;

  if (Math.abs(video.currentTime - atSec) > 0.05) {
    await seekVideoTo(video, atSec);
  }

  if (isCancelled()) return false;

  let started = await startPlayback(video);
  if (!started && !isCancelled()) {
    await waitCanPlay(video);
    if (!isCancelled()) started = await startPlayback(video);
  }
  return started && !isCancelled();
}

/**
 * Resolve true once a frame of this video has been presented,
 * false if none arrived within timeoutMs.
 */
export function waitForPresentedFrame(
  video: HTMLVideoElement,
  timeoutMs = 1000,
): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (presented: boolean) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeEventListener("timeupdate", onTime);
      resolve(presented);
    };
    const onTime = () => finish(true);
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    const v = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof v.requestVideoFrameCallback === "function") {
      v.requestVideoFrameCallback(() => finish(true));
    } else {
      video.addEventListener("timeupdate", onTime);
    }
  });
}

/** Resolve true once metadata is available, false on load error or timeout. */
export function waitForVideoMetadata(
  video: HTMLVideoElement,
  timeoutMs = 10000,
): Promise<boolean> {
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
    return Promise.resolve(true);
  }
  if (video.error) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener("loadedmetadata", onReady);
      video.removeEventListener("canplay", onReady);
      video.removeEventListener("error", onError);
      resolve(ok);
    };
    const onReady = () => finish(true);
    const onError = () => finish(false);
    const timer = window.setTimeout(() => finish(false), timeoutMs);
    video.addEventListener("loadedmetadata", onReady);
    video.addEventListener("canplay", onReady);
    video.addEventListener("error", onError);
  });
}

export type VideoEndOutcome = "ended" | "timeout" | "cancelled";

/** Wait for `ended`, or give up after timeoutMs so a stalled outro can't hold the flow. */
export function waitForVideoEnd(
  video: HTMLVideoElement,
  opts: { timeoutMs: number; isCancelled?: () => boolean },
): Promise<VideoEndOutcome> {
  const isCancelled = opts.isCancelled ?? (() => false);
  if (isCancelled()) return Promise.resolve("cancelled");
  if (video.ended) return Promise.resolve("ended");

  return new Promise((resolve) => {
    let done = false;
    const finish = (outcome: VideoEndOutcome) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeEventListener("ended", onEnded);
      resolve(isCancelled() ? "cancelled" : outcome);
    };
    const onEnded = () => finish("ended");
    const timer = window.setTimeout(() => finish("timeout"), opts.timeoutMs);
    video.addEventListener("ended", onEnded);
  });
}

/** Media length in seconds, or fallbackSec while metadata is missing. */
export function videoDurationSec(
  video: HTMLVideoElement,
  fallbackSec: number,
): number {
  return Number.isFinite(video.duration) && video.duration > 0
    ? video.duration
    : fallbackSec;
}

/** Park a hidden video on its start frame so the next intro plays without a seek. */
export function rewindVideo(
  video: HTMLVideoElement | null | undefined,
  atSec = 0,
) {
  if (!video) return;
  video.pause();
  video.onended = null;
  void seekVideoTo(video, atSec);
}

export function pauseVideoOnly(video: HTMLVideoElement | null | undefined) {
  if (!video) return;
  video.pause();
}
