import {normalizePlayerControlStyle, PlayerControlStyle} from '../player/controlStyle';
import {mainStorage} from './StorageService';
import {normalizePlayerControlLayout, PlayerControlLayout, PlayerControlId, PLAYER_CONTROL_IDS} from '../player/controlLayout';
import {
  DownloadLocationConfig,
  getDownloadLocationDisplayValue,
  parseDownloadLocation,
  serializeDownloadLocation,
} from '../downloadLocation';

/**
 * Storage keys for settings
 */
export type VerificationWindowPolicy = 'ask' | 'allow' | 'block';

export enum SettingsKeys {
  // UI preferences
  PRIMARY_COLOR = 'primaryColor',
  IS_CUSTOM_THEME = 'isCustomTheme',
  SHOW_TAB_BAR_LABELS = 'showTabBarLabels',
  HIDE_DOWNLOADS_TAB = 'hideDownloadsTab',
  SHOW_CONTINUE_WATCHING = 'showContinueWatching',
  CUSTOM_COLOR = 'customColor',
  ACCENT_SOURCE = 'accentSource',
  LAUNCHER_ICON = 'launcherIcon',
  DYNAMIC_INFO_ACCENT = 'dynamicInfoAccent',
  // Feedback settings
  HAPTIC_FEEDBACK = 'hapticFeedback',
  NOTIFICATIONS_ENABLED = 'notificationsEnabled',

  // Update settings
  AUTO_CHECK_UPDATE = 'autoCheckUpdate',
  AUTO_DOWNLOAD = 'autoDownload',
  AUTO_UPDATE_PROVIDERS = 'autoUpdateProviders',
  VERIFICATION_WINDOWS = 'verificationWindows',

  // Player settings
  SHOW_MEDIA_CONTROLS = 'showMediaControls',
  SHOW_HAMBURGER_MENU = 'showHamburgerMenu',
  HIDE_SEEK_BUTTONS = 'hideSeekButtons',
  SHOW_PLAYER_EPISODE_SIDEBAR = 'showPlayerEpisodeSidebar',
  AUTO_PLAY_NEXT_EPISODE = 'autoPlayNextEpisode',
  SHOW_SLEEP_TIMER = 'showSleepTimer',
  SHOW_TIME_REMAINING = 'showTimeRemaining',
  AMBIENT_VIDEO = 'ambientVideo',
  AMBIENT_INTENSITY = 'ambientIntensity',
  AMBIENT_SPREAD = 'ambientSpread',
  AMBIENT_RESPONSE = 'ambientResponseMs',
  ENABLE_2X_GESTURE = 'enable2xGesture',
  ENABLE_SWIPE_GESTURE = 'enableSwipeGesture',
  ENABLE_VOLUME_BOOST = 'enableVolumeBoost',
  FORWARD_BUFFER_MB = 'forwardBufferMB',
  BACK_BUFFER_MB = 'backBufferMB',
  SEEK_INTERVAL = 'seekInterval',
  PLAYBACK_SPEED = 'playbackSpeed',
  DEFAULT_RESIZE_MODE = 'defaultResizeMode',
  PLAYER_CONTROL_LAYOUT = 'playerControlLayout',
  PLAYER_CONTROL_STYLE = 'playerControlStyle',
  HIDDEN_PLAYER_CONTROLS = 'hiddenPlayerControls',

  // Provider list order picked in the provider drawer
  PROVIDER_ORDER = 'providerOrder',

  // Download settings
  DOWNLOAD_LOCATION = 'downloadLocation',
  DOWNLOAD_CONCURRENCY = 'downloadConcurrency',
  AUTO_DOWNLOAD_SERVER_FALLBACK = 'autoDownloadServerFallback',
  DOWNLOAD_CONNECTIONS = 'downloadConnections',
  PARALLEL_STREAMING = 'parallelStreaming',
  EXPORT_AS_CBZ = 'exportAsCbz',

  // Subtitle settings
  SUBTITLE_FONT_SIZE = 'subtitleFontSize',
  SUBTITLE_OPACITY = 'subtitleOpacity',
  SUBTITLE_TEXT_OPACITY = 'subtitleTextOpacity',
  SUBTITLE_BOTTOM_PADDING = 'subtitleBottomPadding',
  SUBTITLE_TEXT_COLOR = 'subtitleTextColor',
  SUBTITLE_FONT_FAMILY = 'subtitleFontFamily',
  SUBTITLE_EDGE_TYPE = 'subtitleEdgeType',
  SUBTITLE_EDGE_COLOR = 'subtitleEdgeColor',
  SUBTITLE_OUTLINE_WIDTH = 'subtitleOutlineWidth',

  LIST_VIEW_TYPE = 'viewType',

  // Telemetry (privacy)
  TELEMETRY_OPT_IN = 'telemetryOptIn',

  // Metadata services
  TMDB_API_KEY = 'tmdbApiKey',
  TMDB_API_KEY_REVISION = 'tmdbApiKeyRevision',

  // DNS over HTTPS
  DOH_ENABLED = 'dohEnabled',
  DOH_PROVIDER = 'dohProvider',
  DOH_CUSTOM_URL = 'dohCustomUrl',

  // Cloudflare WARP
  WARP_ENABLED = 'warpEnabled',

  // ByeDPI Anti-DPI
  BYEDPI_ENABLED = 'byedpiEnabled',
  BYEDPI_CMD_ARGS = 'byedpiCmdArgs',

  // Webview
  SKIP_IN_APP_WEBVIEW = 'skipInAppWebview',

  // Remote Playback
  ALWAYS_CAST_MODE = 'alwaysCastMode',
  ASK_LOCAL_FILE_FIRST = 'askLocalFileFirst',
  TORRENT_FULL_DOWNLOAD = 'torrentFullDownload',

  // VegaSync
  SYNC_ENABLED = 'syncEnabled',

  // Vega Komix: Reader & Page Settings
  DEFAULT_READING_MODE = 'defaultReadingMode',
  PAGE_FIT = 'pageFit',
  READER_BG_COLOR = 'readerBgColor',
  TAP_ZONES_ENABLED = 'tapZonesEnabled',
  VOLUME_KEYS_ENABLED = 'volumeKeysEnabled',
  KEEP_AWAKE_ENABLED = 'keepAwakeEnabled',
  PAGE_NUMBER_PILL_ENABLED = 'pageNumberPillEnabled',
  AUTO_ADVANCE_CHAPTER = 'autoAdvanceChapter',
  IMAGE_QUALITY = 'imageQuality',
  TURBO_PRELOAD_COUNT = 'turboPreloadCount',
  AUTO_CROP_MARGINS = 'autoCropMargins',

  // Vega Komix: AI Translator & Language
  ENABLE_LIVE_TRANSLATOR_BUTTON = 'enableLiveTranslatorButton',
  AUTO_START_READER_TRANSLATOR = 'autoStartReaderTranslator',
  DEFAULT_LIVE_TRANSLATION = 'defaultLiveTranslation',
  TRANSLATION_SOURCE_LANG = 'translationSourceLang',
  TRANSLATION_TARGET_LANG = 'translationTargetLang',
  TRANSLATION_ENGINE = 'translationEngine',
  CLOUD_OCR_FALLBACK_ENABLED = 'cloudOcrFallbackEnabled',
  OCR_SPACE_API_KEY = 'ocrSpaceApiKey',
  CUSTOM_LLM_URL = 'customLlmUrl',
  CUSTOM_LLM_API_KEY = 'customLlmApiKey',
  TRANSLATION_BUBBLE_STYLE = 'translationBubbleStyle',

  // Vega Komix: Provider & Resolver Settings
  PROVIDER_MANIFEST_URL = 'providerManifestUrl',
  AUTO_DOMAIN_RESOLVER_ENABLED = 'autoDomainResolverEnabled',
  SINGLE_ROOM_COLLECTOR_ENABLED = 'singleRoomCollectorEnabled',
  HIDE_DUPLICATE_POSTS = 'hideDuplicatePosts',

  // Vega Komix: Download Format
  CBZ_DOWNLOAD_FORMAT = 'cbzDownloadFormat',

  // Vega Komix: Privacy & Security
  BIOMETRIC_LOCK_ENABLED = 'biometricLockEnabled',
  BIOMETRIC_LOCK_TIMEOUT = 'biometricLockTimeout',
  MASK_IN_RECENTS = 'maskInRecents',

  // Vega Komix: Image Rendering Performance
  HIGH_QUALITY_RENDERING = 'highQualityRendering',
}

/**
 * Settings storage manager
 */
/**
 * Buffer size choices in MB. Size, not time: a minute of a 50 GB remux is far
 * bigger than a minute of a small encode. The patched native load control
 * enforces both caps (and never exceeds 35% of the app heap).
 */
export const BUFFER_LIMITS = {
  forwardMin: 16,
  forwardMax: 256,
  backMax: 128,
  step: 16,
} as const;
/** Connections one download may open; servers that refuse extra ones lower it. */
export const MIN_DOWNLOAD_CONNECTIONS = 1;
export const MAX_DOWNLOAD_CONNECTIONS = 16;
const DEFAULT_DOWNLOAD_CONNECTIONS = 4;

const isValidConnectionCount = (value: number | undefined): value is number =>
  Number.isInteger(value) &&
  (value as number) >= MIN_DOWNLOAD_CONNECTIONS &&
  (value as number) <= MAX_DOWNLOAD_CONNECTIONS;

/** Seek steps in seconds, from 5 to 90 in increments of 5. */
export const SEEK_INTERVAL_OPTIONS = [
  5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90,
] as const;
const DEFAULT_SEEK_INTERVAL = 10;

const isValidSeekInterval = (value: number | undefined): value is number =>
  (SEEK_INTERVAL_OPTIONS as readonly number[]).includes(value as number);
/** Speeds offered by the player speed picker. */
export const PLAYBACK_SPEEDS = [
  0.25, 0.5, 0.75, 1.0, 1.25, 1.35, 1.5, 1.75, 2,
] as const;
export const PLAYBACK_SPEED_MIN = 0.25;
export const PLAYBACK_SPEED_MAX = 2;
export const PLAYBACK_SPEED_STEP = 0.05;
const DEFAULT_PLAYBACK_SPEED = 1.0;

/** Video fit modes in the order the player button cycles through them. */
export const PLAYER_RESIZE_MODES = [
  {mode: 'none', label: 'Fit'},
  {mode: 'cover', label: 'Cover'},
  {mode: 'stretch', label: 'Stretch'},
  {mode: 'contain', label: 'Contain'},
] as const;
export type PlayerResizeMode = (typeof PLAYER_RESIZE_MODES)[number]['mode'];
const DEFAULT_RESIZE_MODE: PlayerResizeMode = 'none';

const isPlayerResizeMode = (value: unknown): value is PlayerResizeMode =>
  PLAYER_RESIZE_MODES.some(option => option.mode === value);

const isAllowedPlaybackSpeed = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= PLAYBACK_SPEED_MIN && value <= PLAYBACK_SPEED_MAX &&
  Math.abs(value / PLAYBACK_SPEED_STEP - Math.round(value / PLAYBACK_SPEED_STEP)) < 1e-6;

const DEFAULT_FORWARD_BUFFER_MB = 64;
const DEFAULT_BACK_BUFFER_MB = 0;

/** Rounds to the slider step and clamps; falls back for missing values. */
const clampBufferMB = (
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const stepped = Math.round(value / BUFFER_LIMITS.step) * BUFFER_LIMITS.step;
  return Math.min(Math.max(stepped, min), max);
};

export class SettingsStorage {
  getVerificationWindowPolicy(): VerificationWindowPolicy {
    const value = mainStorage.getString(SettingsKeys.VERIFICATION_WINDOWS);
    return value === 'allow' || value === 'block' ? value : 'ask';
  }

  setVerificationWindowPolicy(value: VerificationWindowPolicy): void {
    mainStorage.setString(SettingsKeys.VERIFICATION_WINDOWS, value);
  }

  isAlwaysCastMode(): boolean {
    return mainStorage.getBool(SettingsKeys.ALWAYS_CAST_MODE);
  }

  setAlwaysCastMode(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.ALWAYS_CAST_MODE, enabled);
  }

  /**
   * Opt-in (off by default): when on, tapping a movie/episode first offers to
   * play a file from this device, and only loads online streams if the user
   * declines.
   */
  isAskLocalFileFirst(): boolean {
    return mainStorage.getBool(SettingsKeys.ASK_LOCAL_FILE_FIRST, false);
  }

  setAskLocalFileFirst(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.ASK_LOCAL_FILE_FIRST, enabled);
  }

  /** Off: a torrent downloads only about a minute ahead of playback. */
  isTorrentFullDownload(): boolean {
    return mainStorage.getBool(SettingsKeys.TORRENT_FULL_DOWNLOAD, true);
  }

  setTorrentFullDownload(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.TORRENT_FULL_DOWNLOAD, enabled);
  }

  isSyncEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.SYNC_ENABLED, true);
  }

  setSyncEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.SYNC_ENABLED, enabled);
  }

  // Theme settings
  getPrimaryColor(): string {
    return mainStorage.getString(SettingsKeys.PRIMARY_COLOR) || '#FFFFFF';
  }

  setPrimaryColor(color: string): void {
    mainStorage.setString(SettingsKeys.PRIMARY_COLOR, color);
  }

  isCustomTheme(): boolean {
    return mainStorage.getBool(SettingsKeys.IS_CUSTOM_THEME);
  }

  setCustomTheme(isCustom: boolean): void {
    mainStorage.setBool(SettingsKeys.IS_CUSTOM_THEME, isCustom);
  }

  getCustomColor(): string {
    return mainStorage.getString(SettingsKeys.CUSTOM_COLOR) || '#FFFFFF';
  }

  setCustomColor(color: string): void {
    mainStorage.setString(SettingsKeys.CUSTOM_COLOR, color);
  }

  /**
   * Accent source for the Material 3 palette. `wallpaper` follows Material You
   * (Android 12+), `custom` derives the palette from the stored seed color.
   */
  getAccentSource(): 'wallpaper' | 'custom' {
    return mainStorage.getString(SettingsKeys.ACCENT_SOURCE) === 'wallpaper'
      ? 'wallpaper'
      : 'custom';
  }

  setAccentSource(source: 'wallpaper' | 'custom'): void {
    mainStorage.setString(SettingsKeys.ACCENT_SOURCE, source);
  }

  isDynamicInfoAccentEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.DYNAMIC_INFO_ACCENT, true);
  }

  setDynamicInfoAccentEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.DYNAMIC_INFO_ACCENT, enabled);
  }

  getLauncherIcon(): 'white' | 'tomato' | 'gray' | 'blue' | 'lavender' {
    const icon = mainStorage.getString(SettingsKeys.LAUNCHER_ICON);
    return icon === 'white' ||
      icon === 'gray' ||
      icon === 'blue' ||
      icon === 'lavender'
      ? icon
      : 'white';
  }

  setLauncherIcon(
    icon: 'white' | 'tomato' | 'gray' | 'blue' | 'lavender',
  ): void {
    mainStorage.setString(SettingsKeys.LAUNCHER_ICON, icon);
  }

  // UI preferences
  showTabBarLabels(): boolean {
    return mainStorage.getBool(SettingsKeys.SHOW_TAB_BAR_LABELS, true);
  }

  setShowTabBarLabels(show: boolean): void {
    mainStorage.setBool(SettingsKeys.SHOW_TAB_BAR_LABELS, show);
  }

  hideDownloadsTab(): boolean {
    return mainStorage.getBool(SettingsKeys.HIDE_DOWNLOADS_TAB, false);
  }

  setHideDownloadsTab(hide: boolean): void {
    mainStorage.setBool(SettingsKeys.HIDE_DOWNLOADS_TAB, hide);
  }

  /** Continue watching row on Home. Playback positions are saved either way. */
  showContinueWatching(): boolean {
    return mainStorage.getBool(SettingsKeys.SHOW_CONTINUE_WATCHING, true);
  }

  setShowContinueWatching(show: boolean): void {
    mainStorage.setBool(SettingsKeys.SHOW_CONTINUE_WATCHING, show);
  }

  isHapticFeedbackEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.HAPTIC_FEEDBACK, true);
  }
  setHapticFeedbackEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.HAPTIC_FEEDBACK, enabled);
  }

  isNotificationsEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.NOTIFICATIONS_ENABLED, true);
  }

  setNotificationsEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.NOTIFICATIONS_ENABLED, enabled);
  }

  // Update settings
  isAutoCheckUpdateEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.AUTO_CHECK_UPDATE, true);
  }

  isProviderAutoUpdateEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.AUTO_UPDATE_PROVIDERS, true);
  }

  setProviderAutoUpdateEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_UPDATE_PROVIDERS, enabled);
  }

  setAutoCheckUpdateEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_CHECK_UPDATE, enabled);
  }

  isAutoDownloadEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.AUTO_DOWNLOAD, false);
  }

  setAutoDownloadEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_DOWNLOAD, enabled);
  }

  // Player settings
  showMediaControls(): boolean {
    return mainStorage.getBool(SettingsKeys.SHOW_MEDIA_CONTROLS, true);
  }

  setShowMediaControls(show: boolean): void {
    mainStorage.setBool(SettingsKeys.SHOW_MEDIA_CONTROLS, show);
  }

  showHamburgerMenu(): boolean {
    return mainStorage.getBool(SettingsKeys.SHOW_HAMBURGER_MENU, true);
  }

  setShowHamburgerMenu(show: boolean): void {
    mainStorage.setBool(SettingsKeys.SHOW_HAMBURGER_MENU, show);
  }

  hideSeekButtons(): boolean {
    return mainStorage.getBool(SettingsKeys.HIDE_SEEK_BUTTONS, false);
  }

  setHideSeekButtons(hide: boolean): void {
    mainStorage.setBool(SettingsKeys.HIDE_SEEK_BUTTONS, hide);
  }

  showPlayerEpisodeSidebar(): boolean {
    return mainStorage.getBool(SettingsKeys.SHOW_PLAYER_EPISODE_SIDEBAR, true);
  }

  setShowPlayerEpisodeSidebar(show: boolean): void {
    mainStorage.setBool(SettingsKeys.SHOW_PLAYER_EPISODE_SIDEBAR, show);
  }

  isAutoPlayNextEpisodeEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.AUTO_PLAY_NEXT_EPISODE, true);
  }

  setAutoPlayNextEpisode(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_PLAY_NEXT_EPISODE, enabled);
  }

  isAmbientVideoEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.AMBIENT_VIDEO, false);
  }

  setAmbientVideoEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AMBIENT_VIDEO, enabled);
  }

  getAmbientIntensity(): number {
    const value = mainStorage.getNumber(SettingsKeys.AMBIENT_INTENSITY);
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.35;
  }

  setAmbientIntensity(value: number): void {
    if (Number.isFinite(value)) mainStorage.setNumber(SettingsKeys.AMBIENT_INTENSITY, Math.max(0, Math.min(1, value)));
  }

  getAmbientSpread(): number {
    const value = mainStorage.getNumber(SettingsKeys.AMBIENT_SPREAD);
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0.1, Math.min(3, value)) : 1;
  }

  setAmbientSpread(value: number): void {
    if (Number.isFinite(value)) mainStorage.setNumber(SettingsKeys.AMBIENT_SPREAD, Math.max(0.1, Math.min(3, value)));
  }

  getAmbientResponseMs(): number {
    const value = mainStorage.getNumber(SettingsKeys.AMBIENT_RESPONSE);
    return typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(16, Math.min(1000, value))) : 220;
  }

  setAmbientResponseMs(value: number): void {
    if (Number.isFinite(value)) mainStorage.setNumber(SettingsKeys.AMBIENT_RESPONSE, Math.round(Math.max(16, Math.min(1000, value))));
  }

  showSleepTimer(): boolean {
    return mainStorage.getBool(SettingsKeys.SHOW_SLEEP_TIMER, true);
  }

  setShowSleepTimer(show: boolean): void {
    mainStorage.setBool(SettingsKeys.SHOW_SLEEP_TIMER, show);
  }

  isShowTimeRemaining(): boolean {
    return mainStorage.getBool(SettingsKeys.SHOW_TIME_REMAINING, false);
  }

  setShowTimeRemaining(show: boolean): void {
    mainStorage.setBool(SettingsKeys.SHOW_TIME_REMAINING, show);
  }

  isEnable2xGestureEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.ENABLE_2X_GESTURE, false);
  }

  setEnable2xGesture(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.ENABLE_2X_GESTURE, enabled);
  }

  isSwipeGestureEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.ENABLE_SWIPE_GESTURE, true);
  }

  setSwipeGestureEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.ENABLE_SWIPE_GESTURE, enabled);
  }

  isVolumeBoostEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.ENABLE_VOLUME_BOOST, true);
  }

  setVolumeBoostEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.ENABLE_VOLUME_BOOST, enabled);
  }

  getSeekInterval(): number {
    const value = mainStorage.getNumber(SettingsKeys.SEEK_INTERVAL);
    return isValidSeekInterval(value) ? value : DEFAULT_SEEK_INTERVAL;
  }

  setSeekInterval(seconds: number): void {
    if (isValidSeekInterval(seconds)) {
      mainStorage.setNumber(SettingsKeys.SEEK_INTERVAL, seconds);
    }
  }

  /** Installed provider keys in the user's order (see providerOrderKey). */
  getProviderOrder(): string[] {
    return mainStorage.getArray<string>(SettingsKeys.PROVIDER_ORDER) || [];
  }

  setProviderOrder(keys: string[]): void {
    mainStorage.setArray(SettingsKeys.PROVIDER_ORDER, keys);
  }

  getDownloadLocationConfig(): DownloadLocationConfig | null {
    return parseDownloadLocation(
      mainStorage.getString(SettingsKeys.DOWNLOAD_LOCATION),
    );
  }

  getDownloadLocation(): string {
    return getDownloadLocationDisplayValue(this.getDownloadLocationConfig());
  }

  setDownloadLocation(location: DownloadLocationConfig): void {
    mainStorage.setString(
      SettingsKeys.DOWNLOAD_LOCATION,
      serializeDownloadLocation(location),
    );
  }

  resetDownloadLocation(): void {
    mainStorage.delete(SettingsKeys.DOWNLOAD_LOCATION);
  }

  getForwardBufferMB(): number {
    return clampBufferMB(
      mainStorage.getNumber(SettingsKeys.FORWARD_BUFFER_MB),
      BUFFER_LIMITS.forwardMin,
      BUFFER_LIMITS.forwardMax,
      DEFAULT_FORWARD_BUFFER_MB,
    );
  }

  setForwardBufferMB(mb: number): void {
    mainStorage.setNumber(
      SettingsKeys.FORWARD_BUFFER_MB,
      clampBufferMB(
        mb,
        BUFFER_LIMITS.forwardMin,
        BUFFER_LIMITS.forwardMax,
        DEFAULT_FORWARD_BUFFER_MB,
      ),
    );
  }

  getBackBufferMB(): number {
    return clampBufferMB(
      mainStorage.getNumber(SettingsKeys.BACK_BUFFER_MB),
      0,
      BUFFER_LIMITS.backMax,
      DEFAULT_BACK_BUFFER_MB,
    );
  }

  setBackBufferMB(mb: number): void {
    mainStorage.setNumber(
      SettingsKeys.BACK_BUFFER_MB,
      clampBufferMB(mb, 0, BUFFER_LIMITS.backMax, DEFAULT_BACK_BUFFER_MB),
    );
  }

  getPlaybackSpeed(): number {
    const value = mainStorage.getNumber(SettingsKeys.PLAYBACK_SPEED);
    return isAllowedPlaybackSpeed(value) ? value : DEFAULT_PLAYBACK_SPEED;
  }

  getPlayerControlStyle(): PlayerControlStyle {
    try {
      return normalizePlayerControlStyle(JSON.parse(mainStorage.getString(SettingsKeys.PLAYER_CONTROL_STYLE) || 'null'));
    } catch {
      return normalizePlayerControlStyle(null);
    }
  }

  setPlayerControlStyle(style: PlayerControlStyle): void {
    mainStorage.setString(SettingsKeys.PLAYER_CONTROL_STYLE, JSON.stringify(normalizePlayerControlStyle(style)));
  }

  getPlayerControlLayout(): PlayerControlLayout {
    try {
      return normalizePlayerControlLayout(JSON.parse(mainStorage.getString(SettingsKeys.PLAYER_CONTROL_LAYOUT) || 'null'));
    } catch {
      return normalizePlayerControlLayout(null);
    }
  }

  getHiddenPlayerControls(): PlayerControlId[] {
    const saved = mainStorage.getArray<string>(SettingsKeys.HIDDEN_PLAYER_CONTROLS) || [];
    const hidden = new Set<PlayerControlId>((Array.isArray(saved) ? saved : []).filter(id =>
      PLAYER_CONTROL_IDS.includes(id as PlayerControlId) && id !== 'sleep' && id !== 'episodes',
    ) as PlayerControlId[]);
    // Preserve the legacy visibility keys used by existing backups and Arrange.
    if (!this.showSleepTimer()) hidden.add('sleep');
    if (!this.showPlayerEpisodeSidebar()) hidden.add('episodes');
    return [...hidden];
  }

  setHiddenPlayerControls(hidden: PlayerControlId[]): void {
    const ids = new Set(hidden.filter(id => PLAYER_CONTROL_IDS.includes(id)));
    this.setShowSleepTimer(!ids.has('sleep'));
    this.setShowPlayerEpisodeSidebar(!ids.has('episodes'));
    mainStorage.setArray(SettingsKeys.HIDDEN_PLAYER_CONTROLS, [...ids].filter(id => id !== 'sleep' && id !== 'episodes'));
  }

  setPlayerControlLayout(layout: PlayerControlLayout): void {
    mainStorage.setString(SettingsKeys.PLAYER_CONTROL_LAYOUT, JSON.stringify(normalizePlayerControlLayout(layout)));
  }

  setPlaybackSpeed(speed: number): void {
    if (isAllowedPlaybackSpeed(speed)) {
      mainStorage.setNumber(SettingsKeys.PLAYBACK_SPEED, speed);
    }
  }

  getDefaultResizeMode(): PlayerResizeMode {
    const value = mainStorage.getString(SettingsKeys.DEFAULT_RESIZE_MODE);
    return isPlayerResizeMode(value) ? value : DEFAULT_RESIZE_MODE;
  }

  setDefaultResizeMode(mode: PlayerResizeMode): void {
    if (isPlayerResizeMode(mode)) {
      mainStorage.setString(SettingsKeys.DEFAULT_RESIZE_MODE, mode);
    }
  }

  getDownloadConcurrency(): number {
    const value = mainStorage.getNumber(SettingsKeys.DOWNLOAD_CONCURRENCY);
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(Math.max(Math.round(value), 1), 6)
      : 4;
  }

  isAutoDownloadServerFallbackEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.AUTO_DOWNLOAD_SERVER_FALLBACK, true);
  }

  setAutoDownloadServerFallbackEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_DOWNLOAD_SERVER_FALLBACK, enabled);
  }

  setDownloadConcurrency(value: number): void {
    mainStorage.setNumber(
      SettingsKeys.DOWNLOAD_CONCURRENCY,
      Math.min(Math.max(Math.round(value), 1), 6),
    );
  }

  isExportAsCbzEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.EXPORT_AS_CBZ, false);
  }

  setExportAsCbzEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.EXPORT_AS_CBZ, enabled);
  }

  getDownloadConnections(): number {
    const value = mainStorage.getNumber(SettingsKeys.DOWNLOAD_CONNECTIONS);
    return isValidConnectionCount(value) ? value : DEFAULT_DOWNLOAD_CONNECTIONS;
  }

  setDownloadConnections(value: number): void {
    if (isValidConnectionCount(value)) {
      mainStorage.setNumber(SettingsKeys.DOWNLOAD_CONNECTIONS, value);
    }
  }

  getParallelStreaming(): boolean {
    return mainStorage.getBool(SettingsKeys.PARALLEL_STREAMING, false);
  }

  setParallelStreaming(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.PARALLEL_STREAMING, enabled);
  }

  // Subtitle settings
  getSubtitleFontSize(): number {
    return mainStorage.getNumber(SettingsKeys.SUBTITLE_FONT_SIZE) ?? 16;
  }

  setSubtitleFontSize(size: number): void {
    mainStorage.setNumber(SettingsKeys.SUBTITLE_FONT_SIZE, size);
  }

  getSubtitleOpacity(): number {
    const opacityStr = mainStorage.getString(SettingsKeys.SUBTITLE_OPACITY);
    return opacityStr !== undefined && opacityStr !== ''
      ? parseFloat(opacityStr)
      : 1;
  }

  setSubtitleOpacity(opacity: number): void {
    mainStorage.setString(SettingsKeys.SUBTITLE_OPACITY, opacity.toString());
  }

  getSubtitleTextOpacity(): number {
    const value = mainStorage.getNumber(SettingsKeys.SUBTITLE_TEXT_OPACITY);
    return typeof value === 'number' && Number.isFinite(value)
      ? Math.min(Math.max(value, 0.2), 1)
      : 1;
  }

  setSubtitleTextOpacity(opacity: number): void {
    mainStorage.setNumber(
      SettingsKeys.SUBTITLE_TEXT_OPACITY,
      Math.min(Math.max(opacity, 0.2), 1),
    );
  }

  getSubtitleBottomPadding(): number {
    return mainStorage.getNumber(SettingsKeys.SUBTITLE_BOTTOM_PADDING) ?? 10;
  }

  setSubtitleBottomPadding(padding: number): void {
    mainStorage.setNumber(SettingsKeys.SUBTITLE_BOTTOM_PADDING, padding);
  }

  getSubtitleTextColor(): string {
    return mainStorage.getString(SettingsKeys.SUBTITLE_TEXT_COLOR) || '#FFFFFF';
  }

  setSubtitleTextColor(color: string): void {
    mainStorage.setString(SettingsKeys.SUBTITLE_TEXT_COLOR, color);
  }

  getSubtitleFontFamily(): string {
    return (
      mainStorage.getString(SettingsKeys.SUBTITLE_FONT_FAMILY) || 'default'
    );
  }

  setSubtitleFontFamily(font: string): void {
    mainStorage.setString(SettingsKeys.SUBTITLE_FONT_FAMILY, font);
  }

  getSubtitleEdgeType():
    | 'outline'
    | 'dropShadow'
    | 'raised'
    | 'depressed'
    | 'none' {
    const val = mainStorage.getString(SettingsKeys.SUBTITLE_EDGE_TYPE);
    if (
      val === 'dropShadow' ||
      val === 'raised' ||
      val === 'depressed' ||
      val === 'none'
    ) {
      return val;
    }
    return 'outline';
  }

  setSubtitleEdgeType(
    edgeType: 'outline' | 'dropShadow' | 'raised' | 'depressed' | 'none',
  ): void {
    mainStorage.setString(SettingsKeys.SUBTITLE_EDGE_TYPE, edgeType);
  }

  getSubtitleEdgeColor(): string {
    return mainStorage.getString(SettingsKeys.SUBTITLE_EDGE_COLOR) || '#000000';
  }

  setSubtitleEdgeColor(color: string): void {
    mainStorage.setString(SettingsKeys.SUBTITLE_EDGE_COLOR, color);
  }

  getSubtitleOutlineWidth(): number {
    return mainStorage.getNumber(SettingsKeys.SUBTITLE_OUTLINE_WIDTH) ?? 2;
  }

  setSubtitleOutlineWidth(width: number): void {
    mainStorage.setNumber(SettingsKeys.SUBTITLE_OUTLINE_WIDTH, width);
  }

  getListViewType(): number {
    return parseInt(
      mainStorage.getString(SettingsKeys.LIST_VIEW_TYPE) || '1',
      10,
    );
  }

  setListViewType(type: number): void {
    mainStorage.setString(SettingsKeys.LIST_VIEW_TYPE, type.toString());
  }

  // Telemetry / Privacy
  isTelemetryOptIn(): boolean {
    return mainStorage.getBool(SettingsKeys.TELEMETRY_OPT_IN, true);
  }

  setTelemetryOptIn(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.TELEMETRY_OPT_IN, enabled);
  }

  getTmdbApiKey(): string {
    return mainStorage.getString(SettingsKeys.TMDB_API_KEY)?.trim() || '';
  }

  setTmdbApiKey(apiKey: string): void {
    const normalizedKey = apiKey.trim();
    if (normalizedKey) {
      mainStorage.setString(SettingsKeys.TMDB_API_KEY, normalizedKey);
    } else {
      mainStorage.delete(SettingsKeys.TMDB_API_KEY);
    }
    mainStorage.setNumber(
      SettingsKeys.TMDB_API_KEY_REVISION,
      this.getTmdbApiKeyRevision() + 1,
    );
  }

  getTmdbApiKeyRevision(): number {
    return mainStorage.getNumber(SettingsKeys.TMDB_API_KEY_REVISION) || 0;
  }

  // Generic get/set methods for settings not covered by specific methods
  getBool(key: string, defaultValue = false): boolean {
    return mainStorage.getBool(key, defaultValue);
  }

  setBool(key: string, value: boolean): void {
    mainStorage.setBool(key, value);
  }
  // DNS over HTTPS
  isDohEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.DOH_ENABLED, true);
  }

  setDohEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.DOH_ENABLED, enabled);
  }

  getDohProvider(): string {
    return mainStorage.getString(SettingsKeys.DOH_PROVIDER) || 'cloudflare';
  }

  setDohProvider(provider: string): void {
    mainStorage.setString(SettingsKeys.DOH_PROVIDER, provider);
  }

  getDohCustomUrl(): string {
    return mainStorage.getString(SettingsKeys.DOH_CUSTOM_URL) || '';
  }

  setDohCustomUrl(url: string): void {
    mainStorage.setString(SettingsKeys.DOH_CUSTOM_URL, url);
  }

  // Cloudflare WARP
  isWarpEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.WARP_ENABLED, false);
  }

  setWarpEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.WARP_ENABLED, enabled);
  }

  // ByeDPI Anti-DPI
  isByeDpiEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.BYEDPI_ENABLED, true);
  }

  setByeDpiEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.BYEDPI_ENABLED, enabled);
  }

  getByeDpiCmdArgs(): string {
    return mainStorage.getString(SettingsKeys.BYEDPI_CMD_ARGS) || '';
  }

  setByeDpiCmdArgs(args: string): void {
    mainStorage.setString(SettingsKeys.BYEDPI_CMD_ARGS, args);
  }

  // Webview
  isSkipInAppWebview(): boolean {
    return mainStorage.getBool(SettingsKeys.SKIP_IN_APP_WEBVIEW, false);
  }

  setSkipInAppWebview(skip: boolean): void {
    mainStorage.setBool(SettingsKeys.SKIP_IN_APP_WEBVIEW, skip);
  }

  // --- Vega Komix: Reader & Page Settings ---
  getDefaultReadingMode(): 'webtoon' | 'manga' | 'comic' | 'double_spread' {
    return (mainStorage.getString(SettingsKeys.DEFAULT_READING_MODE) as any) || 'webtoon';
  }

  setDefaultReadingMode(mode: 'webtoon' | 'manga' | 'comic' | 'double_spread'): void {
    mainStorage.setString(SettingsKeys.DEFAULT_READING_MODE, mode);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {...curr, readingMode: mode});
    } catch {}
  }

  getPageFit(): 'fit_width' | 'fit_screen' | 'fit_height' | 'full_screen' | 'original' {
    const stored = mainStorage.getString(SettingsKeys.PAGE_FIT) as any;
    if (!stored) return 'fit_screen';
    return stored;
  }

  setPageFit(fit: 'fit_width' | 'fit_screen' | 'fit_height' | 'full_screen' | 'original'): void {
    mainStorage.setString(SettingsKeys.PAGE_FIT, fit);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {
        ...curr,
        imageScale: fit,
      });
    } catch {}
  }

  getReaderBgColor(): 'amoled' | 'dark' | 'sepia' | 'white' {
    return (mainStorage.getString(SettingsKeys.READER_BG_COLOR) as any) || 'amoled';
  }

  setReaderBgColor(color: 'amoled' | 'dark' | 'sepia' | 'white'): void {
    mainStorage.setString(SettingsKeys.READER_BG_COLOR, color);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {...curr, theme: color});
    } catch {}
  }

  isTapZonesEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.TAP_ZONES_ENABLED, true);
  }

  setTapZonesEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.TAP_ZONES_ENABLED, enabled);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {
        ...curr,
        disableTapZonesInWebtoon: !enabled,
      });
    } catch {}
  }

  isVolumeKeysEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.VOLUME_KEYS_ENABLED, true);
  }

  setVolumeKeysEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.VOLUME_KEYS_ENABLED, enabled);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {
        ...curr,
        volumeKeysEnabled: enabled,
      });
    } catch {}
  }

  isKeepAwakeEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.KEEP_AWAKE_ENABLED, true);
  }

  setKeepAwakeEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.KEEP_AWAKE_ENABLED, enabled);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {
        ...curr,
        keepScreenAwake: enabled,
      });
    } catch {}
  }

  isPageNumberPillEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.PAGE_NUMBER_PILL_ENABLED, true);
  }

  setPageNumberPillEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.PAGE_NUMBER_PILL_ENABLED, enabled);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {
        ...curr,
        showFloatingPageNumber: enabled,
      });
    } catch {}
  }

  isAutoAdvanceChapter(): boolean {
    // Default OFF: reaching the last page must never jump to the next
    // chapter on its own — the reader moves on only when the user taps
    // "Read Next Chapter". Anyone who wants the old behaviour can turn it
    // back on in Player Settings; a stored value always wins over this.
    return mainStorage.getBool(SettingsKeys.AUTO_ADVANCE_CHAPTER, false);
  }

  setAutoAdvanceChapter(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_ADVANCE_CHAPTER, enabled);
  }

  getImageQuality(): 'raw' | 'dataSaver' {
    return (mainStorage.getString(SettingsKeys.IMAGE_QUALITY) as any) || 'raw';
  }

  setImageQuality(quality: 'raw' | 'dataSaver'): void {
    mainStorage.setString(SettingsKeys.IMAGE_QUALITY, quality);
  }

  getTurboPreloadCount(): number {
    const count = mainStorage.getNumber(SettingsKeys.TURBO_PRELOAD_COUNT);
    return typeof count === 'number' && count > 0 ? count : 8;
  }

  setTurboPreloadCount(count: number): void {
    mainStorage.setNumber(SettingsKeys.TURBO_PRELOAD_COUNT, count);
  }

  isAutoCropMargins(): boolean {
    return mainStorage.getBool(SettingsKeys.AUTO_CROP_MARGINS, false);
  }

  setAutoCropMargins(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_CROP_MARGINS, enabled);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {
        ...curr,
        cropWhiteBorders: enabled,
      });
    } catch {}
  }

  isHighQualityRendering(): boolean {
    return mainStorage.getBool(SettingsKeys.HIGH_QUALITY_RENDERING, true);
  }

  setHighQualityRendering(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.HIGH_QUALITY_RENDERING, enabled);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {
        ...curr,
        highQualityRendering: enabled,
      });
    } catch {}
  }

  // --- Vega Komix: AI Translator & Language ---
  isLiveTranslatorButtonEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.ENABLE_LIVE_TRANSLATOR_BUTTON, true);
  }

  setLiveTranslatorButtonEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.ENABLE_LIVE_TRANSLATOR_BUTTON, enabled);
  }

  isAutoStartReaderTranslatorEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.AUTO_START_READER_TRANSLATOR, true);
  }

  setAutoStartReaderTranslatorEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_START_READER_TRANSLATOR, enabled);
  }

  isDefaultLiveTranslation(): boolean {
    return mainStorage.getBool(SettingsKeys.DEFAULT_LIVE_TRANSLATION, false);
  }

  setDefaultLiveTranslation(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.DEFAULT_LIVE_TRANSLATION, enabled);
    try {
      const curr = mainStorage.getObject<any>('vega-komix-reader-settings') || {};
      mainStorage.setObject('vega-komix-reader-settings', {
        ...curr,
        liveTranslateEnabled: enabled,
      });
    } catch {}
  }

  getTranslationSourceLang(): string {
    return mainStorage.getString(SettingsKeys.TRANSLATION_SOURCE_LANG) || 'auto';
  }

  setTranslationSourceLang(lang: string): void {
    mainStorage.setString(SettingsKeys.TRANSLATION_SOURCE_LANG, lang);
  }

  getTranslationTargetLang(): string {
    return mainStorage.getString(SettingsKeys.TRANSLATION_TARGET_LANG) || 'en';
  }

  setTranslationTargetLang(lang: string): void {
    mainStorage.setString(SettingsKeys.TRANSLATION_TARGET_LANG, lang);
  }

  getTranslationEngine(): 'mlKitAuto' | 'ocrSpaceAuto' | 'customLlm' {
    const raw = mainStorage.getString(SettingsKeys.TRANSLATION_ENGINE);
    if (raw === 'customLlm' || raw === 'ocrSpaceAuto' || raw === 'mlKitAuto') {
      return raw;
    }
    return 'mlKitAuto';
  }

  setTranslationEngine(engine: 'mlKitAuto' | 'ocrSpaceAuto' | 'customLlm'): void {
    mainStorage.setString(SettingsKeys.TRANSLATION_ENGINE, engine);
  }

  /**
   * Cloud OCR fallback is enabled by default to preserve the existing
   * behaviour, but users can turn it off for strict on-device privacy.
   */
  isCloudOcrFallbackEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.CLOUD_OCR_FALLBACK_ENABLED, true);
  }

  setCloudOcrFallbackEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.CLOUD_OCR_FALLBACK_ENABLED, enabled);
  }

  getOcrSpaceApiKey(): string {
    return mainStorage.getString(SettingsKeys.OCR_SPACE_API_KEY) || '';
  }

  setOcrSpaceApiKey(key: string): void {
    mainStorage.setString(SettingsKeys.OCR_SPACE_API_KEY, key);
  }

  getCustomLlmUrl(): string {
    return mainStorage.getString(SettingsKeys.CUSTOM_LLM_URL) || '';
  }

  setCustomLlmUrl(url: string): void {
    mainStorage.setString(SettingsKeys.CUSTOM_LLM_URL, url);
  }

  getCustomLlmApiKey(): string {
    return mainStorage.getString(SettingsKeys.CUSTOM_LLM_API_KEY) || '';
  }

  setCustomLlmApiKey(key: string): void {
    mainStorage.setString(SettingsKeys.CUSTOM_LLM_API_KEY, key);
  }

  getTranslationBubbleStyle(): 'autoMatch' | 'whiteBubble' | 'darkBox' {
    const raw = mainStorage.getString(SettingsKeys.TRANSLATION_BUBBLE_STYLE);
    if (raw === 'whiteBubble' || raw === 'darkBox' || raw === 'autoMatch') {
      return raw;
    }
    return 'autoMatch';
  }

  setTranslationBubbleStyle(style: 'autoMatch' | 'whiteBubble' | 'darkBox'): void {
    mainStorage.setString(SettingsKeys.TRANSLATION_BUBBLE_STYLE, style);
  }

  // --- Vega Komix: Provider & Resolver Settings ---
  getProviderManifestUrl(): string {
    return (
      mainStorage.getString(SettingsKeys.PROVIDER_MANIFEST_URL) ||
      'https://raw.githubusercontent.com/Manimanjar/vega-komix-providers/main/manifest.json'
    );
  }

  setProviderManifestUrl(url: string): void {
    mainStorage.setString(SettingsKeys.PROVIDER_MANIFEST_URL, url);
  }

  isAutoDomainResolverEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.AUTO_DOMAIN_RESOLVER_ENABLED, true);
  }

  setAutoDomainResolverEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.AUTO_DOMAIN_RESOLVER_ENABLED, enabled);
  }

  isSingleRoomCollectorEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.SINGLE_ROOM_COLLECTOR_ENABLED, true);
  }

  setSingleRoomCollectorEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.SINGLE_ROOM_COLLECTOR_ENABLED, enabled);
  }

  isHideDuplicatePosts(): boolean {
    return mainStorage.getBool(SettingsKeys.HIDE_DUPLICATE_POSTS, false);
  }

  setHideDuplicatePosts(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.HIDE_DUPLICATE_POSTS, enabled);
  }

  // --- Vega Komix: Download Format ---
  getCbzDownloadFormat(): 'cbz' | 'folder' {
    return (mainStorage.getString(SettingsKeys.CBZ_DOWNLOAD_FORMAT) as any) || 'cbz';
  }

  setCbzDownloadFormat(format: 'cbz' | 'folder'): void {
    mainStorage.setString(SettingsKeys.CBZ_DOWNLOAD_FORMAT, format);
  }

  // --- Vega Komix: Privacy & Security ---
  isBiometricLockEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.BIOMETRIC_LOCK_ENABLED, false);
  }

  setBiometricLockEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.BIOMETRIC_LOCK_ENABLED, enabled);
  }

  getBiometricLockTimeout(): 'immediately' | '1min' | '5min' {
    return (mainStorage.getString(SettingsKeys.BIOMETRIC_LOCK_TIMEOUT) as any) || 'immediately';
  }

  setBiometricLockTimeout(timeout: 'immediately' | '1min' | '5min'): void {
    mainStorage.setString(SettingsKeys.BIOMETRIC_LOCK_TIMEOUT, timeout);
  }

  isMaskInRecentsEnabled(): boolean {
    return mainStorage.getBool(SettingsKeys.MASK_IN_RECENTS, false);
  }

  setMaskInRecentsEnabled(enabled: boolean): void {
    mainStorage.setBool(SettingsKeys.MASK_IN_RECENTS, enabled);
  }
}

// Export a singleton instance
export const settingsStorage = new SettingsStorage();
