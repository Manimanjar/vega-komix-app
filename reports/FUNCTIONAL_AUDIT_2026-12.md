# Vega Komix — Functional / UI / State / Persistence / Native Audit (Dec 2026)

Scope: full frontend (React Native/Expo), provider sandbox/backend (JS), and native
Android (Kotlin/Java under `native-src` and the checked-in `android/` copies).
Security review was explicitly out of scope; functional, UI, state, persistence,
backend/provider, and native behavior was audited end to end.

Method: line-by-line reading of every source file (no subagent audits were available
in this environment), reproduction of suspected faults, fixes with regression tests,
gate re-runs (typecheck, ESLint, verify:frontend, verify:native, node tests, Jest,
native parity), and a new full-stack debugging suite.

Baseline gates before this round: Jest 164 suites / 1210 tests (some suites had
already-deadlocking tests), `tsc --noEmit` clean, ESLint 58 errors / 69 warnings,
node tests 23 pass / 3 fail.

---

## Bug index

| ID | Severity | Layer | File / line | Symptom / repro | Fix |
| :--- | :--- | :--- | :--- | :--- | :--- |
| AUD-01 | High | Config | `app.config.js` (version/orientation/versionCode) | App config hardcoded `5.3.3` / versionCode `218` while `app.json`/`package.json` said `6.2.18` / `338`; release metadata and native build config drifted. | `app.config.js` now reads `version`, `orientation`, `android.versionCode` from `app.json`. `scripts/tests/app-config.test.cjs` (new) asserts alignment with `app.json`, `package.json`, `android/app/build.gradle`, and plugin files. |
| AUD-02 | High | Native | `android/.../AmbientVideoModule.kt`, `RemoteDeliveryModule.kt` | The initial re-sync copied two uncompilable `native-src` variants into Android: `AmbientVideoModule` referenced a nonexistent `View.videoDecoderStatus`, and `RemoteDeliveryModule` imported `androidx.mediarouter` / Play Services Cast classes that are not declared in Gradle or used by the JS bundle (Cast is stubbed in Metro and has no manifest provider). | Kept the compile-safe Android behavior in both trees: removed the dead `findVideoView`/`videoDecoderStatus` path and restored no-op Cast discovery with no unavailable SDK imports. `scripts/verify-native-parity.cjs` + `scripts/tests/native-parity.test.cjs` now enforce file parity and guard against the undeclared Cast/MediaRouter imports and nonexistent view API returning. |
| AUD-03 | High | Extension backend | `src/lib/services/ExtensionManager.ts` | Optional `chapters`/`pages` provider modules were dropped from the installed module list during update commits (normal and test-mode paths). | `downloadProviderModules` preserves optional modules; regression tests in `__tests__/extensionUpdateCommit.test.ts`. |
| AUD-04 | High | State / persistence | `src/screens/settings/DataManagement.tsx` + new `src/lib/clearReadingProgress.ts` | "Clear reading progress" mutated the zustand store directly, so subscribers were not notified and reader progress keys (`...progress` / continue-watching storage) were not removed; unrelated data was at risk of loss. | New `clearReadingProgress` helper: store reset via `setState`, key deletion, `clearSyncedWatchProgress`; tests in `__tests__/clearReadingProgress.test.ts`. |
| AUD-05 | High | Library state | `src/lib/storage/WatchListStorage.ts`, `src/services/libraryUpdateChecker.ts` | `recordChapterCount` could shrink the stored chapter baseline when a provider returned fewer/placeholder rows, and `libraryUpdateChecker` reported an update whenever unread chapters existed instead of when chapters were actually added. | Monotonic baseline (`Math.max(previousTotal, currentTotal)`), `addedChaptersCount` = genuine growth, update reported only when `addedChaptersCount > 0`. 4 regression tests in `__tests__/libraryLiveUpdateTracker.test.tsx`. |
| AUD-06 | Medium | UI / search | `src/screens/Search.tsx` + new `src/lib/search/sanitizeSearchHistory.ts` | Corrupt search history (array containing `null`, numbers, objects, blank strings) was accepted; `saveSearchQuery` then called `item.toLowerCase()` on a non-string and rendering a non-string crashed React ("Objects are not valid as a React child"). | New `sanitizeSearchHistory` (keeps trimmed non-empty strings, de-duplicates case-insensitively, caps at 25); applied on AsyncStorage load and MMKV fallback; tests in `__tests__/searchHistory.test.ts`. |
| AUD-07 | Medium | UI / details | `src/screens/home/Info.tsx`, `src/screens/home/components/ContentOverview.tsx`, `src/components/metadata/ProviderMetadataDialog.tsx` | `Info` computed `webUrl`/`handleOpenWeb` and passed `onOpenWeb` to `ContentOverview`, which accepted but never used the prop; the metadata menu (`ProviderMetadataDialog`) never offered "Open on website", so provider web pages were unreachable from the comic details screen (the WebView route and `skipInAppWebview` handling existed but were dead wiring). | `ProviderMetadataDialog` accepts `onOpenWeb?: () => void` and renders an "Open on website" row (TV-focusable, closes the dialog then invokes the handler); `Info` passes the handler when `webUrl` exists; dead `onOpenWeb` prop removed from `ContentOverview`. Test added in `__tests__/providerMetadataOverride.test.tsx`. |
| AUD-08 | Medium | UI / badges | `src/components/ComicThumbnail.tsx` | `showNewBadge` was computed from `isNew` / `getNewComicStatus` but never rendered, so the CHANGELOG-promised "NEW" pill for freshly bookmarked titles with 0 read progress never appeared; several other computed values (`resizeMode`, `chapterBadge`, `typeBadge`, `badge`, `pageCount`, `providerBadge`) were dead. | The "NEW" pill is now rendered (top-left corner) whenever `showNewBadge` is true; dead code removed. Also cleaned dead props in `MediaPosterCard` (`badge`, `pageCount`, `providerBadge`, `typeBadge`) and callers (`ContinueWatching`, `Slider`). |
| AUD-09 | High | Tests | `__tests__/providerRateLimiter.test.ts`, `__tests__/dlnaPolling.test.ts`, `__tests__/providerFetchRedirects.test.ts`, `__tests__/sandboxBridge.test.ts`, `__tests__/homeProgressiveLoading.test.ts` | These suites deadlocked (5 s timeout): they awaited an abort rejection *before* triggering the abort, and in the dlna/sandbox cases set `current = false`/`resolve()` only after the awaited rejection. | Test order fixed: abort first (with the rejection expectation registered up front where needed), `current = false` before resolving the pending native call, sandbox test rewritten to match actual bridge semantics (host abort settles the host entry; late rpc result for that token is never injected). All 5 suites now pass. |
| AUD-10 | Medium | CI | `.github/workflows/build-android-apk.yml` | The workflow fell back silently from `assembleRelease` to `assembleDebug`, packaged any `*.apk` under `outputs/apk` (debug builds could be shipped), and ran no verification gates (typecheck, frontend verifier, native parity, node tests, Jest). | Workflow now runs the full debug suite (`npm run debug`), compiles only `assembleRelease`, and packages only from `android/app/build/outputs/apk/release`. `scripts/collect-action-build.cjs` package expectations updated (`com.vegakomix.app` for apk, `vega.komix.app` for aab). |
| AUD-11 | Medium | Lint | ~30 files | ESLint baseline had 58 errors (unused imports/vars/params) across `__tests__`, `index.js`, `jest.setup.js`, `src/components`, `src/screens`, `src/lib`, `src/theme`. | Dead imports/vars/params removed or renamed to `_`-prefixed where the parameter is part of a public signature; `globalThis`/`jest` globals declared for `no-undef` in `index.js` / `jest.setup.js`. ESLint now reports 0 errors (style warnings remain for intentional patterns: bitwise ops in MKV/EBML parsing, `no-void` in promise callbacks). |
| AUD-12 | Low | Backend | `src/lib/zustand/downloadConnectionsStore.ts` | `const {[downloadId]: _removed, ...rest}` triggered unused-var lint and was fragile. | Rewritten with `const rest = {...state.details}; delete rest[downloadId];`. |
| AUD-13 | Low | Local content / settings | `src/screens/settings/components/DnsPreference.tsx`, `About.tsx`, `Appearance.tsx`, `DisableProviders.tsx`, `SecuritySettings.tsx`, `Settings.tsx`, `AppearancePreference.tsx`, `DownloadLocationPreference.tsx`, `src/components/Touturial.tsx`, `src/components/Downloader.tsx`, `src/components/QuickPreviewSheet.tsx`, `src/components/Slider.tsx`, `src/components/ContinueWatching.tsx`, `src/screens/ScrollList.tsx`, `src/theme/M3PaletteContext.tsx` | Batch of unused imports/vars/params (`UIManager`, `findNodeHandle`, `type`, `primary`, `loadingDetails`, `focusBorderColor`, `Pressable`, `TouchableOpacity`, `IconButton`, `Constants`, `settingsStorage`, etc.) kept the lint baseline red. | Removed or prefixed per ESLint's unused-vars policy; behavior preserved (verified by full Jest run). |

---

## Regression tests added / extended

- `__tests__/searchHistory.test.ts` (new) — search history sanitization.
- `__tests__/providerMetadataOverride.test.tsx` (extended) — "Open on website" only when a handler is supplied.
- `__tests__/comicThumbnailNewBadge.test.ts` (new) — NEW pill rendering source guard.
- `__tests__/clearReadingProgress.test.ts` (new) — subscriber notification, storage rewrite, key deletion, preserved data.
- `__tests__/libraryLiveUpdateTracker.test.tsx` (extended) — monotonic chapter baseline, `addedChaptersCount`, update reporting.
- `__tests__/extensionUpdateCommit.test.ts` (extended) — optional `chapters`/`pages` module preservation.
- `scripts/tests/app-config.test.cjs` (new) — app.json/package.json/app.config.js/gradle alignment and plugin existence.
- `scripts/tests/native-parity.test.cjs` (new) — native parity script behavior.
- `scripts/tests/action-build.test.cjs`, `live-buffer-percentage.test.cjs`, `video-decoder-recovery.test.cjs` — updated for the workflow/gates and for the removal of the legacy `react-native-video` player.

---

## Verification gates (all currently green)

- `node node_modules/typescript/bin/tsc --noEmit` — exit 0.
- ESLint — 0 errors (style warnings remain for intentional patterns).
- `node scripts/verify-frontend.mjs` — 10/10 checks.
- `node scripts/verify-native-parity.cjs` — clean; also enforced by Jest node tests.
- Node tests: `node --test scripts/tests` — 34/34 (now includes the new app-config and native-parity tests).
- Jest: 167 suites / 1222 tests, all passing.
- Full debug suite: `npm run debug` → `scripts/debug-suite.cjs` runs, in order: sandbox build, typecheck, verify:frontend, verify:native, node tests, Jest, ESLint.

---

## Manual-only checks (not reproducible in this environment)

- Full native Kotlin/Java compilation: `kotlinc`/Gradle toolchain unavailable locally; native parity script verifies file-by-file sync instead.
- `npx expo config`/`expo prebuild`: `sharp` native module missing for the local Android ARM64 toolchain.
- On-device checks: TV focus trapping, haptics, biometric lock, DNS/Warp/ByeDPI toggles, OCR.space/LLM translation on device, remote cast/Play flows, local file/folder browsing, high-res image cleaning, backup/restore of all storage keys, and the release APK build/signing on CI.

## Native compile fix (post-push CI failure)

The initial CI run for `ee7fca6` failed at Gradle `:app:compileReleaseKotlin`, and `da0c999` did not finish fixing it:

- `AmbientVideoModule.kt` referenced a nonexistent `View.videoDecoderStatus` property. `da0c999` restored the compile-safe stub decoder values (matching the previously shipped Android copy); the dead `findVideoView` helper was then removed.
- `RemoteDeliveryModule.kt` imported `androidx.mediarouter.media.MediaRouter` and `com.google.android.gms.cast.framework.CastContext`, which are not declared in `android/app/build.gradle`, and there is no Cast options provider in the manifest. The follow-up `MediaRouter.Callback` overrides added in `da0c999` did not address the missing dependencies, so CI still failed with `Unresolved reference 'mediarouter'` / `'cast'`.

Final fix: canonical `native-src` and the checked-in Android copies both use the no-op Cast discovery stub and compile-safe decoder diagnostics, with no undeclared SDK imports. `scripts/tests/native-parity.test.cjs` now guards this regression alongside the 49-file parity check. The corrected implementation matches the existing main-branch behavior (Cast JS module is stubbed in Metro and absent from `package.json`).

## Residual notes

- `react-hooks/exhaustive-deps` and `react-hooks/rules-of-hooks` are still disabled in `.eslintrc.js` (pre-existing policy); hook violations found during the audit (e.g., missing deps in `ReaderScreen`, `SearchResults`, `Extensions`, `Library`, `Downloads`, `ScrollList`, `TmdbApiKeyPreference`) were left as-is to avoid risky refactor churn. They are candidates for a follow-up dedicated pass.
- `SearchResults` deliberately freezes the provider list by key so reordering providers in the drawer does not restart searches.
- `WatchListStorage.getCollections` first-run merge of `DEFAULT_COLLECTIONS` was judged intentional (documented in code).
