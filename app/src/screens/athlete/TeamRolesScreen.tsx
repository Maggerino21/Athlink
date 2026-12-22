/**
 * TeamRolesScreen — the team admin decides who else is admin, and who is botsjef.
 *
 * One list of the squad with each player's role under the name. Tap a player
 * for what can be changed about them. Opened from the avatar menu, admins only;
 * the server checks again (`set_team_admin`, `set_fine_manager`), including
 * that a team never loses its last admin.
 *
 * A page sheet, since it scrolls — see GiveFineScreen.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActionSheetIOS, Alert } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../../components/ui/PressableScale';
import Reveal from '../../components/ui/Reveal';
import { notifyFineBoxChanged } from '../../components/athlete/useFineBox';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import haptics from '../../utils/haptics';
import { getInitials } from '../../utils/initials';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'TeamRoles'>;
type Player = { id: string; name: string; admin: boolean };

export default function TeamRolesScreen({ navigation }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const me = profile?.id;
  const club = profile?.club_id;
  const [players, setPlayers] = useState<Player[] | null>(null);
  const [botsjef, setBotsjef] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    if (!club) return;
    const [people, team] = await Promise.all([
      supabase.from('profiles').select('id, full_name, is_club_manager')
        .eq('club_id', club).eq('role', 'athlete').is('removed_at', null).order('full_name'),
      supabase.from('clubs').select('fine_manager_id').eq('id', club).maybeSingle(),
    ]);
    if (people.error || team.error) { setFailed(true); return; }
    setFailed(false);
    setPlayers((people.data as { id: string; full_name: string | null; is_club_manager: boolean | null }[])
      .map(p => ({ id: p.id, name: p.full_name ?? '—', admin: !!p.is_club_manager })));
    setBotsjef((team.data as { fine_manager_id: string | null } | null)?.fine_manager_id ?? null);
  }, [club]);

  useEffect(() => { load(); }, [load]);

  /** Read the squad again either way: on a refusal, somebody else changed it first. */
  const finish = async (error: { message: string } | null) => {
    if (error) {
      haptics.error();
      Alert.alert(t('roles.failed'), t('roles.failedBody'));
    } else {
      haptics.success();
    }
    await load();
  };

  const setAdmin = async (p: Player, value: boolean) => {
    const { error } = await supabase.rpc('set_team_admin', { p_profile_id: p.id, p_value: value });
    // You just gave it up, so this screen is no longer yours.
    if (!error && p.id === me && !value) {
      haptics.success();
      navigation.goBack();
      return;
    }
    await finish(error);
  };

  const makeBotsjef = async (p: Player) => {
    const { error } = await supabase.rpc('set_fine_manager', { p_profile_id: p.id });
    if (!error) notifyFineBoxChanged();
    await finish(error);
  };

  const askBotsjef = (p: Player) => Alert.alert(
    p.id === me ? t('roles.botsjefMeTitle') : t('roles.botsjefTitle', { name: p.name }),
    t('roles.botsjefBody'),
    [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('roles.makeBotsjef'), onPress: () => makeBotsjef(p) },
    ],
  );

  const askStop = (p: Player) => Alert.alert(t('roles.stopTitle'), t('roles.stopBody'), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('roles.removeAdmin'), style: 'destructive', onPress: () => setAdmin(p, false) },
  ]);

  const openPlayer = (p: Player) => {
    const lastAdmin = p.admin && (players ?? []).filter(x => x.admin).length === 1;
    const items: { label: string; danger?: boolean; run: () => void }[] = [
      ...(p.id !== botsjef ? [{ label: t('roles.makeBotsjef'), run: () => askBotsjef(p) }] : []),
      ...(!p.admin ? [{ label: t('roles.makeAdmin'), run: () => setAdmin(p, true) }] : []),
      ...(p.admin && !lastAdmin
        ? [{ label: t('roles.removeAdmin'), danger: true, run: () => (p.id === me ? askStop(p) : setAdmin(p, false)) }]
        : []),
    ];
    if (items.length === 0) {
      Alert.alert(p.name, t('roles.lastAdmin'));
      return;
    }
    const danger = items.findIndex(x => x.danger);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: p.name,
        message: lastAdmin ? t('roles.lastAdmin') : t('roles.adminCan'),
        options: [...items.map(x => x.label), t('common.cancel')],
        cancelButtonIndex: items.length,
        destructiveButtonIndex: danger >= 0 ? danger : undefined,
      },
      i => items[i]?.run(),
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>{t('roles.title')}</Text>
          <Text style={styles.subtitle}>{t('roles.hint')}</Text>
        </View>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      <Reveal ready={players !== null || failed}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
        >
          {failed && !players ? <Text style={styles.note}>{t('roles.loadFailed')}</Text> : null}
          {(players ?? []).map(p => {
            const role = [p.admin && t('roles.admin'), p.id === botsjef && t('roles.botsjef')]
              .filter(Boolean).join('  ·  ');
            return (
              <Animated.View key={p.id} layout={LinearTransition.duration(220)}>
                <PressableScale style={styles.row} onPress={() => openPlayer(p)}>
                  <View style={styles.disc}><Text style={styles.initials}>{getInitials(p.name)}</Text></View>
                  <View style={styles.who}>
                    <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
                    {role ? (
                      <Animated.Text key={role} entering={FadeIn.duration(220)} style={styles.role}>{role}</Animated.Text>
                    ) : null}
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={TEXT.faint} />
                </PressableScale>
              </Animated.View>
            );
          })}
          {players?.length === 1 ? <Text style={styles.note}>{t('roles.alone')}</Text> : null}
        </ScrollView>
      </Reveal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE.base },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingLeft: 24, paddingRight: 16, paddingTop: 22, paddingBottom: 14,
  },
  headerText: { flex: 1 },
  title: { fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  subtitle: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.secondary, marginTop: 2 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },
  list: { paddingHorizontal: 8, gap: 8 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 68,
    paddingHorizontal: 16, paddingVertical: 12,
    borderRadius: RADIUS.lg, backgroundColor: SURFACE.raised,
  },
  disc: {
    width: 40, height: 40, borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
    alignItems: 'center', justifyContent: 'center',
  },
  initials: { fontFamily: UI_FONT, fontSize: 14, color: TEXT.secondary },
  who: { flex: 1, gap: 2 },
  name: { fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary },
  role: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.secondary },
  note: {
    fontFamily: UI_FONT_REGULAR, fontSize: 14, lineHeight: 20, color: TEXT.tertiary,
    textAlign: 'center', paddingHorizontal: 32, paddingTop: 20,
  },
});
