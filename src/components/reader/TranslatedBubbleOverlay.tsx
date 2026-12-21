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
import {
  fitFontSizeToBox,
  resolveBubbleMaskLayout,
  resolveFontStyle,
  type OverlayLayoutOptions,
} from '../../lib/translator/overlayLayout';

export interface TranslatedBubbleOverlayProps {
  bubbles: TranslatedBubble[];
  renderedWidth: number;
  renderedHeight: number;
  visible?: boolean;
  bubbleStyle?: 'autoMatch' | 'whiteBubble' | 'darkBox';
  onRetryBubble?: (bubble: TranslatedBubble) => void;
  contentFit?: OverlayLayoutOptions['contentFit'];
  imageAspectRatio?: number;
  imageInset?: number;
}

interface SingleBubbleProps {
  bubble: TranslatedBubble;
  renderedWidth: number;
  renderedHeight: number;
  bubbleStyle: 'autoMatch' | 'whiteBubble' | 'darkBox';
  onPress: (bubble: TranslatedBubble) => void;
  layoutOptions: OverlayLayoutOptions;
}

const SingleBubbleView = React.memo<SingleBubbleProps>(({
  bubble,
  renderedWidth,
  renderedHeight,
  bubbleStyle,
  onPress,
  layoutOptions,
}) => {
  // Map the OCR box onto the exact rendered bitmap (handling contain/cover
  // letterboxing) and cover the source glyphs with a near-identical mask.
  const layout = useMemo(
    () =>
      resolveBubbleMaskLayout(
        bubble.box,
        renderedWidth,
        renderedHeight,
        bubble.fontRatio,
        {
          ...layoutOptions,
          isVertical: bubble.isVertical,
          text: bubble.translatedText,
        },
      ),
    [
      bubble.box,
      bubble.fontRatio,
      bubble.isVertical,
      bubble.translatedText,
      renderedWidth,
      renderedHeight,
      layoutOptions.contentFit,
      layoutOptions.imageAspectRatio,
      layoutOptions.imageInset,
    ],
  );

  const resolvedColors = useMemo(() => {
    if (bubbleStyle === 'darkBox') {
      return {bg: '#141418', fg: '#FFFFFF'};
    }
    if (bubbleStyle === 'whiteBubble') {
      return {bg: '#FAF9F6', fg: '#111115'};
    }
    return {
      bg: bubble.bgColor || '#FAF9F6',
      fg: bubble.textColor || resolveFontStyle(bubble.fontWeight, bubble.bgColor, bubble.textColor).color,
    };
  }, [bubbleStyle, bubble.bgColor, bubble.textColor, bubble.fontWeight]);

  const textStyle = useMemo(
    () =>
      resolveFontStyle(
        bubbleStyle === 'autoMatch' ? bubble.fontWeight : undefined,
        resolvedColors.bg,
        resolvedColors.fg,
      ),
    [bubbleStyle, bubble.fontWeight, resolvedColors.bg, resolvedColors.fg],
  );

  const fontSize = useMemo(
    () =>
      layout.fittedFontSize ||
      fitFontSizeToBox(
        bubble.translatedText,
        Math.max(1, layout.mask.width - 2),
        Math.max(1, layout.mask.height - 1),
        layout.preferredFontSize,
      ),
    [
      bubble.translatedText,
      layout.fittedFontSize,
      layout.mask.width,
      layout.mask.height,
      layout.preferredFontSize,
    ],
  );

  return (
    <>
      {/* Soft feathered edge behind the mask so it blends into the artwork. */}
      <View
        pointerEvents="none"
        style={[
          styles.maskFeather,
          {
            left: layout.mask.left - 2,
            top: layout.mask.top - 2,
            width: layout.mask.width + 4,
            height: layout.mask.height + 4,
            backgroundColor: resolvedColors.bg,
            borderRadius: layout.borderRadius + 2,
          },
        ]}
      />
      <TouchableOpacity
        activeOpacity={0.94}
        accessibilityRole="button"
        accessibilityLabel={`Translated bubble: ${bubble.translatedText}`}
        accessibilityHint="Opens the full translation and retry options"
        onPress={() => onPress(bubble)}
        style={[
          styles.speechBubble,
          {
            left: layout.mask.left,
            top: layout.mask.top,
            width: layout.mask.width,
            height: layout.mask.height,
            backgroundColor: resolvedColors.bg,
            borderRadius: layout.borderRadius,
          },
        ]}>
        <AppText
          allowFontScaling={false}
          style={[
            styles.bubbleText,
            {
              color: textStyle.color,
              fontSize,
              lineHeight: Math.round(fontSize * 1.14),
              fontWeight: textStyle.fontWeight,
              fontStyle: textStyle.fontStyle,
              textShadowColor: textStyle.textShadowColor,
              textShadowRadius: textStyle.textShadowRadius,
              textShadowOffset: textStyle.textShadowOffset,
            },
          ]}>
          {bubble.translatedText}
        </AppText>
        {layout.needsExpand && (
          <View pointerEvents="none" style={styles.expandHint}>
            <MaterialCommunityIcons name="arrow-expand" size={8} color={textStyle.color} />
          </View>
        )}
      </TouchableOpacity>
    </>
  );
});

export const TranslatedBubbleOverlay: React.FC<TranslatedBubbleOverlayProps> = React.memo(({
  bubbles,
  renderedWidth,
  renderedHeight,
  visible = true,
  bubbleStyle,
  onRetryBubble,
  contentFit = 'fill',
  imageAspectRatio,
  imageInset = 0,
}) => {
  const effectiveBubbleStyle = bubbleStyle || settingsStorage.getTranslationBubbleStyle();
  const layoutOptions = useMemo<OverlayLayoutOptions>(
    () => ({contentFit, imageAspectRatio, imageInset}),
    [contentFit, imageAspectRatio, imageInset],
  );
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
          layoutOptions={layoutOptions}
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
                  TRANSLATION
                </AppText>
                <AppText role="bodyMedium" style={styles.translatedFullText}>
                  {selectedBubble.translatedText}
                </AppText>
                <AppText role="labelSmall" style={styles.expandedHint}>
                  Full-size readable view. Use Retry if the replacement looks wrong.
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
    paddingHorizontal: 0,
    paddingVertical: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  maskFeather: {
    position: 'absolute',
    opacity: 0.42,
  },
  expandHint: {
    position: 'absolute',
    right: 1,
    bottom: 1,
    opacity: 0.85,
  },
  bubbleText: {
    color: '#111115',
    fontWeight: '400',
    textAlign: 'center',
    textAlignVertical: 'center',
    letterSpacing: 0,
    includeFontPadding: false,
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
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  expandedHint: {
    color: '#A1A1AA',
    fontSize: 9,
    marginTop: 6,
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
