import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import AppText from '../ui/Text';
import {PressScale} from './readerMotion';
import type {
  TranslationUiState,
  TranslationUiTone,
} from '../../lib/translator/translationUi';

export const TRANSLATION_TONE_COLORS: Record<
  TranslationUiTone,
  {
    accent: string;
    border: string;
    pillBg: string;
    bubbleBorder: string;
    bar: string;
    errorText: string;
  }
> = {
  off: {
    accent: 'rgba(255, 255, 255, 0.72)',
    border: 'rgba(255, 255, 255, 0.16)',
    pillBg: 'rgba(255, 255, 255, 0.06)',
    bubbleBorder: 'rgba(255, 255, 255, 0.14)',
    bar: 'rgba(255, 255, 255, 0.45)',
    errorText: '#FFCDD2',
  },
  on: {
    accent: '#C5B3FF',
    border: 'rgba(124, 77, 255, 0.58)',
    pillBg: 'rgba(124, 77, 255, 0.22)',
    bubbleBorder: 'rgba(124, 77, 255, 0.45)',
    bar: '#7C4DFF',
    errorText: '#FFCDD2',
  },
  active: {
    accent: '#FFD54F',
    border: 'rgba(255, 213, 79, 0.58)',
    pillBg: 'rgba(255, 213, 79, 0.14)',
    bubbleBorder: 'rgba(255, 213, 79, 0.42)',
    bar: '#FFD54F',
    errorText: '#FFCDD2',
  },
  done: {
    accent: '#69F0AE',
    border: 'rgba(0, 230, 118, 0.55)',
    pillBg: 'rgba(0, 230, 118, 0.16)',
    bubbleBorder: 'rgba(0, 230, 118, 0.42)',
    bar: '#00E676',
    errorText: '#FFCDD2',
  },
  failed: {
    accent: '#FF8A80',
    border: 'rgba(255, 82, 82, 0.65)',
    pillBg: 'rgba(255, 82, 82, 0.16)',
    bubbleBorder: 'rgba(255, 82, 82, 0.55)',
    bar: '#FF5252',
    errorText: '#FFCDD2',
  },
};

function getBubbleIcon(ui: TranslationUiState): string {
  switch (ui.phase) {
    case 'failed':
      return 'alert-circle';
    case 'done':
      return 'check-circle';
    case 'on':
      return 'message-text-outline';
    case 'off':
      return 'message-text-outline';
    default:
      return 'message-processing-outline';
  }
}

interface TranslationStatusBubbleProps {
  ui: TranslationUiState;
  onRetry?: () => void;
}

/**
 * Compact speech-bubble under the translate pill: live state, %, chapter
 * progress bar, page/bubble stats, engine telemetry and a retry action.
 * Animates in/out smoothly and stays out of the way unless the current page
 * actually failed (so only the retry button receives touches).
 */
export const TranslationStatusBubble: React.FC<TranslationStatusBubbleProps> = ({
  ui,
  onRetry,
}) => {
  const shouldShow = ui.enabled;
  const [rendered, setRendered] = useState(shouldShow);
  const anim = useRef(new Animated.Value(shouldShow ? 1 : 0)).current;

  useEffect(() => {
    anim.stopAnimation();
    if (shouldShow) {
      setRendered(true);
      Animated.timing(anim, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }).start();
    } else {
      Animated.timing(anim, {
        toValue: 0,
        duration: 140,
        useNativeDriver: true,
      }).start(({finished}) => {
        if (finished) setRendered(false);
      });
    }
  }, [shouldShow, anim]);

  if (!rendered) return null;

  const colors = TRANSLATION_TONE_COLORS[ui.tone];
  const percent = Math.max(0, Math.min(100, ui.percent));
  const bubbleIcon = getBubbleIcon(ui);
  const showEngineRow = Boolean(ui.engineLabel || ui.elapsedLabel);
  const showError = ui.phase === 'failed' && Boolean(ui.currentPageError);
  const showRetry = ui.canRetry && Boolean(onRetry);

  return (
    <Animated.View
      pointerEvents={showRetry ? 'auto' : 'none'}
      style={[
        styles.bubble,
        {
          borderColor: colors.bubbleBorder,
          opacity: anim,
          transform: [
            {
              translateY: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [-8, 0],
              }),
            },
            {
              scale: anim.interpolate({
                inputRange: [0, 1],
                outputRange: [0.96, 1],
              }),
            },
          ],
        },
      ]}>
      {/* Speech-bubble tail pointing up at the translate pill */}
      <View
        style={[
          styles.tail,
          {
            borderTopColor: colors.bubbleBorder,
            borderLeftColor: colors.bubbleBorder,
          },
        ]}
      />

      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <MaterialCommunityIcons
            name={bubbleIcon as any}
            size={13}
            color={colors.accent}
          />
          <AppText
            role="labelSmall"
            numberOfLines={1}
            style={[styles.headline, {color: colors.accent}]}>
            {ui.headline}
          </AppText>
        </View>
        <AppText role="labelSmall" style={styles.percent}>
          {percent}%
        </AppText>
      </View>

      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            {width: `${percent}%`, backgroundColor: colors.bar},
          ]}
        />
      </View>

      <View style={styles.statsRow}>
        <AppText role="labelSmall" style={styles.statText}>
          {ui.completedPages}/{ui.totalPages} pages
        </AppText>
        <AppText role="labelSmall" style={styles.statDot}>
          •
        </AppText>
        <AppText role="labelSmall" style={styles.statText}>
          {ui.bubbleCount} bubble{ui.bubbleCount === 1 ? '' : 's'}
        </AppText>
        {ui.failedPages > 0 && (
          <>
            <AppText role="labelSmall" style={styles.statDot}>
              •
            </AppText>
            <AppText role="labelSmall" style={styles.failedCount}>
              {ui.failedPages} failed
            </AppText>
          </>
        )}
      </View>

      {showEngineRow && (
        <View style={styles.engineRow}>
          {ui.engineLabel && (
            <AppText
              role="labelSmall"
              numberOfLines={1}
              style={[styles.engineText, {flexShrink: 1}]}>
              {ui.engineLabel}
            </AppText>
          )}
          {ui.elapsedLabel && (
            <AppText role="labelSmall" style={styles.engineText}>
              {ui.elapsedLabel}
            </AppText>
          )}
        </View>
      )}

      {showError && (
        <AppText
          role="labelSmall"
          numberOfLines={2}
          style={[styles.errorText, {color: colors.errorText}]}>
          {ui.currentPageError}
        </AppText>
      )}

      {showRetry && (
        <PressScale
          onPress={onRetry}
          style={styles.retryButton}
          accessibilityLabel="Retry translating current page">
          <MaterialCommunityIcons name="refresh" size={12} color="#FFCDD2" />
          <AppText role="labelSmall" style={styles.retryText}>
            Retry current page
          </AppText>
        </PressScale>
      )}

      {ui.hint && !showError && (
        <AppText role="labelSmall" style={styles.hintText}>
          {ui.hint}
        </AppText>
      )}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  bubble: {
    position: 'absolute',
    top: 36,
    right: -2,
    width: 214,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: 'rgba(18, 18, 27, 0.97)',
    borderWidth: 1,
    zIndex: 60,
    elevation: 14,
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 10,
    shadowOffset: {width: 0, height: 4},
  },
  tail: {
    position: 'absolute',
    top: -5,
    right: 20,
    width: 10,
    height: 10,
    backgroundColor: 'rgba(18, 18, 27, 0.97)',
    borderTopWidth: 1,
    borderLeftWidth: 1,
    transform: [{rotate: '45deg'}],
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0,
  },
  headline: {
    fontSize: 11,
    fontWeight: '800',
    flexShrink: 1,
  },
  percent: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
    overflow: 'hidden',
    marginTop: 7,
    marginBottom: 7,
  },
  progressFill: {
    height: 4,
    borderRadius: 2,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  statText: {
    fontSize: 10,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.78)',
  },
  statDot: {
    fontSize: 10,
    color: 'rgba(255, 255, 255, 0.35)',
  },
  failedCount: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FF8A80',
  },
  engineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 3,
  },
  engineText: {
    fontSize: 9.5,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.48)',
  },
  errorText: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '600',
    marginTop: 5,
  },
  hintText: {
    fontSize: 9.5,
    lineHeight: 12,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.46)',
    marginTop: 4,
  },
  retryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    marginTop: 7,
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 9,
    backgroundColor: 'rgba(255, 82, 82, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(255, 82, 82, 0.5)',
  },
  retryText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFCDD2',
  },
});
