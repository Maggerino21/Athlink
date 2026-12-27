import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { supabase } from '../lib/supabase';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { confirmDeleteAccount } from '../utils/confirmDeleteAccount';
import { useAuth } from '../context/AuthContext';
import LandingScreen from '../screens/auth/LandingScreen';
import HomeScreen from '../screens/athlete/HomeScreen';
import EventDetailScreen from '../screens/athlete/EventDetailScreen';
import BriefingScreen from '../screens/athlete/BriefingScreen';
import GiveFineScreen from '../screens/athlete/GiveFineScreen';
import AnnounceScreen from '../screens/athlete/AnnounceScreen';
import FineListScreen from '../screens/athlete/FineListScreen';
import PlayerFinesScreen from '../screens/athlete/PlayerFinesScreen';
import FineDetailScreen, { fineSheetDetent } from '../screens/athlete/FineDetailScreen';
import FineFormScreen from '../screens/athlete/FineFormScreen';
import MatchFormScreen from '../screens/athlete/MatchFormScreen';
import TeamRolesScreen from '../screens/athlete/TeamRolesScreen';
import ToDoScreen from '../screens/athlete/ToDoScreen';
import PayFineScreen from '../screens/athlete/PayFineScreen';
import WheelsScreen from '../screens/athlete/WheelsScreen';
import PollsScreen from '../screens/athlete/PollsScreen';
import NewPollScreen from '../screens/athlete/NewPollScreen';
import VoteScreen from '../screens/athlete/VoteScreen';
import WheelEditorScreen from '../screens/athlete/WheelEditorScreen';
import SpinWheelScreen from '../screens/athlete/SpinWheelScreen';
import { SURFACE } from '../utils/tokens';
import type { CalEvent } from '../components/athlete/eventTypes';
import ReactionsScreen, { reactionsDetent, type Reactor } from '../screens/athlete/ReactionsScreen';
import type { OpenFine } from '../screens/athlete/FineDetailScreen';
import type { ToDoItem } from '../components/athlete/useToDo';
import StaffHomeScreen from '../screens/staff/StaffHomeScreen';
import StaffAthleteDetailScreen from '../screens/staff/StaffAthleteDetailScreen';

// ── Stack param lists ──────────────────────────────────────────────────────
export type AuthStackParamList = {
  Landing: undefined;
};

export type AthleteStackParamList = {
  /** `showMessage`: open the chat at this message. */
  AthleteHome: { showMessage?: string } | undefined;
  /** A team admin tells everyone something. */
  Announce: undefined;
  /**
   * Detail views are routes, not inline components, so iOS can present them
   * with `UISheetPresentationController` — see the note on the navigator below.
   *
   * `CalEvent` is a flat object of primitives, so passing it as a param is
   * serialisable and avoids a refetch just to render what the list already had.
   */
  EventDetail: { event: CalEvent };
  /** The botsjef hands out a fine. `playerId`: opened from that player's page, so they start picked. */
  GiveFine: { playerId?: string } | undefined;
  /** What costs what, read only, for everyone but the botsjef. */
  FineList: undefined;
  /** One player's fines, and what they still owe. From the leaderboard. */
  PlayerFines: { id: string; name: string };
  /** One fine. The botsjef can remove it here. */
  FineDetail: { fine: OpenFine; canRemove: boolean };
  Reactions: { messageId: string; people: Reactor[] };
  /** The botsjef adds, changes or removes a fine on the list, or sets the pot goal. */
  FineForm:
    | { kind: 'rule'; id?: string; name?: string; amount?: number; unit?: string | null }
    | { kind: 'goal'; label?: string | null; amount?: number };
  /**
   * Add a match (`date`: a YYYY-MM-DD to start kick-off on, from a day card), or
   * change one (`id`). `fromSheet`: opened over its event sheet, which closes with it.
   */
  MatchForm: { id?: string; date?: string; fromSheet?: boolean } | undefined;
  /** The team admin makes others admin and picks the botsjef. From the avatar menu. */
  TeamRoles: undefined;
  /** Everything you still owe. Reads the fine box itself — no params. */
  PayFine: undefined;
  /** The team's polls: vote, see results. Opened from Home. */
  Polls: undefined;
  /** Ask the squad something. */
  NewPoll: undefined;
  Vote: { pollId: string };
  /** The botsjef's saved wheels (prototype — see useWheels). */
  Wheels: undefined;
  /** Make a wheel, or change one when given its id. */
  WheelEditor: { wheelId?: string };
  /** One spin. With `spinId` it is a spin the botsjef gave you, used up when it lands. */
  SpinWheel: { wheelId: string; spinId?: string };
  /**
   * What the staff sent you. From Home: everything still open (no params).
   * From Schedule: the one item tapped, passed whole like `EventDetail`'s event.
   */
  ToDo: { item?: ToDoItem } | undefined;
  Briefing: {
    headline: string;
    fullSummary: string;
    sections: Array<{ title: string; items: string[] }>;
  };
};

export type StaffStackParamList = {
  StaffHome: undefined;
  StaffAthleteDetail: { athleteId: string; athleteName: string };
};

// ── Individual stacks ──────────────────────────────────────────────────────
const AuthStack   = createNativeStackNavigator<AuthStackParamList>();
/**
 * The sheet's ground colour. Lives here because both the route container and
 * the screens drawn inside it have to agree — a mismatch shows as a seam at
 * whichever edge the content stops short of.
 */
export const SHEET_SURFACE = '#0E1220';

const AthleteStack = createNativeStackNavigator<AthleteStackParamList>();
const StaffStack  = createNativeStackNavigator<StaffStackParamList>();

function AuthNavigator() {
  return (
    <AuthStack.Navigator screenOptions={{ headerShown: false, animation: 'fade' }}>
      <AuthStack.Screen name="Landing" component={LandingScreen} />
    </AuthStack.Navigator>
  );
}

function AthleteNavigator() {
  return (
    <AthleteStack.Navigator screenOptions={{ headerShown: false }}>
      <AthleteStack.Screen name="AthleteHome" component={HomeScreen} />

      {/*
        Detail views are presented as real iOS sheets rather than as a
        hand-built bottom sheet. `presentation: 'formSheet'` hands the whole
        interaction to `UISheetPresentationController`, which brings:

          - Apple's sheet material — Liquid Glass on iOS 26
          - real detents with the system's own spring
          - the grabber, and interactive dismissal with correct physics
          - scroll-to-expand: dragging content at the top grows the sheet to the
            next detent instead of dismissing. This is the behaviour a
            hand-built sheet cannot reproduce, and the one that makes an iOS
            sheet feel alive.
          - the stacked-card recede of the screen behind

        `fitToContents` sizes the sheet to what it holds, so a short event and a
        long match briefing each get an appropriate height instead of a fixed
        62% that is wrong for both.

        Android maps this to a Material bottom sheet, which is the right
        equivalent there — the two platforms diverge on purpose.
      */}
      <AthleteStack.Group
        screenOptions={{
          presentation: 'formSheet',
          sheetAllowedDetents: 'fitToContents',
          sheetGrabberVisible: true,
          sheetCornerRadius: 28,
          // Let the sheet grow when the user scrolls its content to the top.
          sheetExpandsWhenScrolledToEdge: true,
          headerShown: false,
          // Dim starts immediately rather than only at the largest detent.
          sheetLargestUndimmedDetentIndex: -1,
          // The route's own container, which defaults to white. Unset, it shows
          // as a bright band wherever the screen's content does not reach — and
          // on a dark sheet that band is the first thing you see.
          contentStyle: { backgroundColor: SHEET_SURFACE },
        }}
      >
        <AthleteStack.Screen
          name="EventDetail"
          component={EventDetailScreen}
          options={{
            // Two thirds, with drag-to-full. An event is the backbone of this
            // app and a sheet that sizes to its contents made a short one look
            // like a scrap of paper; a fixed detent gives every event the same
            // presence. The second value pairs with `sheetExpandsWhenScrolled-
            // ToEdge` so long notes can take the whole screen.
            // One detent, matching SHEET_H in the screen. A second one would
            // let the sheet grow past content that cannot grow with it.
            sheetAllowedDetents: [0.67],
          }}
        />
        <AthleteStack.Screen name="Briefing" component={BriefingScreen} />
        <AthleteStack.Screen
          name="GiveFine"
          component={GiveFineScreen}
          options={{
            // A page sheet, not the group's formSheet: a formSheet resizes any
            // ScrollView inside it to the full screen, and this screen's player
            // list has to scroll. See GiveFineScreen.
            presentation: 'modal',
            contentStyle: { backgroundColor: SURFACE.base },
          }}
        />
        <AthleteStack.Screen
          name="Announce"
          component={AnnounceScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="FineList"
          component={FineListScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="PlayerFines"
          component={PlayerFinesScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="FineDetail"
          component={FineDetailScreen}
          // As tall as what it holds. `fitToContents` cannot measure it: the
          // screen's ground is deliberately taller than the sheet.
          options={({ route }) => ({
            sheetAllowedDetents: [fineSheetDetent(route.params.fine, route.params.canRemove)],
          })}
        />
        <AthleteStack.Screen
          name="Reactions"
          component={ReactionsScreen}
          options={({ route }) => ({ sheetAllowedDetents: [reactionsDetent(route.params.people.length)] })}
        />
        <AthleteStack.Screen
          name="FineForm"
          component={FineFormScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="MatchForm"
          component={MatchFormScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="TeamRoles"
          component={TeamRolesScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="PayFine"
          component={PayFineScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        {/* Polls: page sheets, since both scroll. */}
        <AthleteStack.Screen
          name="Polls"
          component={PollsScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="NewPoll"
          component={NewPollScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="Vote"
          component={VoteScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        {/* The wheel screens: page sheets, like the rest of the fine box. */}
        <AthleteStack.Screen
          name="Wheels"
          component={WheelsScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="WheelEditor"
          component={WheelEditorScreen}
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="SpinWheel"
          component={SpinWheelScreen}
          // No swipe-away mid-spin: the result has to land.
          options={{ presentation: 'modal', gestureEnabled: false, contentStyle: { backgroundColor: SURFACE.base } }}
        />
        <AthleteStack.Screen
          name="ToDo"
          component={ToDoScreen}
          // A page sheet for the same reason as GiveFine: feedback can run
          // long, and a formSheet cannot scroll.
          options={{ presentation: 'modal', contentStyle: { backgroundColor: SURFACE.base } }}
        />
      </AthleteStack.Group>
    </AthleteStack.Navigator>
  );
}

function StaffNavigator() {
  return (
    <StaffStack.Navigator screenOptions={{ headerShown: false }}>
      <StaffStack.Screen name="StaffHome" component={StaffHomeScreen} />
      <StaffStack.Screen
        name="StaffAthleteDetail"
        component={StaffAthleteDetailScreen}
        options={{ animation: 'slide_from_right' }}
      />
    </StaffStack.Navigator>
  );
}

// ── Root: reads auth state and routes accordingly ──────────────────────────
export default function RootNavigator() {
  const { t } = useTranslation();
  const { session, profile, profileError, loading, deleteAccount } = useAuth();

  // Brief loading state while Supabase checks for a persisted session
  if (loading) {
    return (
      <View style={styles.loadingRoot}>
        <Text style={styles.loadingWordmark}>Players Lounge</Text>
      </View>
    );
  }

  // No session → auth screens
  if (!session) return <AuthNavigator />;

  // Session exists but profile couldn't be loaded — escape hatch
  if (!profile) {
    return (
      <View style={styles.loadingRoot}>
        <Text style={styles.loadingWordmark}>Players Lounge</Text>
        <Text style={styles.loadingHint}>{t('account.cantLoadProfile')}</Text>
        {profileError ? <Text style={styles.errorCode}>{profileError}</Text> : null}
        <TouchableOpacity
          onPress={() => supabase.auth.signOut({ scope: 'local' })}
          style={styles.signOutBtn}
        >
          <Text style={styles.signOutText}>{t('common.signOut')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Removed from the club. Access is already gone at the database level —
  // `user_club_id()` and `user_role()` both filter on `removed_at`, so every
  // policy denies them and every query comes back empty. Without this screen
  // the app just renders blank tabs, which reads as broken software rather
  // than as "your club removed you".
  if (profile.removed_at) {
    return (
      <View style={styles.loadingRoot}>
        <Text style={styles.loadingWordmark}>Players Lounge</Text>
        <Text style={styles.removedTitle}>{t('account.removedTitle')}</Text>
        <Text style={styles.removedBody}>
          {profile.club_name
            ? t('account.removedBodyClub', { club: profile.club_name })
            : t('account.removedBody')}
        </Text>
        <TouchableOpacity onPress={() => supabase.auth.signOut({ scope: 'local' })} style={styles.signOutBtn}>
          <Text style={styles.signOutText}>{t('common.signOut')}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => confirmDeleteAccount(t, deleteAccount)} style={styles.deleteBtn}>
          <Text style={styles.signOutText}>{t('account.delete')}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Route by role
  if (profile.role === 'staff') return <StaffNavigator />;
  return <AthleteNavigator />;
}

const styles = StyleSheet.create({
  loadingRoot: {
    flex: 1, backgroundColor: '#080E1A',
    justifyContent: 'center', alignItems: 'center', gap: 12,
  },
  loadingWordmark: {
    fontSize: 32, fontWeight: '800',
    color: 'rgba(255,255,255,0.9)', letterSpacing: -0.6,
  },
  loadingHint: {
    fontSize: 13, color: 'rgba(255,255,255,0.3)',
  },
  removedTitle: {
    fontSize: 17, fontWeight: '700', color: 'rgba(255,255,255,0.85)',
    marginTop: 4, textAlign: 'center', paddingHorizontal: 32,
  },
  removedBody: {
    fontSize: 13, lineHeight: 19, color: 'rgba(255,255,255,0.45)',
    textAlign: 'center', paddingHorizontal: 40,
  },
  signOutBtn: {
    marginTop: 8, paddingHorizontal: 20, paddingVertical: 10,
    borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)',
  },
  deleteBtn: { paddingHorizontal: 20, paddingVertical: 10 },
  signOutText: { color: 'rgba(255,255,255,0.5)', fontSize: 14 },
  errorCode: {
    fontSize: 11, color: 'rgba(255,100,100,0.6)',
    marginTop: 4, paddingHorizontal: 16, textAlign: 'center',
  },
});
