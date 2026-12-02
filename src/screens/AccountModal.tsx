import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  acceptFriend,
  AccountSession,
  addFriend,
  fetchGlobalPeoples,
  fetchLeaderboard,
  getStoredSession,
  GlobalPerson,
  LeaderboardPilot,
  loginWithPhone,
  logoutAccount,
  refreshCloudProfile,
  removeFriend,
} from '../api/account';
import { theme } from './ui';

export type AccountTab = 'account' | 'friends' | 'peoples' | 'board';

interface Props {
  visible: boolean;
  defaultCallsign: string;
  initialTab?: AccountTab;
  onClose: () => void;
  onSessionChange?: (session: AccountSession | null) => void;
}

export function AccountModal({ visible, defaultCallsign, initialTab = 'account', onClose, onSessionChange }: Props) {
  const [tab, setTab] = useState<AccountTab>(initialTab);
  const [wasVisible, setWasVisible] = useState(visible);
  const [session, setSession] = useState<AccountSession | null>(null);
  const [phone, setPhone] = useState('');
  const [callsign, setCallsign] = useState(defaultCallsign);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [board, setBoard] = useState<LeaderboardPilot[]>([]);
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [peoples, setPeoples] = useState<GlobalPerson[]>([]);
  const [loadingPeoples, setLoadingPeoples] = useState(false);
  const [search, setSearch] = useState('');
  const [actingId, setActingId] = useState<string | null>(null);

  if (visible && !wasVisible) {
    setWasVisible(true);
    setTab(initialTab);
  } else if (!visible && wasVisible) {
    setWasVisible(false);
  }

  const loadBoard = async () => {
    setLoadingBoard(true);
    setErr(null);
    try {
      setBoard(await fetchLeaderboard());
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setLoadingBoard(false);
    }
  };

  const loadPeoples = async () => {
    setLoadingPeoples(true);
    setErr(null);
    try {
      setPeoples(await fetchGlobalPeoples());
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setLoadingPeoples(false);
    }
  };

  useEffect(() => {
    if (!visible) return;
    getStoredSession().then((s) => {
      setErr(null);
      setCallsign(defaultCallsign);
      setSession(s);
      if (initialTab === 'peoples' || initialTab === 'friends') {
        loadPeoples();
      } else if (initialTab === 'board') {
        loadBoard();
      }
      if (s) {
        refreshCloudProfile()
          .then((fresh) => {
            if (fresh) {
              setSession(fresh);
              onSessionChange?.(fresh);
            }
          })
          .catch(() => {});
      }
    });
  }, [visible, initialTab, defaultCallsign, onSessionChange]);

  const handleFriendAction = async (person: GlobalPerson) => {
    setActingId(person.userId);
    setErr(null);
    try {
      if (person.relation === 'none') {
        const res = await addFriend(person.userId);
        setPeoples((prev) =>
          prev.map((p) => (p.userId === person.userId ? { ...p, relation: res.relation, requestId: res.requestId ?? null } : p)),
        );
      } else if (person.relation === 'pending_in' && person.requestId) {
        const res = await acceptFriend(person.requestId);
        setPeoples((prev) =>
          prev.map((p) => (p.userId === person.userId ? { ...p, relation: res.relation } : p)),
        );
      } else {
        await removeFriend(person.userId);
        setPeoples((prev) =>
          prev.map((p) => (p.userId === person.userId ? { ...p, relation: 'none', requestId: null } : p)),
        );
      }
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setActingId(null);
    }
  };

  const handleLogin = async () => {
    setBusy(true);
    setErr(null);
    try {
      const next = await loginWithPhone(phone, callsign);
      setSession(next);
      onSessionChange?.(next);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    await logoutAccount();
    setSession(null);
    onSessionChange?.(null);
  };

  const q = search.trim().toLowerCase();
  const filteredPeoples = q ? peoples.filter((p) => p.callsign.toLowerCase().includes(q)) : peoples;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={styles.card}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>PILOT ACCOUNT</Text>
              <Text style={styles.subtitle}>CLOUD STATS · GLOBAL PEOPLES · LEADERBOARD</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Text style={styles.closeText}>[X]</Text>
            </Pressable>
          </View>

          <View style={styles.tabs}>
            <Pressable
              onPress={() => setTab('account')}
              style={[styles.tabBtn, tab === 'account' && styles.tabActive]}
            >
              <Text style={[styles.tabText, tab === 'account' && { color: theme.accent }]}>PROFILE</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setTab('friends');
                loadPeoples();
              }}
              style={[styles.tabBtn, tab === 'friends' && styles.tabActive]}
            >
              <Text style={[styles.tabText, tab === 'friends' && { color: theme.cyan }]}>FRIENDS</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setTab('peoples');
                loadPeoples();
              }}
              style={[styles.tabBtn, tab === 'peoples' && styles.tabActive]}
            >
              <Text style={[styles.tabText, tab === 'peoples' && { color: theme.cyan }]}>PEOPLES</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setTab('board');
                loadBoard();
              }}
              style={[styles.tabBtn, tab === 'board' && styles.tabActive]}
            >
              <Text style={[styles.tabText, tab === 'board' && { color: theme.cyan }]}>TOP</Text>
            </Pressable>
          </View>

          {err ? <Text style={styles.errText}>{err}</Text> : null}

          {tab === 'account' ? (
            session ? (
              <View style={{ gap: 10 }}>
                <View style={styles.statCard}>
                  <Text style={styles.pilotName}>{session.profile.callsign} · LVL {session.profile.level}</Text>
                  <Text style={styles.statLine}>
                    🪙 {session.profile.coins ?? 0}  ·  XP {session.profile.xp}  ·  Kills {session.profile.kills}  ·  Wins {session.profile.wins}  ·  Best {session.profile.highScore}
                  </Text>
                </View>

                <View style={styles.statCard}>
                  <Text style={styles.secLabel}>UNLOCKED AIRCRAFT</Text>
                  <Text style={styles.valText}>{session.profile.unlockedPlanes.join(', ').toUpperCase()}</Text>
                  <Text style={[styles.secLabel, { marginTop: 8 }]}>MEDALS</Text>
                  <Text style={styles.valText}>
                    {session.profile.medals.length ? session.profile.medals.join(', ').toUpperCase() : 'NONE YET — PLAY A MATCH!'}
                  </Text>
                </View>

                <Pressable onPress={handleLogout} style={({ pressed }) => [styles.logoutBtn, pressed && { opacity: 0.8 }]}>
                  <Text style={styles.logoutText}>SIGN OUT</Text>
                </Pressable>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                <Text style={styles.dim}>
                  Sign in or create an account to sync XP, medals, unlocked planes, and add friends.
                </Text>
                <Text style={styles.secLabel}>MOBILE NUMBER (WITH COUNTRY CODE)</Text>
                <TextInput
                  value={phone}
                  onChangeText={setPhone}
                  keyboardType="phone-pad"
                  placeholder="e.g. 919876543210"
                  placeholderTextColor="#64748b"
                  style={styles.input}
                />
                <Text style={styles.secLabel}>PILOT CALLSIGN</Text>
                <TextInput
                  value={callsign}
                  onChangeText={setCallsign}
                  maxLength={24}
                  placeholder="Callsign"
                  placeholderTextColor="#64748b"
                  style={styles.input}
                />
                <Pressable
                  disabled={busy}
                  onPress={handleLogin}
                  style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }, busy && { opacity: 0.5 }]}
                >
                  {busy ? <ActivityIndicator color="#04111d" /> : <Text style={styles.primaryText}>SIGN IN / CREATE ACCOUNT</Text>}
                </Pressable>
              </View>
            )
          ) : tab === 'peoples' || tab === 'friends' ? (
            <View style={{ gap: 8 }}>
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder={tab === 'friends' ? 'Search friends...' : 'Search pilot callsign...'}
                placeholderTextColor="#64748b"
                style={styles.searchInput}
              />
              <ScrollView style={{ maxHeight: 260 }} contentContainerStyle={{ gap: 6 }}>
                {loadingPeoples ? (
                  <ActivityIndicator color={theme.cyan} style={{ marginVertical: 20 }} />
                ) : (() => {
                  const list =
                    tab === 'friends'
                      ? filteredPeoples
                          .filter((p) => p.relation !== 'none')
                          .sort((a, b) => {
                            const rank = (r: GlobalPerson['relation']) => (r === 'pending_in' ? 0 : r === 'friend' ? 1 : 2);
                            return rank(a.relation) - rank(b.relation);
                          })
                      : filteredPeoples;
                  if (list.length === 0) {
                    return (
                      <Text style={styles.dim}>
                        {tab === 'friends'
                          ? 'No friends yet. Open PEOPLES to add pilots!'
                          : 'No pilots found.'}
                      </Text>
                    );
                  }
                  return list.map((person) => {
                    const isActing = actingId === person.userId;
                    const btnLabel =
                      person.relation === 'friend'
                        ? '✓ FRIEND'
                        : person.relation === 'pending_out'
                          ? 'REQUESTED'
                          : person.relation === 'pending_in'
                            ? 'ACCEPT'
                            : '+ ADD';
                    return (
                      <View key={person.userId} style={styles.lbRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.lbName} numberOfLines={1}>{person.callsign}</Text>
                          <Text style={styles.lbMeta}>LV {person.level} · {person.xp} XP · {person.kills}K · {person.wins}W</Text>
                        </View>
                        <Pressable
                          disabled={isActing}
                          onPress={() => handleFriendAction(person)}
                          style={({ pressed }) => [
                            styles.friendBtn,
                            person.relation === 'friend' && styles.friendBtnActive,
                            person.relation === 'pending_in' && styles.friendBtnAccept,
                            pressed && { opacity: 0.75 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.friendBtnText,
                              person.relation === 'friend' && { color: '#2ee59d' },
                              person.relation === 'pending_in' && { color: '#04111d' },
                            ]}
                          >
                            {isActing ? '...' : btnLabel}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  });
                })()}
              </ScrollView>
            </View>
          ) : (
            <ScrollView style={{ maxHeight: 280 }} contentContainerStyle={{ gap: 6 }}>
              {loadingBoard ? (
                <ActivityIndicator color={theme.cyan} style={{ marginVertical: 20 }} />
              ) : board.length === 0 ? (
                <Text style={styles.dim}>No pilots on the leaderboard yet.</Text>
              ) : (
                board.map((p, idx) => (
                  <View key={`${p.callsign}-${idx}`} style={styles.lbRow}>
                    <Text style={[styles.lbRank, idx === 0 && { color: theme.accent }]}>#{idx + 1}</Text>
                    <Text style={styles.lbName} numberOfLines={1}>{p.callsign}</Text>
                    <Text style={styles.lbMeta}>LV {p.level} · {p.xp} XP · {p.kills}K</Text>
                  </View>
                ))
              )}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(2,6,16,0.84)', alignItems: 'center', justifyContent: 'center', padding: 18 },
  card: { width: '100%', maxWidth: 440, backgroundColor: '#071326', borderRadius: 16, borderWidth: 1.5, borderColor: 'rgba(0,229,255,0.45)', padding: 18 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  title: { color: theme.accent, fontSize: 18, fontWeight: '900', letterSpacing: 1.1 },
  subtitle: { color: theme.dim, fontSize: 10, fontWeight: '700', letterSpacing: 0.9, marginTop: 2 },
  closeText: { color: theme.dim, fontSize: 14, fontWeight: '900' },
  tabs: { flexDirection: 'row', gap: 6, marginBottom: 12 },
  tabBtn: { flex: 1, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)', alignItems: 'center' },
  tabActive: { borderColor: theme.cyan, backgroundColor: 'rgba(0,229,255,0.1)' },
  tabText: { color: '#94a3b8', fontSize: 10, fontWeight: '900', letterSpacing: 0.6 },
  errText: { color: '#ff6b6b', fontSize: 12, fontWeight: '700', marginBottom: 8 },
  dim: { color: '#94a3b8', fontSize: 12, lineHeight: 17 },
  secLabel: { color: theme.dim, fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  input: { backgroundColor: '#0c1d38', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: '#f8fafc', fontSize: 14, fontWeight: '700' },
  searchInput: { backgroundColor: '#0c1d38', borderWidth: 1, borderColor: 'rgba(0,229,255,0.3)', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, color: '#f8fafc', fontSize: 13, fontWeight: '600' },
  primaryBtn: { marginTop: 6, backgroundColor: theme.accent, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  primaryText: { color: '#04111d', fontSize: 13, fontWeight: '900', letterSpacing: 0.8 },
  statCard: { backgroundColor: 'rgba(255,255,255,0.04)', borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', padding: 12 },
  pilotName: { color: theme.accent, fontSize: 16, fontWeight: '900' },
  statLine: { color: '#e2e8f0', fontSize: 12, fontWeight: '700', marginTop: 6 },
  valText: { color: '#e2e8f0', fontSize: 12, fontWeight: '700', marginTop: 3 },
  logoutBtn: { paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,107,107,0.5)', alignItems: 'center' },
  logoutText: { color: '#ff6b6b', fontSize: 12, fontWeight: '900' },
  lbRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,255,255,0.04)', borderRadius: 8, paddingVertical: 8, paddingHorizontal: 10 },
  lbRank: { color: theme.cyan, fontSize: 12, fontWeight: '900', width: 28 },
  lbName: { color: '#f8fafc', fontSize: 13, fontWeight: '800', flex: 1 },
  lbMeta: { color: '#94a3b8', fontSize: 11, fontWeight: '700' },
  friendBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: theme.cyan, backgroundColor: 'rgba(0,229,255,0.12)' },
  friendBtnActive: { borderColor: '#2ee59d', backgroundColor: 'rgba(46,229,157,0.12)' },
  friendBtnAccept: { borderColor: theme.accent, backgroundColor: theme.accent },
  friendBtnText: { color: theme.cyan, fontSize: 10, fontWeight: '900', letterSpacing: 0.6 },
});
