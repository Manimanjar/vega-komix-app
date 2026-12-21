export interface TranslationPrefetcherDeps {
  /** Translate a single upcoming page (joins/dedupes engine work). */
  translate: (pageIndex: number) => Promise<void>;
  /** False when the page is already translated/empty/error in this session. */
  shouldPrefetch: (pageIndex: number) => boolean;
  /** False when translation was turned off; stops queued work. */
  isEnabled: () => boolean;
}

/**
 * Pre-translates upcoming reader pages without starving the current page.
 *
 * - The current page job is awaited first, so the first OCR pass can teach
 *   the engine the chapter script before upcoming pages run.
 * - Upcoming pages run one at a time, nearest first, which avoids firing
 *   several heavy ML Kit auto-recognition passes at once on background pages.
 * - Changing page drops not-yet-started stale pages immediately and
 *   reprioritizes around the new current page.
 */
export class TranslationPrefetcher {
  private readonly ahead: number;
  private generation = 0;
  private windowId = 0;
  private queue: number[] = [];
  private worker: Promise<void> | null = null;
  private workerToken: object | null = null;

  constructor(
    private readonly deps: TranslationPrefetcherDeps,
    ahead: number = 3,
  ) {
    this.ahead = Math.max(1, ahead);
  }

  /** Cancel pending prefetch work (chapter switch, config change, unmount). */
  public reset(): void {
    this.generation++;
    this.windowId++;
    this.queue = [];
  }

  /**
   * Schedule prefetching around a page. `currentJob` is the promise for the
   * current page translation, started immediately by the caller.
   */
  public setWindow(
    currentPageIndex: number,
    pageCount: number,
    currentJob?: Promise<unknown> | null,
  ): void {
    const id = ++this.windowId;
    const gen = this.generation;
    // Drop not-yet-started stale pages right away.
    this.queue = [];

    const schedule = async () => {
      if (currentJob) {
        try {
          await currentJob;
        } catch {}
      }
      if (id !== this.windowId || gen !== this.generation) return;
      if (!this.deps.isEnabled()) return;

      const upcoming: number[] = [];
      for (let offset = 1; offset <= this.ahead; offset++) {
        const idx = currentPageIndex + offset;
        if (idx >= pageCount) break;
        if (this.deps.shouldPrefetch(idx)) upcoming.push(idx);
      }
      if (id !== this.windowId || gen !== this.generation) return;
      this.queue = upcoming;
      this.ensureWorker();
    };
    schedule().catch(() => {});
  }

  private ensureWorker(): void {
    if (this.worker) return;
    const gen = this.generation;
    const token = {};
    this.workerToken = token;
    const run = async () => {
      while (this.queue.length > 0) {
        if (gen !== this.generation || !this.deps.isEnabled()) {
          // The queue was cleared by reset()/setWindow(); drop only work that
          // belonged to this generation and let a fresh worker pick up any
          // newer queue (handled in finally below).
          if (gen !== this.generation) break;
          this.queue = [];
          break;
        }
        const pageIndex = this.queue.shift()!;
        if (!this.deps.shouldPrefetch(pageIndex)) continue;
        try {
          await this.deps.translate(pageIndex);
        } catch {}
      }
    };
    const worker = run().finally(() => {
      if (this.workerToken === token) {
        this.worker = null;
        this.workerToken = null;
      }
      if (this.queue.length > 0 && this.deps.isEnabled()) {
        this.ensureWorker();
      }
    });
    this.worker = worker;
  }
}
