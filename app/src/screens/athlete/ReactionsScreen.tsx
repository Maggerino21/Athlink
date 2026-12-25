/**
 * ReactionsScreen — who reacted to a chat message, and with what. Opened by
 * tapping the emoji under it. Your own is first, and tapping it takes it back.
 *
 * A native sheet as tall as its list. A formSheet takes over any ScrollView in
 * it and stretches it from the sheet's top to the full screen height, so there
 * is one only when the list is too long for the sheet. Then it holds the title
 * too, and the part hidden below the screen is added as padding at the end.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Dimensions, Alert } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import PressableScale from '../../components/ui/PressableScale';
import haptics from '../../utils/haptics';
import { supabase } from '../../lib/supabase';
import { getInitials } from '../../utils/initials';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'Reactions'>;

export interface Reactor { id: string; name: string; emoji: string; mine: boolean }

const SCREEN_H = Dimensions.get('window').height;
const HEAD = 74;
const ROW = 56;
const FOOT = 40;
const MAX = 0.9;

const listHeight = (n: number) => HEAD + n * ROW + FOOT;
export const reactionsDetent = (n: number): number => Math.min(MAX, listHeight(n) / SCREEN_H);

export default function ReactionsScreen({ navigation, route }: Props) {
  const { t } = useTranslation();
  const { messageId, people } = route.params;
  const [busy, setBusy] = useState(false);

  // The chat behind hears about it over its live channel.
  const takeBack = async () => {
    if (busy) return;
    setBusy(true);
    const { error } = await supabase.rpc('set_message_reaction', { p_message_id: messageId, p_emoji: null });
    if (error) {
      setBusy(false);
      haptics.error();
      Alert.alert(t('chat.failed'), error.message);
      return;
    }
    navigation.goBack();
  };

  const long = listHeight(people.length) > SCREEN_H * MAX;
  const list = (
    <>
      <Text style={styles.title}>{t('chat.reactions')}</Text>
      {people.map(p => {
          const row = (
            <>
              <View style={styles.disc}>
                <Text allowFontScaling={false} style={styles.initials}>{getInitials(p.name) || '?'}</Text>
              </View>
              <View style={styles.who}>
                <Text numberOfLines={1} style={styles.name}>{p.mine ? t('chat.you') : p.name}</Text>
                {p.mine ? <Text style={styles.hint}>{t('chat.tapToRemove')}</Text> : null}
              </View>
              <Text allowFontScaling={false} style={styles.emoji}>{p.emoji}</Text>
            </>
          );
          return p.mine
            ? <PressableScale key={p.id} style={styles.row} scaleTo={0.98} onPress={takeBack}>{row}</PressableScale>
            : <View key={p.id} style={styles.row}>{row}</View>;
        })}
    </>
  );
  return long ? (
    <ScrollView
      style={styles.ground}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: FOOT + SCREEN_H * (1 - MAX) }}
    >
      {list}
    </ScrollView>
  ) : <View style={styles.ground}>{list}</View>;
}

const styles = StyleSheet.create({
  // Taller than the sheet on purpose: iOS rubber-bands it past its detent.
  ground: { height: SCREEN_H, backgroundColor: SURFACE.raised },
  title: { height: HEAD, paddingTop: 28, paddingHorizontal: 20, fontFamily: DISPLAY_FONT, fontSize: 22, color: TEXT.primary, letterSpacing: -0.5 },
  row: { height: ROW, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20 },
  disc: { width: 38, height: 38, borderRadius: RADIUS.pill, backgroundColor: SURFACE.active, alignItems: 'center', justifyContent: 'center' },
  initials: { fontFamily: UI_FONT, fontSize: 13, color: TEXT.secondary },
  who: { flex: 1 },
  name: { fontFamily: UI_FONT, fontSize: 16, color: TEXT.primary },
  hint: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary, marginTop: 1 },
  emoji: { fontSize: 24 },
});
