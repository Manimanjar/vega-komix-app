import {TranslationPrefetcher} from '../src/lib/translator/translationPrefetcher';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return {promise, resolve};
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
};

describe('TranslationPrefetcher', () => {
  it('waits for the current page before prefetching upcoming pages sequentially', async () => {
    const current = deferred();
    const started: number[] = [];
    const finished: number[] = [];
    let active = 0;
    let maxActive = 0;
    const prefetcher = new TranslationPrefetcher(
      {
        translate: async pageIndex => {
          started.push(pageIndex);
          active++;
          maxActive = Math.max(maxActive, active);
          await Promise.resolve();
          active--;
          finished.push(pageIndex);
        },
        shouldPrefetch: () => true,
        isEnabled: () => true,
      },
      3,
    );

    prefetcher.setWindow(0, 10, current.promise);
    await flush();
    expect(started).toEqual([]);

    current.resolve();
    await flush();
    await flush();
    expect(started).toEqual([1, 2, 3]);
    expect(finished).toEqual([1, 2, 3]);
    expect(maxActive).toBe(1);
  });

  it('drops queued stale pages when the reader moves to another page', async () => {
    const current = deferred();
    const firstPrefetch = deferred();
    const started: number[] = [];
    const prefetcher = new TranslationPrefetcher(
      {
        translate: async pageIndex => {
          started.push(pageIndex);
          if (pageIndex === 1) await firstPrefetch.promise;
        },
        shouldPrefetch: () => true,
        isEnabled: () => true,
      },
      3,
    );

    prefetcher.setWindow(0, 12, current.promise);
    current.resolve();
    await flush();
    expect(started).toEqual([1]);

    // Swipe to page 5 while page 1 is still translating. Pages 3 and 4 from
    // the old window must not run; the new window starts at 6.
    prefetcher.setWindow(5, 12, Promise.resolve());
    firstPrefetch.resolve();
    await flush();
    await flush();
    expect(started).toEqual([1, 6, 7, 8]);
  });

  it('skips pages already translated or failed and stops when disabled', async () => {
    const started: number[] = [];
    let enabled = true;
    const prefetcher = new TranslationPrefetcher(
      {
        translate: async pageIndex => {
          started.push(pageIndex);
        },
        shouldPrefetch: pageIndex => pageIndex !== 2,
        isEnabled: () => enabled,
      },
      4,
    );

    prefetcher.setWindow(0, 10, Promise.resolve());
    await flush();
    await flush();
    expect(started).toEqual([1, 3, 4]);

    enabled = false;
    started.length = 0;
    prefetcher.setWindow(5, 10, Promise.resolve());
    await flush();
    expect(started).toEqual([]);
  });

  it('restarts prefetching when a new window arrives while an old worker is still finishing', async () => {
    const firstPrefetch = deferred();
    const started: number[] = [];
    const prefetcher = new TranslationPrefetcher(
      {
        translate: async pageIndex => {
          started.push(pageIndex);
          if (pageIndex === 1) await firstPrefetch.promise;
        },
        shouldPrefetch: () => true,
        isEnabled: () => true,
      },
      2,
    );

    prefetcher.setWindow(0, 12, Promise.resolve());
    await flush();
    expect(started).toEqual([1]);

    // Generation reset while page 1 is still running, then a new window opens.
    prefetcher.reset();
    prefetcher.setWindow(5, 12, Promise.resolve());
    await flush();
    expect(started).toEqual([1]);

    firstPrefetch.resolve();
    await flush();
    await flush();
    expect(started).toEqual([1, 6, 7]);
  });

  it('reset stops pending prefetch after a chapter/config change', async () => {
    const current = deferred();
    const started: number[] = [];
    const prefetcher = new TranslationPrefetcher(
      {
        translate: async pageIndex => {
          started.push(pageIndex);
        },
        shouldPrefetch: () => true,
        isEnabled: () => true,
      },
      3,
    );

    prefetcher.setWindow(0, 10, current.promise);
    prefetcher.reset();
    current.resolve();
    await flush();
    await flush();
    expect(started).toEqual([]);
  });
});
