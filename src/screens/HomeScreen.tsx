import { useEffect, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { go, hostGame, refreshProgression, setName, setPlaneType, toggleSound, toggleVibration, useApp } from '../store/app';
import type { UpdateCheckResult } from '../api/updates';
import { PLANES, PLANE_TYPES } from '../sim/planes';
import { ErrorBanner, theme } from './ui';
import { HangarShowcase, PLANE_LORE } from './HangarShowcase';
import { MenuBackdrop } from './MenuBackdrop';
import { ControlsEditorModal, SettingsModal } from './SettingsModal';
import { AccountModal, AccountTab } from './AccountModal';
import { AdminAnalyticsModal } from './AdminAnalyticsModal';
import { AircraftMiniCard, TacticalPlate } from './TacticalPlate';
import { PLANE_COIN_COSTS } from '../store/progression';
import { AccountSession, fetchGlobalPeoples, getStoredSession, refreshCloudProfile, sendPlaytimeHeartbeat } from '../api/account';
import { playSfx } from '../game/audio';

const MENU_LOGO = require('../../assets/menu_logo.png');
const MENU_SQUADRON_PORTRAIT = require('../../assets/menu_squadron_portrait.png');
const MENU_HERO_LANDSCAPE = require('../../assets/menu_hero_landscape.png');
const MENU_BTN_SOUND = require('../../assets/menu_btn_sound.png');
const MENU_BTN_VIBE = require('../../assets/menu_btn_vibe.png');
const MENU_BTN_CAM = require('../../assets/menu_btn_cam.png');
const MENU_BTN_SETTINGS = require('../../assets/menu_btn_settings.png');
const ICON_SOLO = require('../../assets/btn_special_dash.png');
const ICON_HOST = require('../../assets/btn_missile.png');
const ICON_JOIN = require('../../assets/btn_special_flare.png');
const ICON_FIRE = require('../../assets/btn_fire.png');

const COOL_CALLSIGNS = [
  'VIPER', 'MAVERICK', 'GHOST', 'PHANTOM', 'RAPTOR', 'COBRA',
  'VALKYRIE', 'RAZOR', 'FALCON', 'TITAN', 'STORM', 'SPECTRE',
  'REAPER', 'HAWK', 'SHADOW', 'BLAZE', 'WOLFHOUND', 'HUNTER', 'WARLOCK',
];

function randomCallsign(): string {
  const name = COOL_CALLSIGNS[Math.floor(Math.random() * COOL_CALLSIGNS.length)];
  const num = Math.floor(Math.random() * 90) + 10;
  return `${name}-${num}`;
}

export function HomeScreen({ onCheckUpdate, onSignedOut }: { onCheckUpdate?: () => Promise<UpdateCheckResult | void> | void; onSignedOut?: () => void } = {}) {
  const { width, height } = useWindowDimensions();
  const name = useApp((s) => s.playerName);
  const planeType = useApp((s) => s.planeType);
  const error = useApp((s) => s.error);
  const sound = useApp((s) => s.sound);
  const vibration = useApp((s) => s.vibration);
  const orientation = useApp((s) => s.orientation);
  const progression = useApp((s) => s.progression);
  const [busy, setBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showControlsEditor, setShowControlsEditor] = useState(false);
  const [showHangar, setShowHangar] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [showAdminAnalytics, setShowAdminAnalytics] = useState(false);
  const [accountTab, setAccountTab] = useState<AccountTab>('account');
  const [account, setAccount] = useState<AccountSession | null>(null);
  const [socialStats, setSocialStats] = useState({ friends: 0, pendingIn: 0, totalPilots: 0 });

  const refreshSocial = () => {
    fetchGlobalPeoples()
      .then((list) => {
        setSocialStats({
          friends: list.filter((p) => p.relation === 'friend').length,
          pendingIn: list.filter((p) => p.relation === 'pending_in').length,
          totalPilots: list.length,
        });
      })
      .catch(() => {});
  };

  useEffect(() => {
    getStoredSession().then((s) => {
      setAccount(s);
      refreshProgression().catch(() => {});
      if (s) {
        refreshSocial();
        sendPlaytimeHeartbeat(0).catch(() => {});
        refreshCloudProfile()
          .then((fresh) => {
            if (fresh) setAccount(fresh);
            sendPlaytimeHeartbeat(0).catch(() => {});
          })
          .catch(() => {});
      }
    });
  }, []);

  const openAccountTab = (tab: AccountTab) => {
    if (sound) playSfx('pickup', 0.45);
    setAccountTab(tab);
    setShowAccount(true);
  };

  const rollCallsign = () => {
    if (sound) playSfx('pickup', 0.5);
    setName(randomCallsign());
  };

  const launchSolo = () => {
    if (sound) playSfx('shoot', 0.4);
    go('solo');
  };

  const launchHost = async () => {
    if (sound) playSfx('shoot', 0.4);
    setBusy(true);
    try {
      await hostGame();
    } finally {
      setBusy(false);
    }
  };

  const launchJoin = () => {
    if (sound) playSfx('shoot', 0.4);
    go('join');
  };

  const xpProgress = (progression.xp % 1000) / 1000;
  const isLandscape = orientation === 'landscape' || width > height * 1.15;
  const activeLore = PLANE_LORE[planeType];
  const cardWidth = Math.max(102, Math.floor((width - 36) / 3));

  const renderTopIcons = (compact?: boolean) => {
    const iconSz = compact ? 34 : 38;
    return (
      <View style={styles.topRightCol}>
        <View style={styles.iconBtnRow}>
          <Pressable
            onPress={() => {
              toggleSound();
            }}
            accessibilityRole="button"
            accessibilityLabel={sound ? 'Mute sound' : 'Unmute sound'}
            style={({ pressed }) => [styles.octBtn, !sound && styles.octBtnOff, pressed && { transform: [{ scale: 0.92 }] }]}
          >
            <Image source={MENU_BTN_SOUND} style={{ width: iconSz, height: iconSz }} resizeMode="contain" />
            {!sound ? <View style={styles.offSlash} /> : null}
          </Pressable>

          <Pressable
            onPress={() => {
              if (sound) playSfx('pickup', 0.35);
              toggleVibration();
            }}
            accessibilityRole="button"
            accessibilityLabel={vibration ? 'Disable vibration' : 'Enable vibration'}
            style={({ pressed }) => [styles.octBtn, !vibration && styles.octBtnOff, pressed && { transform: [{ scale: 0.92 }] }]}
          >
            <Image source={MENU_BTN_VIBE} style={{ width: iconSz, height: iconSz }} resizeMode="contain" />
            {!vibration ? <View style={styles.offSlash} /> : null}
          </Pressable>

          <Pressable
            onPress={() => {
              if (sound) playSfx('pickup', 0.4);
              setShowControlsEditor(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Controls Layout"
            style={({ pressed }) => [styles.octBtn, pressed && { transform: [{ scale: 0.92 }] }]}
          >
            <Image source={MENU_BTN_CAM} style={{ width: iconSz, height: iconSz }} resizeMode="contain" />
          </Pressable>

          <Pressable
            onPress={() => {
              if (sound) playSfx('pickup', 0.4);
              setShowSettings(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Settings"
            style={({ pressed }) => [styles.octBtn, pressed && { transform: [{ scale: 0.92 }] }]}
          >
            <Image source={MENU_BTN_SETTINGS} style={{ width: iconSz, height: iconSz }} resizeMode="contain" />
          </Pressable>
        </View>

        <View style={styles.lanBadge}>
          <View style={styles.statusDot} />
          <Text style={styles.lanText}>LAN: READY // 30Hz</Text>
        </View>
      </View>
    );
  };

  const renderPilotStrip = (compact?: boolean) => (
    <View style={[styles.pilotStrip, compact && styles.pilotStripCompact]}>
      <View style={[styles.levelPill, { borderColor: activeLore.color }]}>
        <Text style={[styles.levelCode, { color: activeLore.color }]}>{activeLore.code}</Text>
        <Text style={styles.levelNum}>LV {progression.level}</Text>
      </View>
      <TextInput
        value={name}
        onChangeText={setName}
        style={[styles.callsignInput, compact && { fontSize: 12 }]}
        maxLength={16}
        placeholder="CALLSIGN"
        placeholderTextColor={theme.dim}
        autoCapitalize="characters"
      />
      <Pressable onPress={rollCallsign} style={({ pressed }) => [styles.rerollBtn, pressed && { opacity: 0.6 }]}>
        <Text style={styles.rerollText}>REROLL</Text>
      </Pressable>
      <View style={styles.xpTrackMini}>
        <View style={[styles.xpFillMini, { width: `${Math.max(10, xpProgress * 100)}%` }]} />
      </View>
    </View>
  );

  const renderSocialBar = (compact?: boolean) => (
    <View style={[styles.socialRow, compact && { gap: 5 }]}>
      <Pressable
        onPress={() => openAccountTab('friends')}
        style={({ pressed }) => [
          styles.cmdMiniBtn,
          socialStats.pendingIn > 0 ? styles.cmdMiniAlert : styles.cmdMiniEmerald,
          pressed && { opacity: 0.78, transform: [{ scale: 0.97 }] },
        ]}
      >
        <Text style={[styles.cmdMiniVal, { color: socialStats.pendingIn > 0 ? '#ffd23f' : '#2ee59d' }]}>
          {socialStats.pendingIn > 0 ? `${socialStats.pendingIn} REQ` : socialStats.friends}
        </Text>
        <Text style={styles.cmdMiniLbl}>FRIENDS</Text>
      </Pressable>

      <Pressable
        onPress={() => openAccountTab('peoples')}
        style={({ pressed }) => [styles.cmdMiniBtn, styles.cmdMiniCyan, pressed && { opacity: 0.78, transform: [{ scale: 0.97 }] }]}
      >
        <Text style={[styles.cmdMiniVal, { color: '#00e5ff' }]}>
          {socialStats.totalPilots > 0 ? socialStats.totalPilots : 'FIND'}
        </Text>
        <Text style={styles.cmdMiniLbl}>PEOPLES</Text>
      </Pressable>

      <Pressable
        onPress={() => openAccountTab('board')}
        style={({ pressed }) => [styles.cmdMiniBtn, styles.cmdMiniViolet, pressed && { opacity: 0.78, transform: [{ scale: 0.97 }] }]}
      >
        <Text style={[styles.cmdMiniVal, { color: '#c084fc' }]}>TOP</Text>
        <Text style={styles.cmdMiniLbl}>RANKING</Text>
      </Pressable>

      <Pressable
        onPress={() => openAccountTab('account')}
        style={({ pressed }) => [styles.cmdMiniBtn, styles.cmdMiniGold, pressed && { opacity: 0.78, transform: [{ scale: 0.97 }] }]}
      >
        <Text style={[styles.cmdMiniVal, { color: '#ffd23f' }]} numberOfLines={1}>
          {account ? `${progression.coins}c` : 'SIGN IN'}
        </Text>
        <Text style={styles.cmdMiniLbl}>{account ? `LV ${progression.level}` : 'ACCOUNT'}</Text>
      </Pressable>

      <Pressable
        onPress={() => {
          if (sound) playSfx('pickup', 0.4);
          setShowGuide(true);
        }}
        style={({ pressed }) => [styles.cmdMiniBtn, styles.cmdMiniSlate, pressed && { opacity: 0.78, transform: [{ scale: 0.97 }] }]}
      >
        <Text style={[styles.cmdMiniVal, { color: '#cbd5e1' }]}>?</Text>
        <Text style={styles.cmdMiniLbl}>GUIDE</Text>
      </Pressable>
    </View>
  );

  return (
    <View style={[styles.screen, isLandscape && styles.screenLandscape]}>
      <MenuBackdrop />

      {isLandscape ? (
        /* Landscape command deck styled after image_c6b7b9a0.jpg */
        <View style={styles.landscapeWrap}>
          {/* Dramatic central F-22 formation */}
          <Image source={MENU_HERO_LANDSCAPE} style={styles.landscapeHeroImg} resizeMode="contain" pointerEvents="none" />

          <View style={styles.landscapeCols}>
            {/* Left Command Column */}
            <View style={styles.landscapeLeftCol}>
              <View>
                <Image source={MENU_LOGO} style={styles.logoLandscape} resizeMode="contain" />
                {renderPilotStrip(true)}
                <ErrorBanner message={error} />
              </View>

              <TacticalPlate
                title="SOLO PLAY"
                subtitle="CAMPAIGN & DOGFIGHT"
                tone="amber"
                icon={<Image source={ICON_FIRE} style={styles.plateIconImg} resizeMode="contain" />}
                onPress={launchSolo}
              />

              <View style={styles.leftBottomRow}>
                <TacticalPlate
                  title="HANGAR & JETS"
                  subtitle={`${PLANES[planeType].label.toUpperCase()} · UPGRADE`}
                  tone="slate"
                  compact
                  showChevron={false}
                  icon={<Image source={ICON_SOLO} style={styles.plateIconSmall} resizeMode="contain" />}
                  onPress={() => {
                    if (sound) playSfx('pickup', 0.45);
                    setShowHangar(true);
                  }}
                  style={{ flex: 1 }}
                />
                <Pressable
                  onPress={() => {
                    if (sound) playSfx('pickup', 0.4);
                    setShowGuide(true);
                  }}
                  style={({ pressed }) => [styles.sideUtilBtn, pressed && { opacity: 0.75 }]}
                >
                  <Text style={styles.sideUtilText}>LAN GUIDE</Text>
                </Pressable>
                {account?.isAdmin ? (
                  <Pressable
                    onPress={() => setShowAdminAnalytics(true)}
                    style={({ pressed }) => [styles.sideUtilBtn, styles.adminMiniBtn, pressed && { opacity: 0.75 }]}
                  >
                    <Text style={styles.adminMiniText}>ADMIN</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {/* Open Center Showcase for F-22 formation */}
            <View style={{ flex: 0.72 }} pointerEvents="none" />

            {/* Right Multiplayer & Social Column */}
            <View style={styles.landscapeRightCol}>
              {renderTopIcons(true)}

              <View style={styles.actionStackCompact}>
                <TacticalPlate
                  title={busy ? 'BROADCASTING...' : 'HOST GAME'}
                  subtitle="CREATE LAN / HOTSPOT ROOM"
                  tone="cyan"
                  compact
                  disabled={busy || !name.trim()}
                  icon={<Image source={ICON_HOST} style={styles.plateIconSmall} resizeMode="contain" />}
                  onPress={launchHost}
                />
                <TacticalPlate
                  title="JOIN GAME"
                  subtitle="CONNECT TO HOST"
                  tone="cyan"
                  compact
                  disabled={!name.trim()}
                  icon={<Image source={ICON_JOIN} style={styles.plateIconSmall} resizeMode="contain" />}
                  onPress={launchJoin}
                />
              </View>

              {renderSocialBar(true)}
            </View>
          </View>
        </View>
      ) : (
        /* Portrait tactical command menu styled after image_7fe37663.jpg */
        <View style={styles.portraitWrap}>
          {/* Top Utility Icons + Admin + LAN Pill */}
          <View style={styles.portraitTopRow}>
            <View style={styles.topLeftRow}>
              {account?.isAdmin ? (
                <Pressable
                  onPress={() => setShowAdminAnalytics(true)}
                  style={({ pressed }) => [styles.adminMiniBtn, pressed && { opacity: 0.75 }]}
                >
                  <Text style={styles.adminMiniText}>ADMIN</Text>
                </Pressable>
              ) : null}
            </View>
            {renderTopIcons(false)}
          </View>

          <ErrorBanner message={error} />

          {/* Winged Metallic Hero Crest + Pilot Badge + 5-Jet Squadron */}
          <View style={styles.heroBlock}>
            <Image source={MENU_LOGO} style={styles.logoPortrait} resizeMode="contain" />
            {renderPilotStrip(false)}
            <Image source={MENU_SQUADRON_PORTRAIT} style={styles.squadronPortrait} resizeMode="contain" />
          </View>

          {/* Main Riveted Combat Buttons */}
          <View style={styles.actionStack}>
            <TacticalPlate
              title="SOLO VS BOTS"
              subtitle="CAMPAIGN & PRACTICE"
              tone="amber"
              icon={<Image source={ICON_FIRE} style={styles.plateIconImg} resizeMode="contain" />}
              onPress={launchSolo}
            />
            <TacticalPlate
              title={busy ? 'BROADCASTING...' : 'HOST GAME'}
              subtitle="CREATE HOTSPOT / LAN ROOM"
              tone="cyan"
              disabled={busy || !name.trim()}
              icon={<Image source={ICON_HOST} style={styles.plateIconImg} resizeMode="contain" />}
              onPress={launchHost}
            />
            <TacticalPlate
              title="JOIN GAME"
              subtitle="CONNECT TO LOCAL HOST"
              tone="cyan"
              disabled={!name.trim()}
              icon={<Image source={ICON_JOIN} style={styles.plateIconImg} resizeMode="contain" />}
              onPress={launchJoin}
            />
          </View>

          {/* All Social & Command Shortcut Buttons */}
          {renderSocialBar(false)}

          {/* Bottom Riveted Aircraft Cards + Full Hangar Button */}
          <View style={styles.cardsSection}>
            <View style={styles.cardsHeaderRow}>
              <Text style={styles.cardsHeaderTitle}>SELECT AIRCRAFT ({PLANE_TYPES.indexOf(planeType) + 1}/{PLANE_TYPES.length})</Text>
              <Pressable
                onPress={() => {
                  if (sound) playSfx('pickup', 0.45);
                  setShowHangar(true);
                }}
                style={({ pressed }) => [styles.hangarExpandBtn, pressed && { opacity: 0.75 }]}
              >
                <Text style={styles.hangarExpandText}>FULL HANGAR ›</Text>
              </Pressable>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.cardsScrollContent}
            >
              {PLANE_TYPES.map((t) => {
                const unlocked = progression.unlockedPlanes.includes(t);
                return (
                  <AircraftMiniCard
                    key={t}
                    type={t}
                    width={cardWidth}
                    selected={planeType === t}
                    unlocked={unlocked}
                    coinCost={PLANE_COIN_COSTS[t]}
                    onPress={() => {
                      if (sound) playSfx('pickup', 0.45);
                      if (unlocked) {
                        setPlaneType(t);
                      } else {
                        setShowHangar(true);
                      }
                    }}
                  />
                );
              })}
            </ScrollView>
          </View>
        </View>
      )}

      {/* Full Hangar Showcase Modal (all 8 planes, 3D/Skia spinning preview, coin unlocks, full lore) */}
      <Modal visible={showHangar} transparent animationType="fade" onRequestClose={() => setShowHangar(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.hangarModalBox, isLandscape && { maxWidth: 680 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>AIRBASE HANGAR // ARMORY</Text>
              <Pressable onPress={() => setShowHangar(false)} hitSlop={10}>
                <Text style={styles.modalCloseText}>[CLOSE]</Text>
              </Pressable>
            </View>
            <HangarShowcase
              selectedType={planeType}
              onSelect={(t) => {
                setPlaneType(t);
              }}
              compact={isLandscape}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </Modal>

      {/* Clean Tactical Multiplayer Instructions Modal */}
      <Modal visible={showGuide} transparent animationType="fade" onRequestClose={() => setShowGuide(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>HOTSPOT MULTIPLAYER GUIDE</Text>
              <Pressable onPress={() => setShowGuide(false)} hitSlop={10}>
                <Text style={styles.modalCloseText}>[X]</Text>
              </Pressable>
            </View>

            <View style={styles.guideStepRow}>
              <View style={styles.guideNumBadge}>
                <Text style={styles.guideNumText}>01</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.guideStepTitle}>HOST TURNS ON HOTSPOT</Text>
                <Text style={styles.guideStepDesc}>Enable Wi-Fi hotspot in your phone settings. No internet or mobile data required.</Text>
              </View>
            </View>

            <View style={styles.guideStepRow}>
              <View style={styles.guideNumBadge}>
                <Text style={styles.guideNumText}>02</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.guideStepTitle}>SQUAD MATES CONNECT</Text>
                <Text style={styles.guideStepDesc}>Other pilots connect their phones to the host’s Wi-Fi hotspot.</Text>
              </View>
            </View>

            <View style={styles.guideStepRow}>
              <View style={[styles.guideNumBadge, { borderColor: theme.accent }]}>
                <Text style={[styles.guideNumText, { color: theme.accent }]}>03</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.guideStepTitle, { color: theme.accent }]}>SCRAMBLE INTO BATTLE</Text>
                <Text style={styles.guideStepDesc}>Host taps HOST GAME. Other pilots tap JOIN GAME to auto-scan and dogfight!</Text>
              </View>
            </View>

            <Pressable
              onPress={() => setShowGuide(false)}
              style={({ pressed }) => [styles.modalConfirmBtn, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.modalConfirmText}>ACKNOWLEDGE</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <SettingsModal
        visible={showSettings}
        onClose={() => setShowSettings(false)}
        onOpenControlsEditor={() => setShowControlsEditor(true)}
        onOpenGuide={() => setShowGuide(true)}
        onCheckUpdate={onCheckUpdate}
      />

      <ControlsEditorModal
        visible={showControlsEditor}
        onClose={() => setShowControlsEditor(false)}
      />

      <AccountModal
        visible={showAccount}
        defaultCallsign={name}
        initialTab={accountTab}
        onClose={() => {
          setShowAccount(false);
          if (account) refreshSocial();
        }}
        onSessionChange={(next) => {
          setAccount(next);
          refreshProgression().catch(() => {});
          if (next) {
            refreshSocial();
          } else {
            setSocialStats({ friends: 0, pendingIn: 0, totalPilots: 0 });
            setShowAccount(false);
            onSignedOut?.();
          }
        }}
      />

      <AdminAnalyticsModal
        visible={showAdminAnalytics}
        onClose={() => setShowAdminAnalytics(false)}
      />
    </View>
  );
}

const TOP_SAFE_PAD = Platform.OS === 'android' ? Math.max(24, (StatusBar.currentHeight ?? 24) + 4) : 18;

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#040914',
    paddingHorizontal: 12,
    paddingTop: TOP_SAFE_PAD,
    paddingBottom: 10,
  },
  screenLandscape: {
    paddingHorizontal: 14,
    paddingTop: Math.max(12, TOP_SAFE_PAD * 0.55),
    paddingBottom: 8,
  },
  portraitWrap: {
    flex: 1,
    justifyContent: 'space-between',
  },
  portraitTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  topLeftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topRightCol: {
    alignItems: 'flex-end',
    gap: 4,
  },
  iconBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  octBtn: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  octBtnOff: {
    opacity: 0.45,
  },
  offSlash: {
    position: 'absolute',
    width: 24,
    height: 2.5,
    backgroundColor: '#ff4d4d',
    transform: [{ rotate: '-45deg' }],
    borderRadius: 2,
  },
  lanBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(6, 20, 32, 0.85)',
    borderWidth: 1,
    borderColor: 'rgba(46, 229, 157, 0.4)',
    borderRadius: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#2ee59d',
  },
  lanText: {
    color: '#9ee6cf',
    fontSize: 8.5,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  heroBlock: {
    alignItems: 'center',
    gap: 4,
  },
  logoPortrait: {
    width: '100%',
    height: 76,
  },
  logoLandscape: {
    width: '100%',
    height: 58,
    marginBottom: 4,
  },
  squadronPortrait: {
    width: '100%',
    height: 82,
    marginTop: 2,
  },
  pilotStrip: {
    width: '92%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(11, 22, 36, 0.90)',
    borderWidth: 1.2,
    borderColor: '#485d72',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 7,
    position: 'relative',
    overflow: 'hidden',
  },
  pilotStripCompact: {
    width: '100%',
    paddingVertical: 3,
  },
  levelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(12, 42, 34, 0.85)',
    borderWidth: 1,
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  levelCode: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  levelNum: {
    color: '#6ef2be',
    fontSize: 9,
    fontWeight: '900',
  },
  callsignInput: {
    flex: 1,
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.9,
    paddingVertical: 1,
  },
  rerollBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
  },
  rerollText: {
    color: '#cbd5e1',
    fontSize: 8.5,
    fontWeight: '900',
    letterSpacing: 0.6,
  },
  xpTrackMini: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  xpFillMini: {
    height: 2,
    backgroundColor: '#2ee59d',
  },
  actionStack: {
    gap: 7,
  },
  actionStackCompact: {
    gap: 8,
  },
  plateIconImg: {
    width: 38,
    height: 38,
  },
  plateIconSmall: {
    width: 30,
    height: 30,
  },
  socialRow: {
    flexDirection: 'row',
    gap: 6,
  },
  cmdMiniBtn: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1.2,
    paddingVertical: 5,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cmdMiniEmerald: {
    borderColor: 'rgba(46, 229, 157, 0.5)',
    backgroundColor: 'rgba(7, 36, 30, 0.82)',
  },
  cmdMiniAlert: {
    borderColor: '#ffd23f',
    backgroundColor: 'rgba(58, 38, 10, 0.88)',
  },
  cmdMiniCyan: {
    borderColor: 'rgba(0, 210, 255, 0.5)',
    backgroundColor: 'rgba(7, 28, 46, 0.82)',
  },
  cmdMiniViolet: {
    borderColor: 'rgba(192, 132, 252, 0.5)',
    backgroundColor: 'rgba(30, 15, 50, 0.82)',
  },
  cmdMiniGold: {
    borderColor: 'rgba(255, 210, 63, 0.55)',
    backgroundColor: 'rgba(42, 30, 10, 0.82)',
  },
  cmdMiniSlate: {
    borderColor: '#4e6275',
    backgroundColor: 'rgba(15, 25, 38, 0.84)',
  },
  cmdMiniVal: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  cmdMiniLbl: {
    color: '#94a3b8',
    fontSize: 7.5,
    fontWeight: '900',
    letterSpacing: 0.7,
    marginTop: 1,
  },
  cardsSection: {
    gap: 4,
  },
  cardsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  cardsHeaderTitle: {
    color: '#8da3b8',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
  },
  hangarExpandBtn: {
    backgroundColor: 'rgba(255, 162, 27, 0.16)',
    borderWidth: 1,
    borderColor: '#ff9e1b',
    borderRadius: 5,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  hangarExpandText: {
    color: '#ffd23f',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  cardsScrollContent: {
    gap: 6,
    paddingHorizontal: 1,
  },
  landscapeWrap: {
    flex: 1,
    position: 'relative',
  },
  landscapeHeroImg: {
    position: 'absolute',
    alignSelf: 'center',
    top: '8%',
    width: '40%',
    height: '86%',
  },
  landscapeCols: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    justifyContent: 'space-between',
  },
  landscapeLeftCol: {
    flex: 1.05,
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  landscapeRightCol: {
    flex: 1.05,
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  leftBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sideUtilBtn: {
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: 8,
    backgroundColor: 'rgba(15, 25, 38, 0.90)',
    borderWidth: 1.4,
    borderColor: '#56697d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sideUtilText: {
    color: '#cbd5e1',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.7,
  },
  adminMiniBtn: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: 'rgba(244, 63, 94, 0.22)',
    borderWidth: 1.2,
    borderColor: '#fb7185',
  },
  adminMiniText: {
    color: '#fda4af',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.84)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  hangarModalBox: {
    width: '100%',
    maxWidth: 460,
    height: '84%',
    backgroundColor: '#071224',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#ff9e1b',
    padding: 14,
    gap: 10,
  },
  modalBox: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#071224',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#00e5ff',
    padding: 18,
    gap: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
    paddingBottom: 8,
  },
  modalTitle: {
    color: '#00e5ff',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 1,
  },
  modalCloseText: {
    color: '#ffd23f',
    fontSize: 12,
    fontWeight: '900',
  },
  guideStepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  guideNumBadge: {
    width: 32,
    height: 32,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#00e5ff',
    backgroundColor: 'rgba(0, 229, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  guideNumText: {
    color: '#00e5ff',
    fontSize: 13,
    fontWeight: '900',
  },
  guideStepTitle: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  guideStepDesc: {
    color: '#94a3b8',
    fontSize: 11,
    lineHeight: 15,
  },
  modalConfirmBtn: {
    backgroundColor: 'rgba(0, 229, 255, 0.15)',
    borderWidth: 1,
    borderColor: '#00e5ff',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 4,
  },
  modalConfirmText: {
    color: '#00e5ff',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
  },
});
