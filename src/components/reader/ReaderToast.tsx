import React, {useEffect, useRef, useState} from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import AppText from '../ui/Text';

export type ReaderToastTone = 'info' | 'success' | 'warn' | 'error';

export interface ReaderToastPayload {
  id: number;
  text: string;
  tone?: ReaderToastTone;
  durationMs?: number;
}

const TONE_STYLES: Record<
  ReaderToastTone,
  {accent: string; border: string; icon: string}
> = {
  info: {
    accent: '#FFFFFF',
    border: 'rgba(255, 255, 255, 0.18)',
    icon: 'information-outline',
  },
  success: {
    accent: '#69F0AE',
    border: 'rgba(0, 230, 118, 0.42)',
    icon: 'check-circle-outline',
  },
  warn: {
    accent: '#FFD54F',
    border: 'rgba(255, 213, 79, 0.45)',
    icon: 'alert-circle-outline',
  },
  error: {
    accent: '#FF8A80',
    border: 'rgba(255, 82, 82, 0.5)',
    icon: 'alert-circle-outline',
  },
};

interface ReaderToastProps {
  toast: ReaderToastPayload | null;
  /** Distance from the bottom edge so the pill clears the bottom HUD. */
  bottomOffset?: number;
}

/**
 * Compact in-reader toast pill: small type, subtle tone border, short duty
 * cycle, fade/slide in and out. Replaces oversized Android system toasts for
 * state changes in the reader (translation, fallback, mode, orientation...).
 */
export const ReaderToast: React.FC<ReaderToastProps> = ({toast, bottomOffset = 28}) => {
  const [shown, setShown] = useState<ReaderToastPayload | null>(toast);
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(10)).current;

  useEffect(() => {
    if (!toast) {
      setShown(null);
      return;
    }
    setShown(toast);
    opacity.stopAnimation();
    translateY.stopAnimation();
    opacity.setValue(0);
    translateY.setValue(10);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start();

    const duration = toast.durationMs ?? (toast.tone === 'error' ? 2600 : 1900);
    const timer = setTimeout(() => {
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: 220,
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 8,
          duration: 220,
          useNativeDriver: true,
        }),
      ]).start(({finished}) => {
        if (!finished) return;
        setShown(current => (current && current.id === toast.id ? null : current));
      });
    }, duration);

    return () => clearTimeout(timer);
  }, [toast, opacity, translateY]);

  if (!shown) return null;

  const tone = shown.tone || 'info';
  const colors = TONE_STYLES[tone];

  return (
    <View
      pointerEvents="none"
      style={[styles.wrapper, {bottom: bottomOffset}]}>
      <Animated.View
        style={[
          styles.pill,
          {
            borderColor: colors.border,
            opacity,
            transform: [{translateY}],
          },
        ]}>
        <MaterialCommunityIcons
          name={colors.icon as any}
          size={14}
          color={colors.accent}
        />
        <AppText
          role="labelSmall"
          numberOfLines={2}
          style={[styles.text, {color: colors.accent}]}>
          {shown.text}
        </AppText>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: 18,
    zIndex: 80,
    elevation: 18,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 310,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: 'rgba(15, 15, 22, 0.95)',
    borderWidth: 1,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: {width: 0, height: 3},
  },
  text: {
    fontSize: 11,
    lineHeight: 14.5,
    fontWeight: '700',
    flexShrink: 1,
  },
});
