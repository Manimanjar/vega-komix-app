import React, {useCallback, useMemo, useState} from 'react';
import {
  Clipboard,
  Modal,
  Pressable,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import AppText from '../ui/Text';
import {settingsStorage} from '../../lib/storage';
import type {TranslatedBubble} from '../../lib/translator/mangaTranslatorEngine';

export interface TranslatedBubbleOverlayProps {
  bubbles: TranslatedBubble[];
  renderedWidth: number;
  renderedHeight: number;
  visible?: boolean;
  bubbleStyle?: 'autoMatch' | 'whiteBubble' | 'darkBox';
  onRetryBubble?: (bubble: TranslatedBubble) => void;
}

interface SingleBubbleProps {
  bubble: TranslatedBubble;
  renderedWidth: number;
  renderedHeight: number;
  bubbleStyle: 'autoMatch' | 'whiteBubble' | 'darkBox';
  onPress: (bubble: TranslatedBubble) => void;
}

const SingleBubbleView = React.memo<SingleBubbleProps>(({
  bubble,
  renderedWidth,
  renderedHeight,
  bubbleStyle,
  onPress,
}) => {
  // Lock to original text bounding box with proportional stroke-coverage padding
  // so 100% of original glyph edges/outlines are masked underneath.
  const rawW = bubble.box.wRatio * renderedWidth;
  const rawH = bubble.box.hRatio * renderedHeight;
  const padX = Math.max(3, Math.round(rawH * 0.08));
  const padY = Math.max(2, Math.round(rawH * 0.08));

  const width = Math.min(renderedWidth, Math.max(rawW + padX * 2, 14));
  const height = Math.min(renderedHeight, Math.max(rawH + padY * 2, 12));
  const left = Math.max(0, Math.min(renderedWidth - width, bubble.box.xRatio * renderedWidth - padX));
  const top = Math.max(0, Math.min(renderedHeight - height, bubble.box.yRatio * renderedHeight - padY));
  const borderRadius = Math.min(6, Math.max(2, Math.round(Math.min(width, height) * 0.14)));

  const resolvedColors = useMemo(() => {
    if (bubbleStyle === 'darkBox') {
      return {bg: '#141418', fg: '#FFFFFF'};
    }
    if (bubbleStyle === 'whiteBubble') {
      return {bg: '#FAF9F6', fg: '#111115'};
    }
    return {
      bg: bubble.bgColor || '#FAF9F6',
      fg: bubble.textColor || '#111115',
    };
  }, [bubbleStyle, bubble.bgColor, bubble.textColor]);

  // Match original OCR font size directly, letting adjustsFontSizeToFit shrink only if needed
  const fontSize = useMemo(() => {
    if (typeof bubble.fontRatio === 'number' && bubble.fontRatio > 0) {
      return Math.round(Math.min(Math.max(bubble.fontRatio * renderedHeight, 6), 42));
    }
    const area = width * height;
    const charCount = Math.max(bubble.translatedText.length, 1);
    const estimate = Math.sqrt((area * 0.72) / (charCount * 0.65));
    return Math.round(Math.min(Math.max(estimate, 7), 28));
  }, [width, height, renderedHeight, bubble.fontRatio, bubble.translatedText]);

  // Infer font style (bold shout/SFX vs italic whisper/thought vs normal dialogue)
  const textStyleVariant = useMemo(() => {
    const orig = bubble.originalText || '';
    const trans = bubble.translatedText || '';
    const isLargeOrShout =
      (typeof bubble.fontRatio === 'number' && bubble.fontRatio > 0.032) ||
      /[!！]{1,}|[?？][!！]/.test(orig) ||
      (trans.length > 2 && trans === trans.toUpperCase() && /[A-Z]/.test(trans));
    const isWhisperOrThought =
      !isLargeOrShout &&
      ((typeof bubble.fontRatio === 'number' && bubble.fontRatio < 0.014) ||
        /^\(.*\)$|^[（(].*[）)]$|\.{3}|…|~/.test(orig));

    if (isLargeOrShout) {
      return {fontWeight: '900' as const, fontStyle: 'normal' as const, letterSpacing: 0.25};
    }
    if (isWhisperOrThought) {
      return {fontWeight: '500' as const, fontStyle: 'italic' as const, letterSpacing: -0.1};
    }
    return {fontWeight: '600' as const, fontStyle: 'normal' as const, letterSpacing: -0.15};
  }, [bubble.fontRatio, bubble.originalText, bubble.translatedText]);

  const lineHeight = Math.round(fontSize * 1.12);

  return (
    <TouchableOpacity
      activeOpacity={0.92}
      onPress={() => onPress(bubble)}
      style={[
        styles.speechBubble,
        {
          left,
          top,
          width,
          height,
          borderRadius,
          backgroundColor: resolvedColors.bg,
        },
      ]}>
      <AppText
        role="labelSmall"
        adjustsFontSizeToFit
        minimumFontScale={0.35}
        style={[
          styles.bubbleText,
          textStyleVariant,
          {
            color: resolvedColors.fg,
            fontSize,
            lineHeight,
          },
        ]}>
        {bubble.translatedText}
      </AppText>
    </TouchableOpacity>
  );
});

export const TranslatedBubbleOverlay: React.FC<TranslatedBubbleOverlayProps> = React.memo(({
  bubbles,
  renderedWidth,
  renderedHeight,
  visible = true,
  bubbleStyle,
  onRetryBubble,
}) => {
  const effectiveBubbleStyle = bubbleStyle || settingsStorage.getTranslationBubbleStyle();
  const [selectedBubble, setSelectedBubble] = useState<TranslatedBubble | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  const handleBubblePress = useCallback((bubble: TranslatedBubble) => {
    setSelectedBubble(bubble);
    setCopiedText(null);
  }, []);

  const handleCloseModal = useCallback(() => {
    setSelectedBubble(null);
    setCopiedText(null);
  }, []);

  const handleCopyText = useCallback((text: string) => {
    try {
      Clipboard.setString(text);
      setCopiedText('Copied!');
      setTimeout(() => setCopiedText(null), 2000);
    } catch {}
  }, []);

  if (!visible || !bubbles || bubbles.length === 0 || renderedWidth <= 0 || renderedHeight <= 0) {
    return null;
  }

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {bubbles.map(bubble => (
        <SingleBubbleView
          key={bubble.id}
          bubble={bubble}
          renderedWidth={renderedWidth}
          renderedHeight={renderedHeight}
          bubbleStyle={effectiveBubbleStyle}
          onPress={handleBubblePress}
        />
      ))}

      {/* Interactive floating pill popover for inspecting raw text / retry */}
      {selectedBubble && (
        <Modal
          transparent
          animationType="fade"
          visible={true}
          onRequestClose={handleCloseModal}>
          <Pressable style={styles.modalBackdrop} onPress={handleCloseModal}>
            <Pressable style={styles.tooltipPill} onPress={e => e.stopPropagation()}>
              <View style={styles.tooltipHeader}>
                <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
                  <MaterialCommunityIcons name="translate" size={16} color="#B388FF" />
                  <AppText role="labelMedium" style={{color: '#B388FF', fontWeight: '800'}}>
                    Speech Bubble Inspector
                  </AppText>
                </View>
                <TouchableOpacity onPress={handleCloseModal} style={styles.closeBtn}>
                  <MaterialCommunityIcons name="close" size={16} color="#A1A1AA" />
                </TouchableOpacity>
              </View>

              {/* Raw Source Text */}
              <View style={styles.textSection}>
                <AppText role="labelSmall" style={styles.sectionLabel}>
                  RAW SOURCE
                </AppText>
                <AppText role="bodyMedium" style={styles.rawText}>
                  {selectedBubble.originalText}
                </AppText>
              </View>

              {/* Translated Text */}
              <View style={styles.textSection}>
                <AppText role="labelSmall" style={styles.sectionLabel}>
                  UNCENSORED ENGLISH
                </AppText>
                <AppText role="bodyMedium" style={styles.translatedFullText}>
                  {selectedBubble.translatedText}
                </AppText>
              </View>

              {/* Action Buttons */}
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => handleCopyText(selectedBubble.translatedText)}>
                  <MaterialCommunityIcons
                    name={copiedText ? 'check' : 'content-copy'}
                    size={14}
                    color="#FFFFFF"
                  />
                  <AppText role="labelSmall" style={{color: '#FFFFFF', fontWeight: '700'}}>
                    {copiedText || 'Copy Text'}
                  </AppText>
                </TouchableOpacity>

                {onRetryBubble && (
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.retryBtn]}
                    onPress={() => {
                      onRetryBubble(selectedBubble);
                      handleCloseModal();
                    }}>
                    <MaterialCommunityIcons name="refresh" size={14} color="#FFD600" />
                    <AppText role="labelSmall" style={{color: '#FFD600', fontWeight: '700'}}>
                      Retry
                    </AppText>
                  </TouchableOpacity>
                )}
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  speechBubble: {
    position: 'absolute',
    backgroundColor: '#FAF9F6',
    borderRadius: 4,
    paddingHorizontal: 2,
    paddingVertical: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleText: {
    color: '#111115',
    fontWeight: '700',
    textAlign: 'center',
    textAlignVertical: 'center',
    letterSpacing: -0.15,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  tooltipPill: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#1E1E24',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(124, 77, 255, 0.35)',
    padding: 16,
    shadowColor: '#000000',
    shadowOffset: {width: 0, height: 4},
    shadowOpacity: 0.4,
    shadowRadius: 10,
    elevation: 10,
  },
  tooltipHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  closeBtn: {
    padding: 4,
  },
  textSection: {
    marginBottom: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderRadius: 8,
    padding: 8,
  },
  sectionLabel: {
    color: '#71717A',
    fontSize: 9,
    fontWeight: '800',
    marginBottom: 2,
  },
  rawText: {
    color: '#E4E4E7',
    fontSize: 13,
  },
  translatedFullText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 6,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  retryBtn: {
    backgroundColor: 'rgba(255, 214, 0, 0.12)',
    borderColor: 'rgba(255, 214, 0, 0.3)',
    borderWidth: 1,
  },
});
