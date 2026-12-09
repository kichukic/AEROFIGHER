import { ReactNode } from 'react';
import { Image, Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { PLANES, SPECIALS } from '../sim/planes';
import { PlaneType } from '../sim/types';
import { PLANE_LORE } from './HangarShowcase';

export type PlateTone = 'amber' | 'cyan' | 'emerald' | 'slate' | 'violet' | 'crimson';

const TONE_MAP: Record<PlateTone, { glow: string; bg: string; title: string; sub: string; badgeBg: string }> = {
  amber: {
    glow: '#ff9e1b',
    bg: 'rgba(42, 24, 7, 0.90)',
    title: '#fff3d6',
    sub: '#f7b955',
    badgeBg: 'rgba(255, 158, 27, 0.16)',
  },
  cyan: {
    glow: '#00d2ff',
    bg: 'rgba(6, 26, 42, 0.90)',
    title: '#e0f7ff',
    sub: '#6ad8f5',
    badgeBg: 'rgba(0, 210, 255, 0.14)',
  },
  emerald: {
    glow: '#2ee59d',
    bg: 'rgba(6, 36, 30, 0.90)',
    title: '#e2fff4',
    sub: '#72efc0',
    badgeBg: 'rgba(46, 229, 157, 0.14)',
  },
  violet: {
    glow: '#c084fc',
    bg: 'rgba(26, 14, 44, 0.90)',
    title: '#f3e8ff',
    sub: '#d8b4fe',
    badgeBg: 'rgba(192, 132, 252, 0.14)',
  },
  crimson: {
    glow: '#fb7185',
    bg: 'rgba(42, 12, 20, 0.90)',
    title: '#ffe4e6',
    sub: '#fda4af',
    badgeBg: 'rgba(251, 113, 133, 0.16)',
  },
  slate: {
    glow: '#58718a',
    bg: 'rgba(15, 25, 38, 0.90)',
    title: '#e2ecf5',
    sub: '#8da3b8',
    badgeBg: 'rgba(100, 116, 139, 0.18)',
  },
};

const PLANE_CARD_PNG: Record<PlaneType, number> = {
  interceptor: require('../../assets/plane_interceptor.png'),
  fighter: require('../../assets/plane_fighter.png'),
  bomber: require('../../assets/plane_bomber.png'),
  stealth: require('../../assets/plane_stealth.png'),
  gunship: require('../../assets/plane_gunship.png'),
  striker: require('../../assets/plane_striker.png'),
  phantom: require('../../assets/plane_phantom.png'),
  valkyrie: require('../../assets/plane_valkyrie.png'),
};

const SPECIAL_BADGE_PNG = {
  dash: require('../../assets/btn_special_dash.png'),
  overdrive: require('../../assets/btn_special_dash.png'),
  flare: require('../../assets/btn_special_flare.png'),
  cloak: require('../../assets/btn_special_flare.png'),
  flak: require('../../assets/btn_special_flak.png'),
} as const;

interface TacticalPlateProps {
  title: string;
  subtitle?: string;
  tone?: PlateTone;
  icon?: ReactNode;
  showChevron?: boolean;
  compact?: boolean;
  disabled?: boolean;
  onPress: () => void;
  style?: ViewStyle;
}

/**
 * Heavy riveted tactical metal action plate inspired by the downloaded military HUD mockups.
 */
export function TacticalPlate({
  title,
  subtitle,
  tone = 'cyan',
  icon,
  showChevron = true,
  compact = false,
  disabled = false,
  onPress,
  style,
}: TacticalPlateProps) {
  const t = TONE_MAP[tone];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.outerFrame,
        compact && styles.outerFrameCompact,
        disabled && { opacity: 0.45 },
        pressed && { transform: [{ scale: 0.985 }], opacity: 0.9 },
        style,
      ]}
    >
      {/* Raised metallic corner rivets */}
      <View style={[styles.rivet, styles.rivetTL]} />
      <View style={[styles.rivet, styles.rivetTR]} />
      <View style={[styles.rivet, styles.rivetBL]} />
      <View style={[styles.rivet, styles.rivetBR]} />

      <View
        style={[
          styles.innerPanel,
          compact && styles.innerPanelCompact,
          { borderColor: t.glow, backgroundColor: t.bg, shadowColor: t.glow },
        ]}
      >
        {icon ? <View style={[styles.iconWrap, compact && { width: 30, height: 30 }]}>{icon}</View> : null}
        <View style={styles.textCol}>
          <Text style={[styles.title, compact && styles.titleCompact, { color: t.title }]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[styles.sub, compact && styles.subCompact, { color: t.sub }]} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {showChevron ? (
          <Text style={[styles.chevron, compact && { fontSize: 18 }, { color: t.glow }]}>›</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

interface AircraftMiniCardProps {
  type: PlaneType;
  selected: boolean;
  unlocked: boolean;
  coinCost: number;
  width?: number;
  onPress: () => void;
}

/**
 * Compact riveted aircraft card styled after the bottom squadron selector in the portrait mockup.
 */
export function AircraftMiniCard({ type, selected, unlocked, coinCost, width = 114, onPress }: AircraftMiniCardProps) {
  const st = PLANES[type];
  const sp = SPECIALS[type];
  const lore = PLANE_LORE[type];
  const borderCol = selected ? '#ffaa1d' : unlocked ? '#55687b' : '#334155';
  const fillBg = selected ? 'rgba(42, 26, 8, 0.92)' : 'rgba(13, 22, 34, 0.90)';

  const spdFrac = Math.min(1, st.maxSpeed / 300);
  const pwrFrac = Math.min(1, (st.bulletDamage / st.fireInterval) / 150);
  const armFrac = Math.min(1, st.hp / 160);
  const barColor = selected ? '#ffb703' : '#22d3ee';

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.cardOuter,
        { width, borderColor: borderCol, backgroundColor: fillBg },
        selected && { shadowColor: '#ffaa1d', shadowOpacity: 0.45, shadowRadius: 8, elevation: 6 },
        !unlocked && { opacity: 0.78 },
        pressed && { transform: [{ scale: 0.97 }] },
      ]}
    >
      <View style={[styles.rivet, styles.rivetTL, styles.rivetSm]} />
      <View style={[styles.rivet, styles.rivetTR, styles.rivetSm]} />
      <View style={[styles.rivet, styles.rivetBL, styles.rivetSm]} />
      <View style={[styles.rivet, styles.rivetBR, styles.rivetSm]} />

      <Text style={[styles.cardName, selected && { color: '#ffe58f' }]} numberOfLines={1}>
        {st.label.toUpperCase()}
      </Text>
      <Text style={[styles.cardRole, { color: selected ? '#ffb703' : lore.color }]} numberOfLines={1}>
        {sp.label}
      </Text>

      <View style={styles.jetWrap}>
        <Image
          source={PLANE_CARD_PNG[type]}
          style={[styles.jetImg, !unlocked && { opacity: 0.45 }]}
          resizeMode="contain"
        />
        {!unlocked ? (
          <View style={styles.lockPill}>
            <Text style={styles.lockText}>{coinCost > 0 ? `${coinCost}c` : 'LOCKED'}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.statsFooter}>
        <View style={styles.barsCol}>
          {[spdFrac, pwrFrac, armFrac].map((v, idx) => (
            <View key={idx} style={styles.statTrack}>
              <View style={[styles.statFill, { width: `${Math.max(18, Math.round(v * 100))}%`, backgroundColor: barColor }]} />
            </View>
          ))}
        </View>
        <Image source={SPECIAL_BADGE_PNG[sp.kind]} style={styles.spIcon} resizeMode="contain" />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  outerFrame: {
    borderRadius: 10,
    backgroundColor: '#1f2b38',
    borderWidth: 1.5,
    borderColor: '#56697d',
    padding: 3.5,
    position: 'relative',
  },
  outerFrameCompact: {
    borderRadius: 8,
    padding: 2.5,
  },
  innerPanel: {
    borderRadius: 7,
    borderWidth: 1.6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    shadowOpacity: 0.35,
    shadowRadius: 8,
  },
  innerPanelCompact: {
    paddingVertical: 7,
    paddingHorizontal: 10,
    gap: 8,
  },
  rivet: {
    position: 'absolute',
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#7a8ea3',
    borderWidth: 0.8,
    borderColor: '#0b121a',
    zIndex: 4,
  },
  rivetSm: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  rivetTL: { top: 4, left: 4 },
  rivetTR: { top: 4, right: 4 },
  rivetBL: { bottom: 4, left: 4 },
  rivetBR: { bottom: 4, right: 4 },
  iconWrap: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
  },
  title: {
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1.4,
  },
  titleCompact: {
    fontSize: 13,
    letterSpacing: 1.0,
  },
  sub: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.9,
    marginTop: 1,
  },
  subCompact: {
    fontSize: 8,
    letterSpacing: 0.6,
  },
  chevron: {
    fontSize: 24,
    fontWeight: '900',
    lineHeight: 26,
  },
  cardOuter: {
    borderRadius: 8,
    borderWidth: 1.8,
    paddingTop: 6,
    paddingBottom: 6,
    paddingHorizontal: 7,
    alignItems: 'center',
    position: 'relative',
  },
  cardName: {
    color: '#e2ecf5',
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  cardRole: {
    fontSize: 8,
    fontWeight: '900',
    letterSpacing: 0.9,
    marginTop: 1,
  },
  jetWrap: {
    width: '100%',
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 2,
  },
  jetImg: {
    width: 58,
    height: 40,
    transform: [{ rotate: '-28deg' }],
  },
  lockPill: {
    position: 'absolute',
    backgroundColor: 'rgba(4, 10, 20, 0.88)',
    borderWidth: 1,
    borderColor: '#ffd23f',
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  lockText: {
    color: '#ffd23f',
    fontSize: 8,
    fontWeight: '900',
  },
  statsFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    gap: 5,
    marginTop: 2,
  },
  barsCol: {
    flex: 1,
    gap: 3,
  },
  statTrack: {
    height: 3.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
  },
  statFill: {
    height: 3.5,
    borderRadius: 2,
  },
  spIcon: {
    width: 22,
    height: 22,
  },
});
