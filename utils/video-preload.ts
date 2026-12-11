/**
 * Whole-file video preload: fetch once per session and play from a blob: URL,
 * so playback and seeks never wait on the network (OBS range requests).
 */
const blobUrlCache = new Map<string, Promise<string>>();

/** Past this, fall back to streaming the original URL instead of blocking playback. */
const PRELOAD_TIMEOUT_MS = 6000;

export function resolveVideoSrc(url: string): Promise<string> {
  let pending = blobUrlCache.get(url);
  if (!pending) {
    const download = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => URL.createObjectURL(blob))
      .catch(() => url);
    const timeout = new Promise<string>((resolve) =>
      window.setTimeout(() => resolve(url), PRELOAD_TIMEOUT_MS),
    );
    pending = Promise.race([download, timeout]);
    blobUrlCache.set(url, pending);
  }
  return pending;
}

export function useCachedVideoSrc(url: () => string | null | undefined) {
  const src = ref<string>();

  watch(
    url,
    (next) => {
      if (!next) {
        src.value = undefined;
        return;
      }
      void resolveVideoSrc(next).then((resolved) => {
        if (url() === next) src.value = resolved;
      });
    },
    { immediate: true },
  );

  /** Resolves once the current URL's src is bound on the <video>. */
  async function whenReady() {
    const current = url();
    if (!current) return;
    await resolveVideoSrc(current);
    await nextTick();
  }

  return { src, whenReady };
}
