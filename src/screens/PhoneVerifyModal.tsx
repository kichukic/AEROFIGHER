import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { theme } from './ui';

const CLIENT_ID = process.env.EXPO_PUBLIC_PHONE_EMAIL_CLIENT_ID ?? '15557258674807780720';
const PHONE_LOGIN_URL = 'https://auth.phone.email/log-in';
const DEVICE_KEY = 'aerofighter.phone.email.device.v1';

const BRIDGE = `
  (function () {
    function send(message) {
      window.ReactNativeWebView.postMessage(JSON.stringify(message));
    }
    window.flutter_inappwebview = {
      callHandler: function (name, params) { send({ kind: 'phone', handler: name, params: params }); },
    };
  })();
  true;
`;

async function getDeviceId(): Promise<string> {
  const saved = await AsyncStorage.getItem(DEVICE_KEY).catch(() => null);
  if (saved) return saved;
  const id = Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
  await AsyncStorage.setItem(DEVICE_KEY, id).catch(() => {});
  return id;
}

interface Props {
  visible: boolean;
  onVerified: (accessToken: string) => void;
  onClose: () => void;
}

export function PhoneVerifyModal({ visible, onVerified, onClose }: Props) {
  const [device, setDevice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!visible) return;
    getDeviceId().then(setDevice);
  }, [visible]);

  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const message = JSON.parse(event.nativeEvent.data);
      if (message?.kind === 'phone' && message.handler === 'sendTokenToApp') {
        const token = message.params?.access_token;
        if (typeof token === 'string' && token) {
          onVerified(token);
        }
      }
    } catch {
      // Ignore unrelated WebView messages
    }
  };

  const url =
    visible && device
      ? `${PHONE_LOGIN_URL}?client_id=${encodeURIComponent(CLIENT_ID)}&auth_type=5&device=${encodeURIComponent(device)}`
      : null;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.screen}>
        <View style={styles.header}>
          <Text style={styles.title}>MOBILE OTP VERIFICATION</Text>
          <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn}>
            <Text style={styles.closeText}>CLOSE [X]</Text>
          </Pressable>
        </View>
        {url ? (
          <View style={styles.webWrap}>
            <WebView
              source={{ uri: url }}
              injectedJavaScriptBeforeContentLoaded={BRIDGE}
              onMessage={onMessage}
              onLoadEnd={() => setLoading(false)}
              javaScriptEnabled
              domStorageEnabled
              style={{ flex: 1, backgroundColor: '#ffffff' }}
            />
            {loading ? (
              <View style={styles.loaderOverlay}>
                <ActivityIndicator size="large" color={theme.cyan} />
                <Text style={styles.loadingText}>Loading OTP verification...</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.loaderOverlay}>
            <ActivityIndicator size="large" color={theme.cyan} />
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 229, 255, 0.28)',
    backgroundColor: '#071326',
  },
  title: {
    color: theme.accent,
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 1,
  },
  closeBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  closeText: {
    color: theme.cyan,
    fontSize: 12,
    fontWeight: '900',
  },
  webWrap: {
    flex: 1,
  },
  loaderOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(5, 12, 24, 0.85)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    color: '#cbd5e1',
    fontSize: 13,
    fontWeight: '700',
  },
});
