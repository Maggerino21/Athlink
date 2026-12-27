import 'react-native-url-polyfill/auto';
import './src/i18n';
import React from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { enableFreeze } from 'react-native-screens';
import { NavigationContainer } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts } from 'expo-font';
import { SpaceGrotesk_400Regular, SpaceGrotesk_500Medium } from '@expo-google-fonts/space-grotesk';
import { Inter_200ExtraLight, Inter_300Light, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { Archivo_400Regular, Archivo_500Medium } from '@expo-google-fonts/archivo';
import * as Notifications from 'expo-notifications';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { AuthProvider } from './src/context/AuthContext';
import RootNavigator from './src/navigation/RootNavigator';
import { isChatOpen } from './src/utils/chatOpen';

/**
 * Stop rendering screens that are off-screen.
 *
 * `UITabBarController` keeps every tab's view alive, so without this all five
 * athlete tabs keep re-rendering forever — each with its own full-screen
 * gradient background, all of which Liquid Glass then has to sample and blur
 * through on every frame. Freezing makes the four hidden tabs cost nothing
 * until they are shown again.
 */
enableFreeze(true);

/**
 * Show a notification that arrives while the app is open, as a banner — iOS
 * hides them by default. Taps are handled in HomeScreen, which opens the tab a
 * notification's `data.screen` names.
 *
 * Not chat messages: those arrive live, with a tap on the phone and a number on
 * the tab (`useChat`). Nor a reaction or an announcement, while you are looking at
 * the chat.
 */
Notifications.setNotificationHandler({
  handleNotification: async n => {
    const kind = n.request.content.data?.kind;
    const show = kind !== 'message' && !((kind === 'reaction' || kind === 'announcement') && isChatOpen());
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false };
  },
});

export default function App() {
  // Three families: Space Grotesk carries the wordmark, Archivo the headings
  // (`DISPLAY_FONT` in utils/type.ts), Inter everything else the user reads.
  // Every font in type.ts must load here, outside __DEV__: a missing one is
  // silently drawn in the system font. Space Grotesk's numerals are
  // characterful, which is right for a logo and wrong at 90pt on a card.
  const [fontsLoaded] = useFonts({
    SpaceGrotesk_400Regular, SpaceGrotesk_500Medium,
    Inter_200ExtraLight, Inter_300Light, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold,
    Archivo_400Regular, Archivo_500Medium,
  });
  if (!fontsLoaded) return null;

  return (
    // GestureHandlerRootView must be the outermost view — gestures below it are
    // inert without it, and it has to carry flex:1 or the tree collapses.
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {/* Keyboard height on the UI thread, for the chat composer. */}
        <KeyboardProvider>
          <AuthProvider>
            <NavigationContainer>
              <RootNavigator />
            </NavigationContainer>
          </AuthProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
