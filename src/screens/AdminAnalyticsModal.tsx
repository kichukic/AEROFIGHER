import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { AdminAnalyticsReport, AdminUserAnalytics, fetchAdminAnalytics } from '../api/account';
import { theme } from './ui';

interface Props {
  visible: boolean;
  onClose: () => void;
}

function fmtDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function AdminAnalyticsModal({ visible, onClose }: Props) {
  const [report, setReport] = useState<AdminAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await fetchAdminAnalytics();
      setReport(data);
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    fetchAdminAnalytics()
      .then((data) => {
        if (!cancelled) {
          setReport(data);
          setErr(null);
        }
      })
      .catch((e) => {
        if (!cancelled) setErr(String((e as Error)?.message ?? e));
      });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const filteredUsers = useMemo(() => {
    const users = report?.users ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.callsign.toLowerCase().includes(q) ||
        u.deviceName.toLowerCase().includes(q) ||
        u.platform.toLowerCase().includes(q),
    );
  }, [report, query]);

  const renderUserCard = (u: AdminUserAnalytics) => {
    const isExpanded = expandedId === u.userId;
    const maxDaySec = Math.max(1, ...u.dailyBreakdown.map((d) => d.seconds));
    return (
      <Pressable
        key={u.userId}
        onPress={() => setExpandedId(isExpanded ? null : u.userId)}
        style={styles.userCard}
      >
        <View style={styles.userTopRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.userCallsign} numberOfLines={1}>
              {u.callsign} · LV {u.level}
            </Text>
            <Text style={styles.deviceLine} numberOfLines={1}>
              📱 {u.deviceName}
            </Text>
          </View>
          <View style={styles.timeBadgeCol}>
            <Text style={styles.totalTimeVal}>{fmtDuration(u.totalPlayTimeSeconds)}</Text>
            <Text style={styles.todayTimeVal}>TODAY {fmtDuration(u.todayPlayTimeSeconds)}</Text>
          </View>
        </View>

        <View style={styles.metaRow}>
          <Text style={styles.metaText}>
            {u.matches} Matches · {u.kills} Kills · {u.wins} Wins · 🪙 {u.coins}
          </Text>
          <Text style={styles.expandHint}>{isExpanded ? 'HIDE DAYS ▲' : 'PER-DAY ▼'}</Text>
        </View>

        {isExpanded ? (
          <View style={styles.dailyBox}>
            {u.dailyBreakdown.length === 0 ? (
              <Text style={styles.emptyText}>No daily playtime recorded yet.</Text>
            ) : (
              u.dailyBreakdown.map((d) => (
                <View key={d.date} style={styles.dailyRow}>
                  <Text style={styles.dailyDate}>{d.date}</Text>
                  <View style={styles.dailyBarTrack}>
                    <View style={[styles.dailyBarFill, { width: `${Math.max(6, (d.seconds / maxDaySec) * 100)}%` }]} />
                  </View>
                  <Text style={styles.dailySec}>{fmtDuration(d.seconds)}</Text>
                </View>
              ))
            )}
          </View>
        ) : null}
      </Pressable>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>ADMIN ANALYTICS REPORT</Text>
              <Text style={styles.subtitle}>DEVICES · TOTAL PLAYTIME · PER-DAY BREAKDOWN</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Pressable onPress={load} hitSlop={8}>
                <Text style={styles.refreshText}>↻</Text>
              </Pressable>
              <Pressable onPress={onClose} hitSlop={10}>
                <Text style={styles.closeText}>[X]</Text>
              </Pressable>
            </View>
          </View>

          {report ? (
            <View style={styles.kpiRow}>
              <View style={styles.kpiBox}>
                <Text style={styles.kpiVal}>{report.totalPilots}</Text>
                <Text style={styles.kpiLbl}>PILOTS</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={[styles.kpiVal, { color: '#2ee59d' }]}>{report.activeTodayCount}</Text>
                <Text style={styles.kpiLbl}>ACTIVE TODAY</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={[styles.kpiVal, { color: theme.accent }]}>{fmtDuration(report.todayPlayTimeSeconds)}</Text>
                <Text style={styles.kpiLbl}>TODAY PLAY</Text>
              </View>
              <View style={styles.kpiBox}>
                <Text style={[styles.kpiVal, { color: theme.cyan }]}>{fmtDuration(report.totalPlayTimeSeconds)}</Text>
                <Text style={styles.kpiLbl}>TOTAL PLAY</Text>
              </View>
            </View>
          ) : null}

          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search callsign or device model..."
            placeholderTextColor="#64748b"
            style={styles.searchInput}
          />

          {err ? <Text style={styles.errText}>{err}</Text> : null}

          <ScrollView style={{ maxHeight: 330 }} contentContainerStyle={{ gap: 8 }}>
            {loading && !report ? (
              <ActivityIndicator color={theme.cyan} style={{ marginVertical: 24 }} />
            ) : filteredUsers.length === 0 ? (
              <Text style={styles.emptyText}>No matching pilot records.</Text>
            ) : (
              filteredUsers.map(renderUserCard)
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 16, 0.86)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  card: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: '#071224',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#ffd23f',
    padding: 14,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.1)',
    paddingBottom: 8,
  },
  title: { color: '#ffd23f', fontSize: 15, fontWeight: '900', letterSpacing: 1 },
  subtitle: { color: '#94a3b8', fontSize: 9, fontWeight: '800', letterSpacing: 0.7, marginTop: 2 },
  refreshText: { color: '#00e5ff', fontSize: 16, fontWeight: '900' },
  closeText: { color: '#94a3b8', fontSize: 14, fontWeight: '900' },
  kpiRow: { flexDirection: 'row', gap: 6 },
  kpiBox: {
    flex: 1,
    backgroundColor: 'rgba(12, 27, 51, 0.9)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    paddingVertical: 7,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  kpiVal: { color: '#ffffff', fontSize: 13, fontWeight: '900' },
  kpiLbl: { color: '#94a3b8', fontSize: 8, fontWeight: '800', letterSpacing: 0.6, marginTop: 2 },
  searchInput: {
    backgroundColor: '#040b17',
    borderWidth: 1,
    borderColor: 'rgba(0,229,255,0.28)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  errText: { color: '#ff5d73', fontSize: 12, fontWeight: '700' },
  emptyText: { color: '#94a3b8', fontSize: 12, textAlign: 'center', paddingVertical: 12 },
  userCard: {
    backgroundColor: 'rgba(12, 27, 51, 0.8)',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.2)',
    padding: 10,
    gap: 6,
  },
  userTopRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  userCallsign: { color: '#ffffff', fontSize: 13, fontWeight: '900' },
  deviceLine: { color: '#00e5ff', fontSize: 11, fontWeight: '700', marginTop: 2 },
  timeBadgeCol: { alignItems: 'flex-end' },
  totalTimeVal: { color: '#ffd23f', fontSize: 13, fontWeight: '900' },
  todayTimeVal: { color: '#2ee59d', fontSize: 9, fontWeight: '900', marginTop: 2 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  metaText: { color: '#94a3b8', fontSize: 10, fontWeight: '700' },
  expandHint: { color: '#00e5ff', fontSize: 9, fontWeight: '900', letterSpacing: 0.5 },
  dailyBox: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)',
    paddingTop: 6,
    gap: 4,
  },
  dailyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dailyDate: { color: '#cbd5e1', fontSize: 10, fontWeight: '700', width: 76 },
  dailyBarTrack: {
    flex: 1,
    height: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 3,
    overflow: 'hidden',
  },
  dailyBarFill: { height: 6, backgroundColor: '#00e5ff', borderRadius: 3 },
  dailySec: { color: '#ffd23f', fontSize: 10, fontWeight: '900', width: 52, textAlign: 'right' },
});
