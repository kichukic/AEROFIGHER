import { useEffect, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as ScreenOrientation from 'expo-screen-orientation';
import { go, leaveToHome, loadControlsLayout, loadSettings, setName, useApp } from './src/store/app';
import { HomeScreen } from './src/screens/HomeScreen';
import { AuthScreen } from './src/screens/AuthScreen';
import { SoloScreen } from './src/screens/SoloScreen';
import { HostLobbyScreen } from './src/screens/HostLobbyScreen';
import { JoinScreen } from './src/screens/JoinScreen';
import { ClientLobbyScreen } from './src/screens/ClientLobbyScreen';
import { ResultsScreen } from './src/screens/ResultsScreen';
import { GameScreen } from './src/game/GameScreen';
import { theme } from './src/screens/ui';
import { initAudio } from './src/game/audio';
import { checkForUpdate, checkForUpdateDetailed, type Update } from './src/api/updates';
import { AccountSession, getStoredSession } from './src/api/account';
import { UpdatePrompt } from './src/screens/UpdatePrompt';

export default function App() {
  const screen = useApp((s) => s.screen);
  const playerName = useApp((s) => s.playerName);
  const [update, setUpdate] = useState<Update | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [account, setAccount] = useState<AccountSession | null>(null);

  useEffect(() => {
    initAudio().catch(() => {});
    loadControlsLayout().catch(() => {});
    getStoredSession()
      .then((s) => {
        setAccount(s);
        if (s?.profile?.callsign) setName(s.profile.callsign);
      })
      .catch(() => {})
      .finally(() => setAuthChecked(true));
    checkForUpdate().then((u) => {
      if (u) setUpdate(u);
    }).catch(() => {});
    // Restore saved settings, then strictly lock orientation based on the user's choice (ignoring the sensor).
    loadSettings()
      .catch(() => {})
      .then(() => {
        const target = useApp.getState().orientation;
        return ScreenOrientation.lockAsync(
          target === 'landscape'
            ? ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT
            : ScreenOrientation.OrientationLock.PORTRAIT_UP
        );
      })
      .catch(() => {});
  }, []);

  // Android back button: step back sensibly instead of exiting the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const s = useApp.getState().screen;
      if (s === 'home') return false;
      if (s === 'solo' || s === 'join') go('home');
      else if (s !== 'game') leaveToHome();
      return true; // in-game: ignore (use the pause button)
    });
    return () => sub.remove();
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <StatusBar hidden />
      {!authChecked ? null : !account ? (
        <AuthScreen
          defaultCallsign={playerName}
          onSuccess={(s) => {
            setAccount(s);
            if (s.profile.callsign) setName(s.profile.callsign);
          }}
        />
      ) : (
        <>
          {screen === 'home' && (
            <HomeScreen
              onCheckUpdate={async () => {
                const res = await checkForUpdateDetailed(true);
                if (res.status === 'update') setUpdate(res.update);
                return res;
              }}
              onSignedOut={() => setAccount(null)}
            />
          )}
          {screen === 'solo' && <SoloScreen />}
          {screen === 'hostLobby' && <HostLobbyScreen />}
          {screen === 'join' && <JoinScreen />}
          {screen === 'clientLobby' && <ClientLobbyScreen />}
          {screen === 'game' && <GameScreen />}
          {screen === 'results' && <ResultsScreen />}
        </>
      )}
      <UpdatePrompt update={update} onClose={() => setUpdate(null)} />
    </View>
  );
}
