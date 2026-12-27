/**
 * HomeScreen — the player's tabs: Home · Schedule · Team chat · Activities · Fines.
 *
 * The chat is the one tab whose state lives here (`useChat`): its live channel
 * and unread badge have to keep running while another tab is showing.
 *
 * There is no Tasks or Feedback tab: what the staff send a player lives on
 * Home while it is open and in Schedule on its day — see useToDo.
 *
 * ── Why this uses a native tab bar ──
 *
 * `Tabs.Host` from react-native-screens wraps a real `UITabBarController`. On
 * iOS 26 that means Apple's own Liquid Glass tab bar, with the selection lens
 * that magnifies and displaces content behind it, chromatic edge fringing, the
 * lens merging into the bar as it travels, and scroll-edge/minimize behaviour.
 *
 * None of that is available from `expo-glass-effect` alone. `GlassView` gives
 * the *material* (`UIGlassEffect`); the tab bar is a *control* Apple built on
 * top of it, and the control contributes every one of those behaviours. The
 * previous hand-built pill applied the material and reimplemented the control,
 * which is why it kept reading as a copy no matter how it was tuned.
 *
 * `tabBarTintColor` is not merely a text colour — from iOS 26 it drives the
 * glow of the Liquid Glass selection view, so the club colour flows into the
 * real effect.
 *
 * Consequences worth knowing:
 *  - The bar is Apple's, so it is edge-to-edge and bottom-anchored. The custom
 *    floating pill is gone; `LiquidGlassTabBar` is retained only for GlassLab.
 *  - `UITabBarController` owns full-screen children, so each tab draws its own
 *    background and header via `AthleteFrame` rather than sharing one above a
 *    pager.
 *  - Tabs are tapped, not swiped. That is how iOS tab bars work.
 *
 * SDK 57 note: this API was `BottomTabs` / `BottomTabsScreen` with a per-screen
 * `isFocused` until react-native-screens 4.26, which renamed it to
 * `Tabs.Host` / `Tabs.Screen`, moved platform props under `ios` / `android`,
 * and replaced `isFocused` with the acknowledged `navStateRequest` +
 * `onTabSelected` model below.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { ActionSheetIOS, Alert, Linking, Modal, Share, StyleSheet, View } from 'react-native';
import { LANGUAGES } from '../../i18n/languages';
import { StatusBar } from 'expo-status-bar';
import { Tabs, type TabSelectedEvent } from 'react-native-screens';
import type { NativeSyntheticEvent } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Notifications from 'expo-notifications';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import { useAuth } from '../../context/AuthContext';
import { weekdayDayMonth } from '../../utils/format';
import { supabase } from '../../lib/supabase';
import haptics from '../../utils/haptics';
import AthleteFrame from '../../components/athlete/AthleteFrame';
import HomeSection from '../../components/athlete/sections/HomeSection';
import { APP_DOWNLOAD_URL, PRIVACY_URL } from '../../utils/links';
import { confirmDeleteAccount } from '../../utils/confirmDeleteAccount';
import HomeBackdrop, { BackdropLight } from '../../components/athlete/HomeBackdrop';
import ScheduleSection from '../../components/athlete/sections/ScheduleSection';
import FinesSection from '../../components/athlete/sections/FinesSection';
import ActivitiesSection from '../../components/athlete/sections/ActivitiesSection';
import ChatSection from '../../components/athlete/sections/ChatSection';
import { useChat } from '../../components/athlete/useChat';
import GlassLab from '../dev/GlassLab';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SURFACE_BASE } from '../../utils/theme';
import { getInitials } from '../../utils/initials';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

/**
 * SF Symbols rather than Ionicons — the native tab bar renders these itself, at
 * the exact weight and optical size iOS uses for its own bars, and they inherit
 * the Liquid Glass treatment. A bitmap icon would not.
 *
 * Icons only, no labels, and plain outline glyphs that stay outlined when
 * selected: the selection lens already says which tab is current, so a filled
 * variant was a second signal for the same thing. `label` is only read by
 * VoiceOver.
 */
const SECTIONS = [
  { id: 'this-week', label: 'Home',     sf: 'house',     sfOn: 'house.fill',    Component: null },
  { id: 'schedule',  label: 'Schedule', sf: 'rectangle.grid.1x2', sfOn: 'rectangle.grid.1x2.fill', Component: ScheduleSection },
  { id: 'chat',      label: 'Team chat', sf: 'bubble.left.and.bubble.right', sfOn: 'bubble.left.and.bubble.right.fill', Component: null },
  { id: 'activities', label: 'Activities', sf: 'dice',   sfOn: 'dice.fill',   Component: ActivitiesSection },
  { id: 'fines',     label: 'Fines',    sf: 'banknote',  sfOn: 'banknote.fill', Component: FinesSection    },
] as const;

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatDate() {
  return weekdayDayMonth(new Date());
}

export default function HomeScreen() {
  const { t } = useTranslation();
  const { profile, signOut, deleteAccount, refreshProfile } = useAuth();
  const navigation = useNavigation<NativeStackNavigationProp<AthleteStackParamList>>();
  const route = useRoute<RouteProp<AthleteStackParamList, 'AthleteHome'>>();
  /** A message the chat should go to: a tapped announcement, or one just sent. */
  const [showMessage, setShowMessage] = useState<string | null>(null);
  const [activeKey, setActiveKey] = useState<string>(SECTIONS[0].id);
  /**
   * Optimistic-concurrency token for the native tab selection, new in
   * react-native-screens 4.26.
   *
   * The native side owns the selection; we request changes and it acknowledges
   * them. `baseProvenance` must be the provenance of the last state we were
   * told about, so native can reject a request built on a stale view of the
   * world (two rapid taps, say) instead of applying it out of order.
   */
  const [provenance, setProvenance] = useState(0);
  const [nextMatchLabel, setNextMatchLabel] = useState<string | null>(null);
  /** Home's light burns brighter on matchday — see HomeBackdrop. */
  const [matchday, setMatchday] = useState(false);
  const [glassLabOpen, setGlassLabOpen] = useState(false);
  const chat = useChat(activeKey === 'chat');

  // Tabs mount on first visit and stay mounted. Previously all five mounted at
  // launch and each fired its own query batch, saturating JS exactly as the app
  // became visible.
  const [visited, setVisited] = useState<Set<string>>(() => new Set([SECTIONS[0].id]));

  // Club colours are gone from the app; the avatar wears the backdrop's blue.
  const clubColor = '#3B82F6';

  const loadHeaderData = useCallback(async () => {
    if (!profile) return;

    if (profile.club_id) {
      supabase
        .from('matches')
        .select('match_date')
        .eq('club_id', profile.club_id)
        .eq('status', 'upcoming')
        // Removed fixtures are suppressed, not deleted — see CLAUDE.md.
        .is('suppressed_at', null)
        .gte('match_date', new Date().toISOString())
        .order('match_date', { ascending: true })
        .limit(1)
        .single()
        .then(({ data }) => {
          if (!data) return;
          const days = Math.ceil(
            (new Date(data.match_date).getTime() - Date.now()) / 86400000
          );
          setNextMatchLabel(days === 0 ? i18n.t('home.matchToday') : i18n.t('home.matchInDays', { count: days }));
          setMatchday(days === 0);
        });
    }
  }, [profile]);

  // Names and who is admin too: Team roles, opened from here, can change both.
  const { reloadMembers } = chat;
  useFocusEffect(useCallback(() => { loadHeaderData(); reloadMembers(); }, [loadHeaderData, reloadMembers]));

  // Once the first paint is done, quietly mount the rest so switching tabs
  // never pays a mount cost in front of the user. `requestIdleCallback`, since
  // RN 0.88 (SDK 58) removed InteractionManager; the timeout makes sure it
  // still happens if the JS thread never goes idle.
  useEffect(() => {
    const handle = requestIdleCallback(() => {
      setVisited(new Set(SECTIONS.map(s => s.id)));
    }, { timeout: 1000 });
    return () => cancelIdleCallback(handle);
  }, []);

  /** Go to a tab from code: a notification, or a box on Home. */
  const openTab = useCallback((key: typeof SECTIONS[number]['id']) => {
    setActiveKey(key);
    setVisited(prev => (prev.has(key) ? prev : new Set(prev).add(key)));
  }, []);

  // A tapped notification opens the tab it is about (`data.screen`, set by the
  // push triggers in supabase/migrations/…_push.sql). `useLastNotificationResponse`
  // also covers the tap that launched the app from cold.
  const lastResponse = Notifications.useLastNotificationResponse();
  useEffect(() => {
    const data = lastResponse?.notification.request.content.data;
    const screen = data?.screen;
    if (data?.kind === 'announcement' && typeof data.message_id === 'string') setShowMessage(data.message_id);
    const key = screen === 'fines' ? 'fines' : screen === 'activities' ? 'activities'
      : screen === 'chat' ? 'chat' : screen === 'schedule' ? 'schedule' : null;
    if (key) openTab(key);
  }, [lastResponse, openTab]);

  const sent = route.params?.showMessage;
  useEffect(() => {
    if (!sent) return;
    setShowMessage(sent);
    openTab('chat');
    navigation.setParams({ showMessage: undefined });
  }, [sent, openTab, navigation]);

  const onTabSelected = useCallback((key: string, nextProvenance: number) => {
    setActiveKey(key);
    setProvenance(nextProvenance);
    setVisited(prev => (prev.has(key) ? prev : new Set(prev).add(key)));
    haptics.selection();
  }, []);

  // Tapping your own avatar used to sign you out outright, with no confirmation
  // and nothing else on screen doing anything similar. Until there is a real
  // account screen to put this behind, at least ask.
  const confirmSignOut = useCallback(() => {
    Alert.alert(
      t('account.signOutTitle'),
      t('account.signOutBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.signOut'), style: 'destructive', onPress: () => signOut() },
      ]
    );
  }, [signOut, t]);

  /** Bring teammates in: the team code, sent through whatever the player uses. */
  const inviteTeammates = useCallback(async () => {
    const { data: code } = await supabase.rpc('my_team_code');
    if (!code) return;
    // With a download link, one message is enough: install, then sign up with
    // the code. Without one, the code alone.
    const team = profile?.club_name ?? '';
    Share.share({
      message: APP_DOWNLOAD_URL
        ? t('account.inviteMessageLink', { team, code, link: APP_DOWNLOAD_URL })
        : t('account.inviteMessage', { team, code }),
    }).catch(() => {});
  }, [profile?.club_name, t]);

  const pickLanguage = useCallback(() => {
    const options = [...LANGUAGES.map(l => l.native), t('common.cancel')];
    ActionSheetIOS.showActionSheetWithOptions(
      { options, cancelButtonIndex: LANGUAGES.length, title: t('language.label') },
      async i => {
        const lang = LANGUAGES[i];
        if (!lang || !profile) return;
        i18n.changeLanguage(lang.code);
        await supabase.from('profiles').update({ language: lang.code }).eq('id', profile.id);
        refreshProfile();
      },
    );
  }, [profile, refreshProfile, t]);

  /** Your number on the shirt. Saving it empty takes it away. */
  const editNumber = useCallback(() => {
    if (!profile) return;
    Alert.prompt(
      t('account.squadNumber'),
      t('account.squadNumberBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('fines.save'),
          onPress: async (value?: string) => {
            const digits = (value ?? '').replace(/\D/g, '').slice(0, 2);
            const { error } = await supabase.from('profiles')
              .update({ squad_number: digits ? Number(digits) : null }).eq('id', profile.id);
            if (error) { haptics.error(); Alert.alert(t('fineForm.failed'), error.message); return; }
            haptics.success();
            refreshProfile();
          },
        },
      ],
      'plain-text',
      profile.squad_number != null ? String(profile.squad_number) : '',
      'number-pad',
    );
  }, [profile, refreshProfile, t]);

  /** The people you blocked; tap one to see them again. */
  const showBlocked = useCallback(() => {
    const people = [...chat.blocked].map(id => ({ id, name: chat.members.get(id)?.name ?? '—' }));
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...people.map(p => t('account.unblock', { name: p.name })), t('common.cancel')],
        cancelButtonIndex: people.length,
        title: t('account.blocked'),
      },
      async i => {
        const err = people[i] ? await chat.setBlocked(people[i].id, false) : null;
        if (err) Alert.alert(t('chat.failed'), err);
      },
    );
  }, [chat, t]);

  /** The avatar is the way to everything about you and the team. */
  const openAccountMenu = useCallback(() => {
    haptics.selection();
    const items: { label: string; run: () => void }[] = [
      ...(chat.canModerate ? [{ label: t('announce.new'), run: () => navigation.navigate('Announce') }] : []),
      { label: t('account.invite'), run: inviteTeammates },
      ...(chat.canModerate ? [{ label: t('roles.menu'), run: () => navigation.navigate('TeamRoles') }] : []),
      { label: profile?.squad_number != null ? `${t('account.squadNumber')}: ${profile.squad_number}` : t('account.squadNumber'), run: editNumber },
      { label: t('language.label'), run: pickLanguage },
      ...(chat.blocked.size > 0 ? [{ label: t('account.blocked'), run: showBlocked }] : []),
      ...(PRIVACY_URL ? [{ label: t('account.privacy'), run: () => { Linking.openURL(PRIVACY_URL); } }] : []),
      { label: t('common.signOut'), run: confirmSignOut },
      { label: t('account.delete'), run: () => confirmDeleteAccount(t, deleteAccount) },
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...items.map(x => x.label), t('common.cancel')],
        cancelButtonIndex: items.length,
        destructiveButtonIndex: items.length - 1,
        title: profile?.club_name ?? undefined,
      },
      i => items[i]?.run(),
    );
  }, [chat.blocked, chat.canModerate, confirmSignOut, deleteAccount, editNumber, inviteTeammates, navigation, pickLanguage, profile?.club_name, profile?.squad_number, showBlocked, t]);

  const name     = profile?.full_name ?? '';
  const initials = name ? getInitials(name) : '?';

  const frameProps = {
    clubColor,
    greeting: getGreeting(),
    name,
    initials,
    clubName: profile?.club_name ?? null,
    dateLabel: formatDate(),
    nextMatchLabel,
    onAvatarPress: openAccountMenu,
    onAvatarLongPress: __DEV__
      ? () => { haptics.medium(); setGlassLabOpen(true); }
      : undefined,
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      <Tabs.Host
        // Selection is native-owned and acknowledged: we request a key, native
        // confirms via onTabSelected with a new provenance. See the note on the
        // `provenance` state above.
        navStateRequest={{ selectedScreenKey: activeKey, baseProvenance: provenance }}
        onTabSelected={({ nativeEvent }: NativeSyntheticEvent<TabSelectedEvent>) =>
          onTabSelected(nativeEvent.selectedScreenKey, nativeEvent.provenance)
        }
        ios={{
          // White, not the club colour. From iOS 26 this also drives the glow
          // of the Liquid Glass selection lens, so the whole lens takes this
          // colour — a club tint there reads as decoration rather than as
          // "you are here", and fights the cards for attention.
          tabBarTintColor: '#FFFFFF',
          // iOS 26 behaviour: the bar shrinks out of the way as content scrolls.
          tabBarMinimizeBehavior: 'onScrollDown',
        }}
      >
        {SECTIONS.map(({ id, label, sf, sfOn, Component }) => (
          <Tabs.Screen
            key={id}
            screenKey={id}
            // No visible title, but VoiceOver still needs to say which tab it is.
            tabBarItemAccessibilityLabel={label}
            badgeValue={id === 'chat' && chat.unread > 0 ? String(chat.unread) : undefined}
            ios={{
              icon: { type: 'sfSymbol', name: sf },
              selectedIcon: { type: 'sfSymbol', name: sfOn },
            }}
          >
            <BackdropLight quiet={id !== 'this-week'} matchday={id === 'this-week' && matchday}>
              <AthleteFrame
                {...frameProps}
                variant={id === 'this-week' ? 'brand' : 'bare'}
                backdrop={<HomeBackdrop />}
              >
                {!visited.has(id) ? null
                  : id === 'this-week' ? <HomeSection isActive={activeKey === id} onOpenFines={() => openTab('fines')} />
                  : Component ? <Component isActive={activeKey === id} />
                  : <ChatSection chat={chat} show={showMessage} onShown={() => setShowMessage(null)} />}
              </AthleteFrame>
            </BackdropLight>
          </Tabs.Screen>
        ))}
      </Tabs.Host>

      {__DEV__ && glassLabOpen && (
        <Modal visible animationType="slide" onRequestClose={() => setGlassLabOpen(false)}>
          {/* An RN Modal is a separate root view, so it does not inherit the
              app's SafeAreaProvider. Without its own, every inset reads 0 and
              the lab's header renders under the Dynamic Island, out of reach. */}
          <SafeAreaProvider>
            <GlassLab onClose={() => setGlassLabOpen(false)} clubColor={clubColor} />
          </SafeAreaProvider>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE_BASE },
});
