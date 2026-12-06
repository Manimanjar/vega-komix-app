import {useFocusEffect} from '@react-navigation/native';
import {View, ScrollView, ToastAndroid, Linking, BackHandler, findNodeHandle} from 'react-native';
import pkg from '../../../package.json';
import appConfig from '../../../app.json';
import React, {useState, useEffect, useRef, useCallback} from 'react';
import {settingsStorage} from '../../lib/storage';
import * as RNFS from '@dr.pogodin/react-native-fs';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import {notificationService} from '../../lib/services/Notification';
import SettingsRow from '../../components/ui/SettingsRow';
import SettingsSection from '../../components/ui/SettingsSection';
import SettingsSwitchRow from '../../components/ui/SettingsSwitchRow';
import AppText from '../../components/ui/Text';
import LoadingIndicator from '../../components/ui/LoadingIndicator';
import {showAppDialog} from '../../lib/zustand/appDialogStore';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import {useM3Colors} from '../../theme/M3PaletteContext';
import {TVFocusable, TVFocusGuide} from '../../components/tv';
import {isTV} from '../../lib/tv';
import {
  isDetailedLoggingEnabled,
  setDetailedLogging,
  shareLogs,
  clearLogs,
} from '../../lib/logging/vegaLog';
import {bugSentinel} from '../../lib/telemetry/bugSentinel';
import {useRemoteStore} from '../../lib/remote/remoteStore';

const deletePartialFile = async (filePath: string) => {
  try {
    if (await RNFS.exists(filePath)) {
      await RNFS.unlink(filePath);
    }
  } catch {}
};

const downloadUpdate = async (url: string, name: string) => {
  console.log('downloading', url, name);
  await notificationService.requestPermission();

  const filePath = `${RNFS.CachesDirectoryPath}/${name}`;

  let expectedSize = 0;

  const {promise} = RNFS.downloadFile({
    fromUrl: url,
    background: true,
    progressInterval: 1000,
    progressDivider: 1,
    toFile: filePath,
    begin: res => {
      expectedSize = res.contentLength;
      console.log('begin', res.jobId, res.statusCode, res.contentLength);
    },
    progress: res => {
      notificationService.showUpdateProgress(
        'Downloading Update',
        `Version ${Application.nativeApplicationVersion} -> ${name}`,
        {
          current: res.bytesWritten,
          max: res.contentLength,
          indeterminate: false,
        },
      );
    },
  });

  try {
    const res = await promise;
    await notificationService.cancelNotification('updateProgress');

    if (res.statusCode !== 200 || res.bytesWritten < expectedSize) {
      console.log(
        `[update] Download failed: status=${res.statusCode}, bytes=${res.bytesWritten}/${expectedSize}`,
      );
      await deletePartialFile(filePath);
      ToastAndroid.show(
        'Download failed, please try again',
        ToastAndroid.SHORT,
      );
      return;
    }

    await notificationService.displayUpdateNotification({
      id: 'downloadComplete',
      title: 'Download Complete',
      body: 'Tap to install',
      data: {filePath, action: 'install'},
    });
  } catch (error) {
    console.log('[update] Download error:', error);
    await notificationService.cancelNotification('updateProgress');
    await deletePartialFile(filePath);
    ToastAndroid.show('Download failed, please try again', ToastAndroid.SHORT);
  }
};

export function compareVersions(localVersion: string, remoteVersion: string): boolean {
  try {
    const cleanLocal = (localVersion || '').trim().replace(/^v/i, '');
    const cleanRemote = (remoteVersion || '').trim().replace(/^v/i, '');

    const localParts = cleanLocal.split('.').map(part => parseInt(part, 10) || 0);
    const remoteParts = cleanRemote.split('.').map(part => parseInt(part, 10) || 0);

    const maxLength = Math.max(localParts.length, remoteParts.length, 3);
    for (let i = 0; i < maxLength; i++) {
      const l = localParts[i] || 0;
      const r = remoteParts[i] || 0;
      if (r > l) return true;
      if (r < l) return false;
    }
    return false;
  } catch (error) {
    console.error('Invalid version format', error);
    return false;
  }
}

export const getResolvedVersion = (): string => {
  const pkgVer = (pkg as {version?: string})?.version;
  const nativeVer = Application.nativeApplicationVersion;
  const expoVer = Constants.expoConfig?.version;

  if (pkgVer && nativeVer) {
    return compareVersions(nativeVer, pkgVer) ? pkgVer : nativeVer;
  }
  return pkgVer || nativeVer || expoVer || '6.2.15';
};

export const CURRENT_VERSION = getResolvedVersion();
export const RELEASE_DATE = 'December 06, 2026';

export const getResolvedBuildNumber = (): string => {
  const appBuild = (appConfig as any)?.expo?.android?.versionCode;
  const nativeBuild = Application.nativeBuildVersion;
  const expoBuild = Constants.expoConfig?.android?.versionCode;

  const resolved = Math.max(
    Number(appBuild) || 0,
    Number(nativeBuild) || 0,
    Number(expoBuild) || 0,
    335,
  );
  return String(resolved);
};

export const BUILD_NUMBER = getResolvedBuildNumber();

export const CHANGELOG_CONTENT = `### 🌟 Vega Komix v6.2.15 Release Notes (Dec 06, 2026)

**Build:** 335 | **Target:** Android 6.0+ (ARM64 & Universal)

#### 🟢 Green Chapter-Update Strip & Bottom-Left \`+X\` Badge Fix
- **Bottom-Left \`+X\` Badge & Green Update Strip:** Restored the green left update strip and green border on updated comics and moved the \`+X\` new-chapters badge to the **bottom-left corner** so it never collides with top-right ratings or bottom-right chapter counts.
- **Fixed \`directLinks\` Update Detection:** Fixed \`libraryUpdateChecker.ts\` and \`ProviderManager.ts\` to unwrap \`meta.linkList[0].directLinks\` when counting chapters and recording snapshots, so multi-chapter comics from \`linkList\` providers accurately trigger the green strip and \`+X\` badge when new chapters arrive.

### 🌟 Vega Komix v6.2.14 Release Notes (Dec 06, 2026)

**Build:** 334 | **Target:** Android 6.0+ (ARM64 & Universal)

#### 🎨 Strict 2-Watermark Thumbnails & Settings Version Fix
- **Strict 2-Watermark Rule:** Thumbnails now strictly display only the top-right rating watermark (skipped when a comic has no rating) and bottom-right total chapters count (\`XCh\`), removing all extra top-left \`NEW\`/\`+X\`/rank badges and bottom-left type tags (\`MANGA\`/\`MANHWA\`/\`COMIC\`/\`DOUJIN\`). Continue Watching progress labels remain untouched.
- **Settings About Version Fix:** Updated \`Settings > About Vega Komix\` to display \`CURRENT_VERSION\` dynamically instead of stale \`Constants.expoConfig?.version\`.

### 🌟 Vega Komix v6.2.13 Release Notes (Dec 06, 2026)

**Build:** 333 | **Target:** Android 6.0+ (ARM64 & Universal)

#### 🎛️ Category Sort Toggles & Reader Navigation Fixes
- **3 Combinable Sort Toggles Across All Providers:** Added **Rating**, **Views**, and **📚 Ch+ (Multi-Chapters)** toggles to every category screen across all providers (no longer hidden when a provider omits ratings/views). Any 1, 2, or all 3 toggles can be active together, placing multi-chapter comics on top in decreasing chapter count order and preserving full pagination to the last page.
- **Zero-Flicker Portrait Exit:** Fixed the landscape-to-portrait flicker when pressing Back from Portrait mode while holding the phone horizontally.
- **Single-Press System Back Exit:** Fixed Android's swipe-up system Back button taking 2–3 presses to exit the reader while keeping system bars hidden during reading.

### 🌟 Vega Komix v6.2.12 Release Notes (Dec 06, 2026)

**Build:** 332 | **Target:** Android 6.0+ (ARM64 & Universal)

#### ⚡ Instant Chapter Preloading & Faster Content Loading
- **Info Screen Preload Fix:** Fixed a bug where \`Info.tsx\` only preloaded \`info.chapters\` (leaving \`linkList\` providers like Hentaiser, nHentai, HentaiFox, KingComix, 8Muses, E-Hentai, and Multporn without background preloading). Now \`derivedChapters\` triggers \`instantChapterLauncher\` immediately after metadata loads, so page lists and initial full-resolution images are already cached before tapping Start Reading.
- **Expanded Full-Res Preload Window:** Increased \`instantChapterLauncher\` initial lookahead from 4 to 6 full-resolution pages in parallel to absorb slow origin server latency without reducing image quality.

### 🌟 Vega Komix v6.2.11 Release Notes (Dec 06, 2026)

**Build:** 331 | **Target:** Android 6.0+ (ARM64 & Universal)

#### 🔧 Live Translator Transport & Retry-Loop Fix
- **Batched Native Fetch Translation:** Replaced short-timeout parallel \`axios\` calls with batched native \`fetch\` (7s timeout, max 8 bubbles/request) to eliminate mobile timeouts and Google GTX rate-limiting.
- **Working Fallback Chain:** Replaced dead/Cloudflare-blocked Lingva mirrors with Google Chrome Mirror (\`clients5.google.com\`) and \`MyMemory\` fallbacks, plus graceful handling of Pollinations AI rate limits.
- **Zero-Loop Error & Toast Handling:** Stopped auto-retrying errored pages on scroll/re-render and deduplicated fallback/error \`ToastAndroid\` alerts per chapter.

#### ⚡ Translator Reliability, Speed & Engine Visibility Overhaul
- **Zero-Restart Pipeline:** Eliminated the in-flight abort/restart loop when scrolling or streaming chapter pages, cutting page translation latency from 30–40s+ down to near-instant on cached/on-device scans.
- **Disk Cache & DoH OCR:** On-device ML Kit now reads directly from ExpoImage disk cache when available and uses the app's DohOkHttpFactory + apex-domain Referer/Cookie headers for blocked/hotlink-protected CDNs.
- **Resilient Fallbacks & Error Telemetry:** Added native JPEG compression before OCR.space fallback, fixed OCR.space CJK language codes, parallelized Lingva mirror racing, added Pollinations AI batch rescue, and surfaced live engine/fallback badges (A/文 ML, OCR, LG, LLM, ERR) + tap-to-retry error pills.
- **Manual Toggle & Source Language Fixes:** Respects manual [A/文] toggle on foreign-titled comics and translates unaccented dialogue when a specific source language is selected.

#### 🌐 On-Device ML Kit v2 Translator & Color-Matched Overlay (v6.2.9)
- **Instant On-Device OCR + Color Sampling:** Added native Android ML Kit Text Recognition v2 (Latin, Japanese, Korean, Chinese) with local background & ink color sampling, exact image-box alignment, and automatic fallback to Cloud OCR.space.
- **Google Translate-Style Text Replacement:** Completely covers original foreign text with matched local background colors and contrasting text, while preserving English text untouched.
- **Preferences Integration:** Added On-Device ML Kit + Neural engine, Auto Color-Match bubble style, expanded source languages, and wired Custom Endpoint & source language settings end-to-end.

#### 🔄 Orientation Switch Scroll Freeze Fix
- **Permanent Scroll Freedom:** Completely eliminated the stuck scroll freeze when rotating between portrait and landscape in Continuous (Webtoon) mode. Removed brittle list scroll locking and decoupled rotation effects from dynamic dependency invalidation.
- **Orientation Layout Stabilization:** Re-anchoring to the current page now occurs smoothly using stable indexed references without cancelling release timers or locking the native scroll responder.

#### 📄 PDF-Style Continuous Full-Document Zoom
- **Smooth Real-Time Scaling:** Pinch-to-zoom now scales the entire continuous comic canvas smoothly as one flat document (just like a PDF reader), replacing the jarring single-image swelling and snapping.
- **Two-Finger Pan Across Borders:** Drag with two fingers to inspect wide or magnified pages horizontally from edge to edge with resistance past borders.
- **Single-Finger Native Vertical Scroll:** Reserving two fingers for zoom/pan guarantees that 1-finger vertical dragging scrolls natively and smoothly through the chapter with zero gesture contention or hesitation.
- **1-Tap & Double-Tap Ergonomics:** Single tap cleanly toggles the HUD; double-tap smoothly toggles between 1.0x and 2.0x global zoom.

#### 🛡️ Page-by-Page Superimposition Elimination
- **Strict Viewport Clipping:** Fixed page container boundaries and applied strict overflow clipping to ensure magnified pages never leak, bleed, or superimpose over adjacent pages in horizontal paged mode.
- **Two-Finger Magnification Navigation:** Panning across magnified pages uses 2 fingers; single-finger swipe strictly turns pages, with gallery-style boundary advance when panning past the outer border.

#### 🪟 Floating Page Pill Smart Visibility
- **Automatic HUD Occlusion:** The floating page indicator pill automatically fades out when the top and bottom function bars (or settings drawer) are visible.
- **Persistent Reading Visibility:** Once the function bars hide into immersive reading, the pill smoothly transitions in and stays visible to show reading progress without getting in the way.`;

// handle check for update
export const checkForUpdate = async (
  setUpdateLoading: React.Dispatch<React.SetStateAction<boolean>>,
  autoDownload: boolean,
  showToast: boolean = true,
) => {
  setUpdateLoading(true);
  try {
    const res = await fetch(
      'https://api.github.com/repos/Manimanjar/vega-komix-app/releases/latest',
    );
    if (res.status === 403 || res.status === 429) {
      ToastAndroid.show(
        'GitHub API rate limit exceeded. Please wait a few minutes before trying again.',
        ToastAndroid.LONG,
      );
      setUpdateLoading(false);
      return;
    }
    if (!res.ok) {
      throw new Error(`GitHub release check failed with status ${res.status}`);
    }
    const data = await res.json();
    if (!data?.tag_name) {
      throw new Error('Invalid release data received from GitHub');
    }
    const localVersion = CURRENT_VERSION;
    if (compareVersions(localVersion, data.tag_name)) {
      ToastAndroid.show('New update available', ToastAndroid.SHORT);
      showAppDialog({
        title: `Update v${localVersion} -> ${data.tag_name}`,
        message: data.body,
        messageFormat: 'markdown',
        actions: [
          {label: 'Cancel'},
          {
            label: 'Update',
            variant: 'primary',
            onPress: () => {
              const targetKeyword = isTV ? 'tv' : 'mobile';
              const apkAsset =
                data?.assets?.find(
                  (asset: any) =>
                    asset.name?.endsWith('.apk') &&
                    asset.name?.toLowerCase().includes(targetKeyword),
                ) ||
                data?.assets?.find(
                  (asset: any) =>
                    asset.name?.endsWith('.apk') &&
                    asset.name?.toLowerCase().includes('universal'),
                ) ||
                data?.assets?.find((asset: any) =>
                  asset.name?.endsWith('.apk'),
                );
              return autoDownload && apkAsset
                ? downloadUpdate(apkAsset.browser_download_url, apkAsset.name)
                : Linking.openURL(data.html_url);
            },
          },
        ],
      });
      console.log(
        'local version',
        localVersion,
        'remote version',
        data?.tag_name,
      );
    } else {
      showToast && ToastAndroid.show('App is up to date', ToastAndroid.SHORT);
      console.log(
        'local version',
        localVersion,
        'remote version',
        data?.tag_name,
      );
    }
  } catch (error) {
    const isRateLimit =
      error instanceof Error &&
      error.message.toLowerCase().includes('rate limit');
    const msg = isRateLimit
      ? 'GitHub API rate limit exceeded. Please wait a few minutes before trying again.'
      : 'Failed to check for update';
    ToastAndroid.show(msg, ToastAndroid.SHORT);
    console.log('Update error', error);
  }
  setUpdateLoading(false);
};

const About = ({navigation}: any) => {
  const colors = useM3Colors();
  const backRef = useRef<View>(null);
  const autoDownloadRef = useRef<View>(null);
  const [backHandle, setBackHandle] = useState<number | null>(null);
  const [autoDownloadHandle, setAutoDownloadHandle] = useState<number | null>(null);
  const [updateLoading, setUpdateLoading] = useState(false);
  const [autoDownload, setAutoDownload] = useState(
    settingsStorage.isAutoDownloadEnabled(),
  );
  const [autoCheckUpdate, setAutoCheckUpdate] = useState<boolean>(
    settingsStorage.isAutoCheckUpdateEnabled(),
  );
  const [detailedLogging, setDetailedLoggingState] = useState(
    isDetailedLoggingEnabled,
  );
  const [exportingLogs, setExportingLogs] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  const handleClearLogs = async () => {
    setClearingLogs(true);
    try {
      await clearLogs();
      ToastAndroid.show('Logs cleared', ToastAndroid.SHORT);
    } catch (error: any) {
      ToastAndroid.show(error?.message || 'Could not clear logs', ToastAndroid.SHORT);
    } finally {
      setClearingLogs(false);
    }
  };

  const exportLogs = async () => {
    setExportingLogs(true);
    try {
      const device = useRemoteStore.getState().connectedDevice;
      await shareLogs(
        device
          ? `Receiver ${device.type}: ${[device.manufacturer, device.model, device.name]
              .filter(Boolean)
              .join(' ')}`
          : undefined,
      );
    } catch (error: any) {
      ToastAndroid.show(
        error?.message || 'Could not export logs',
        ToastAndroid.SHORT,
      );
    } finally {
      setExportingLogs(false);
    }
  };

  const [autoUploadWeekly, setAutoUploadWeekly] = useState(
    bugSentinel.isAutoUploadEnabled(),
  );
  const [uploadingBugs, setUploadingBugs] = useState(false);
  const [activeBugsCount, setActiveBugsCount] = useState(
    bugSentinel.getActiveBugs().length,
  );
  const [lastBugSyncStatus, setLastBugSyncStatus] = useState(
    bugSentinel.getLastUploadStatus(),
  );

  const handleUploadBugReport = async () => {
    setUploadingBugs(true);
    try {
      const result = await bugSentinel.uploadBugReportToGitHub(true);
      setActiveBugsCount(result.bugCount);
      setLastBugSyncStatus(bugSentinel.getLastUploadStatus());
      if (result.success) {
        ToastAndroid.show(
          `Bug report uploaded to GitHub (${result.bugCount} active bugs)`,
          ToastAndroid.LONG,
        );
      } else {
        ToastAndroid.show(
          `Upload note: ${result.error || 'Network error'}`,
          ToastAndroid.LONG,
        );
      }
    } catch (err: any) {
      ToastAndroid.show(
        err?.message || 'Failed to upload bug report',
        ToastAndroid.SHORT,
      );
    } finally {
      setUploadingBugs(false);
    }
  };

  const handleViewBugReport = () => {
    const bugs = bugSentinel.getActiveBugs();
    if (bugs.length === 0) {
      showAppDialog({
        title: 'Bug Sentinel — Clean Health',
        message:
          'Zero bugs, crashes, or severe UI lag incidents have been detected.\n\nAll app systems are running normally. Zero personal data or watch history is stored.',
        actions: [{label: 'OK', variant: 'primary'}],
      });
      return;
    }
    showAppDialog({
      title: `Bug Sentinel (${bugs.length} Active Bugs)`,
      message: `Latest Captured Issues:\n\n${bugs
        .slice(0, 5)
        .map(
          (b, i) =>
            `${i + 1}. [${b.severity}] ${b.title}\n   Hits: ${b.count} | Seen: ${b.lastSeen.substring(11, 19)}`,
        )
        .join('\n\n')}\n\nNote: All sensitive data, history, and titles are 100% stripped.`,
      actions: [{label: 'OK', variant: 'primary'}],
    });
  };

  const handleClearBugSentinel = () => {
    bugSentinel.clearAllBugs();
    setActiveBugsCount(0);
    setLastBugSyncStatus('Cleared');
    ToastAndroid.show('Bug telemetry cleared', ToastAndroid.SHORT);
  };

  // Register only while this screen is focused. A hidden screen in a
  // mounted tab or stack must not swallow back presses.
  useFocusEffect(
    useCallback(() => {
      if (!isTV) {
        return;
      }
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (navigation?.canGoBack?.()) {
          navigation.goBack();
          return true;
        }
        return false;
      });
      return () => sub.remove();
    }, [navigation]),
  );

  return (
    <TVFocusGuide autoFocus={true} trapFocusRight={true} trapFocusDown={true} style={{flex: 1}}>
      <ScrollView
        focusable={false}
        accessible={false}
        style={{flex: 1, backgroundColor: colors.background}}
        contentContainerStyle={{padding: 20, paddingBottom: 40}}
        showsVerticalScrollIndicator={false}>
        <View className="mb-7">
          <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: 12}}>
            <TVFocusable
              ref={backRef}
              onLayout={() => setBackHandle(findNodeHandle(backRef.current))}
              nextFocusDown={autoDownloadHandle}
              hasTVPreferredFocus={isTV}
              accessibilityLabel="Go back"
              accessibilityRole="button"
              onPress={() => navigation.goBack()}
              borderRadius={22}
              style={{
                alignItems: 'center',
                height: 44,
                justifyContent: 'center',
                marginRight: 10,
                width: 44,
              }}>
              <MaterialCommunityIcons
                name="arrow-left"
                size={28}
                color={colors.onBackground}
              />
            </TVFocusable>
            <AppText
              role="headlineLargeEmphasized"
              className="text-m3-on-background">
              About Vega Komix
            </AppText>
          </View>
          <AppText role="bodyLarge" className="mt-1 text-m3-on-surface-variant">
            The premier zero-latency comic, manga, manhwa & doujinshi reader for Android
          </AppText>
          <View style={{flexDirection: 'row', alignItems: 'center', marginTop: 10, flexWrap: 'wrap', gap: 8}}>
            <View
              style={{
                backgroundColor: colors.primaryContainer,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 12,
              }}>
              <AppText
                role="labelSmall"
                style={{color: colors.onPrimaryContainer, fontWeight: '700'}}>
                v{CURRENT_VERSION}
              </AppText>
            </View>
            <View
              style={{
                backgroundColor: colors.surfaceContainerHigh,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 12,
              }}>
              <AppText
                role="labelSmall"
                style={{color: colors.onSurfaceVariant}}>
                Updated {RELEASE_DATE}
              </AppText>
            </View>
          </View>
        </View>

        <SettingsSection title="App & Release Information">
          <SettingsRow
            title="App Version"
            description={`Vega Komix v${CURRENT_VERSION} (Build ${BUILD_NUMBER})`}
            icon="tag-outline"
          />
          <SettingsRow
            title="Release Date"
            description={RELEASE_DATE}
            icon="calendar-clock-outline"
          />
          <SettingsRow
            title="Build Target"
            description="Android 6.0+ (ARM64 & Universal)"
            icon="android"
          />
          <SettingsRow
            title={`What's New in v${CURRENT_VERSION} (Changelog)`}
            description="Tap to view complete release notes & changelog"
            icon="clipboard-text-outline"
            divider={Constants.expoConfig?.extra?.isPlayStore}
            onPress={() => {
              showAppDialog({
                title: `Vega Komix v${CURRENT_VERSION} Changelog`,
                message: CHANGELOG_CONTENT,
                messageFormat: 'markdown',
                actions: [{label: 'Close', variant: 'primary'}],
              });
            }}
          />

          {!Constants.expoConfig?.extra?.isPlayStore && (
            <>
              <SettingsSwitchRow
                ref={autoDownloadRef}
                nextFocusUp={backHandle}
                title="Auto install updates"
                description="Download and install new releases automatically"
                value={autoDownload}
                onValueChange={next => {
                  setAutoDownload(next);
                  settingsStorage.setAutoDownloadEnabled(next);
                }}
              />
              <SettingsSwitchRow
                title="Check on startup"
                description="Look for a new release when Vega Komix opens"
                value={autoCheckUpdate}
                onValueChange={next => {
                  setAutoCheckUpdate(next);
                  settingsStorage.setAutoCheckUpdateEnabled(next);
                }}
              />
              <SettingsRow
                title="Check for updates"
                description="Compare this build with the latest release"
                icon="update"
                divider={false}
                trailing={
                  updateLoading ? <LoadingIndicator size={14} /> : undefined
                }
                onPress={
                  updateLoading
                    ? undefined
                    : () => checkForUpdate(setUpdateLoading, autoDownload, true)
                }
              />
            </>
          )}
        </SettingsSection>

        <SettingsSection title="Key Features">
          <SettingsRow
            title="Zero-Key AI Live Translation"
            description="Offline & Public OCR speech bubble extraction and auto-translation with spatial clustering"
            icon="translate"
          />
          <SettingsRow
            title="Turbo Reader"
            description="Continuous Webtoon & Page by Page with Western Reading Flow & Smart Zoom"
            icon="book-open-page-variant"
          />
          <SettingsRow
            title="CBZ Comic Downloader"
            description="High-speed offline chapter archiving in standard .cbz format"
            icon="folder-zip-outline"
          />
          <SettingsRow
            title="Network Bypass Engine"
            description="Built-in Cloudflare WARP, ByeDPI anti-DPI, and DNS over HTTPS"
            icon="shield-check-outline"
          />
          <SettingsRow
            title="Dynamic Domain Auto-Resolver"
            description="Auto-rewrites dead and blocked provider domains using live mirror pools"
            icon="web-sync"
            divider={false}
          />
        </SettingsSection>

        {!isTV && (
          <SettingsSection title="Troubleshooting & Telemetry">
            <SettingsSwitchRow
              title="Detailed logging"
              description="Records more detail for bug reports. Keeps up to 2 MB of logs. Turns off after 24 hours."
              value={detailedLogging}
              onValueChange={next => {
                setDetailedLoggingState(next);
                setDetailedLogging(next);
              }}
            />
            <SettingsRow
              title="Export raw logs"
              description="Share recent app logs with the developer. Links and sign-in data are removed."
              icon="file-document-outline"
              trailing={
                exportingLogs ? <LoadingIndicator size={14} /> : undefined
              }
              onPress={exportingLogs || clearingLogs ? undefined : exportLogs}
            />
            <SettingsRow
              title="Clear raw logs"
              description="Clear old logs before reproducing a problem."
              icon="delete-outline"
              trailing={clearingLogs ? <LoadingIndicator size={14} /> : undefined}
              onPress={clearingLogs || exportingLogs ? undefined : handleClearLogs}
            />
            <SettingsSwitchRow
              title="Weekly auto-upload to GitHub"
              description="Automatically uploads sanitized error and lag diagnostics to GitHub weekly."
              value={autoUploadWeekly}
              onValueChange={next => {
                setAutoUploadWeekly(next);
                bugSentinel.setAutoUploadEnabled(next);
              }}
            />
            <SettingsRow
              title="Upload bug report to GitHub now"
              description={lastBugSyncStatus || `${activeBugsCount} active bug(s) recorded`}
              icon="github"
              trailing={uploadingBugs ? <LoadingIndicator size={14} /> : undefined}
              onPress={uploadingBugs ? undefined : handleUploadBugReport}
            />
            <SettingsRow
              title="View captured bug report"
              description={`${activeBugsCount} active bug(s) recorded • Zero private data`}
              icon="bug-outline"
              onPress={handleViewBugReport}
            />
            <SettingsRow
              title="Clear bug telemetry"
              description="Reset local bug registry and counters."
              icon="trash-can-outline"
              divider={false}
              onPress={handleClearBugSentinel}
            />
          </SettingsSection>
        )}
      </ScrollView>
    </TVFocusGuide>
  );
};

export default About;
