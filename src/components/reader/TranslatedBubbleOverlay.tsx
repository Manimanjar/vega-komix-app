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
import type {TranslatedBubble} from '../../lib/translator/mangaTranslatorEngine';

export interface TranslatedBubbleOverlayProps {
  bubbles: TranslatedBubble[];
  renderedWidth: number;
  renderedHeight: number;
  visible?: boolean;
  onRetryBubble?: (bubble: TranslatedBubble) => void;
}

interface SingleBubbleProps {
  bubble: TranslatedBubble;
  renderedWidth: number;
  renderedHeight: number;
  onPress: (bubble: TranslatedBubble) => void;
}

const SingleBubbleView = React.memo<SingleBubbleProps>(({
  bubble,
  renderedWidth,
  renderedHeight,
  onPress,
}) => {
  const rawW = bubble.box.wRatio * renderedWidth;
  const rawH = bubble.box.hRatio * renderedHeight;
  const padX = Math.max(6, Math.round(rawW * 0.08));
  const padY = Math.max(5, Math.round(rawH * 0.08));

  // Expand narrow vertical Japanese text strips into readable horizontal bubble areas
  const targetW =
    bubble.isVertical && rawW < rawH * 0.55
      ? Math.max(rawW + padX * 2, Math.min(renderedWidth * 0.26, rawH * 0.72))
      : Math.max(rawW + padX * 2, 40);
  const targetH = Math.max(rawH + padY * 2, 24);

  const centerX = (bubble.box.xRatio + bubble.box.wRatio / 2) * renderedWidth;
  const centerY = (bubble.box.yRatio + bubble.box.hRatio / 2) * renderedHeight;
  const width = Math.min(renderedWidth, targetW);
  const height = Math.min(renderedHeight, targetH);
  const left = Math.max(0, Math.min(renderedWidth - width, centerX - width / 2));
  const top = Math.max(0, Math.min(renderedHeight - height, centerY - height / 2));
  const borderRadius = Math.min(16, Math.round(Math.min(width, height) * 0.35));

  // Match original OCR font size when available, bounded so translated text fits cleanly
  const fontSize = useMemo(() => {
    const area = width * height;
    const charCount = Math.max(bubble.translatedText.length, 1);
    const areaEstimate = Math.sqrt((area * 0.68) / (charCount * 0.72));
    if (typeof bubble.fontRatio === 'number' && bubble.fontRatio > 0) {
      const originalPx = bubble.fontRatio * renderedHeight;
      const blended = Math.min(originalPx * 1.02, Math.max(areaEstimate, 9));
      return Math.round(Math.min(Math.max(blended, 9), 17));
    }
    return Math.round(Math.min(Math.max(areaEstimate, 9), 15));
  }, [width, height, renderedHeight, bubble.fontRatio, bubble.translatedText]);

  const lineHeight = Math.round(fontSize * 1.15);

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={() => onPress(bubble)}
      style={[
        styles.speechBubble,
        {
          left,
          top,
          width,
          height,
          borderRadius,
        },
      ]}>
      <AppText
        role="labelSmall"
        adjustsFontSizeToFit
        minimumFontScale={0.55}
        style={[
          styles.bubbleText,
          {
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
  onRetryBubble,
}) => {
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
    borderRadius: 12,
    paddingHorizontal: 5,
    paddingVertical: 3,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 1,
    shadowColor: '#000000',
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: 0.08,
    shadowRadius: 1.5,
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
