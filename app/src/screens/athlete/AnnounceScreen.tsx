/**
 * AnnounceScreen — a team admin tells the whole team something. From the avatar
 * menu.
 *
 * A title, a text if it needs one, and whether it stays at the top of the chat.
 * It is sent from the team, not from a person, and the screen says so. Sending
 * goes to the chat, so the admin sees what everyone else got.
 *
 * A page sheet (`presentation: 'modal'`), like NewPollScreen.
 */
import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, Switch, KeyboardAvoidingView, ActivityIndicator, Alert } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '../../components/ui/PressableScale';
import { uuid } from '../../components/athlete/useChat';
import { supabase } from '../../lib/supabase';
import haptics from '../../utils/haptics';
import { SURFACE, TEXT, RADIUS } from '../../utils/tokens';
import { DISPLAY_FONT, UI_FONT, UI_FONT_REGULAR } from '../../utils/type';
import type { AthleteStackParamList } from '../../navigation/RootNavigator';

type Props = NativeStackScreenProps<AthleteStackParamList, 'Announce'>;

export default function AnnounceScreen({ navigation }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [pin, setPin] = useState(true);
  const [sending, setSending] = useState(false);
  // One id for this announcement: trying again cannot send it twice.
  const clientId = useRef(uuid());
  const ready = title.trim().length > 0 && !sending;

  const send = async () => {
    if (!ready) return;
    setSending(true);
    const { data, error } = await supabase.rpc('send_announcement', {
      p_title: title, p_text: text, p_pin: pin, p_client_id: clientId.current,
    });
    if (error) {
      setSending(false);
      haptics.error();
      Alert.alert(t('chat.failed'), error.message);
      return;
    }
    haptics.success();
    navigation.popTo('AthleteHome', { showMessage: data as string });
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <View style={styles.header}>
        <Text style={styles.title}>{t('announce.new')}</Text>
        <PressableScale style={styles.close} scaleTo={0.9} onPress={() => navigation.goBack()}>
          <Ionicons name="close" size={18} color={TEXT.secondary} />
        </PressableScale>
      </View>

      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <TextInput
          value={title}
          onChangeText={v => setTitle(v.replace(/\n/g, ' '))}
          placeholder={t('announce.title')}
          placeholderTextColor={TEXT.faint}
          style={[styles.input, styles.titleInput]}
          maxLength={80}
          multiline
          autoFocus
        />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={t('announce.text')}
          placeholderTextColor={TEXT.faint}
          style={[styles.input, styles.textInput]}
          maxLength={1500}
          multiline
          scrollEnabled={false}
        />
        <View style={styles.pin}>
          <Text style={styles.pinText}>{t('announce.pin')}</Text>
          <Switch style={styles.switch} value={pin} onValueChange={v => { haptics.selection(); setPin(v); }} trackColor={{ true: TEXT.tertiary, false: SURFACE.active }} />
        </View>
        <Text style={styles.hint}>{t('announce.hint')}</Text>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + 8 }]}>
        <PressableScale style={[styles.primary, !ready && styles.primaryOff]} scaleTo={0.97} haptic="none" disabled={!ready} onPress={send}>
          {sending ? <ActivityIndicator color={TEXT.primary} /> : <Text style={[styles.primaryText, !ready && styles.primaryTextOff]}>{t('announce.send')}</Text>}
        </PressableScale>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SURFACE.base },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingLeft: 24, paddingRight: 16, paddingTop: 22, paddingBottom: 10,
  },
  title: { fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6 },
  close: {
    width: 32, height: 32, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },
  body: { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  input: {
    borderRadius: RADIUS.md, backgroundColor: SURFACE.raised, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14,
    fontFamily: UI_FONT_REGULAR, fontSize: 16, color: TEXT.primary, textAlignVertical: 'top',
  },
  titleInput: { fontFamily: UI_FONT, fontSize: 18, minHeight: 52 },
  textInput: { minHeight: 130 },
  pin: {
    minHeight: 56, borderRadius: RADIUS.md, backgroundColor: SURFACE.raised, paddingHorizontal: 16,
    flexDirection: 'row', alignItems: 'center', gap: 12,
  },
  // Without it, iOS puts the switch at the top of the row.
  switch: { alignSelf: 'center' },
  pinText: { flex: 1, fontFamily: UI_FONT_REGULAR, fontSize: 16, color: TEXT.primary },
  hint: { fontFamily: UI_FONT_REGULAR, fontSize: 13, lineHeight: 18, color: TEXT.tertiary, marginLeft: 4 },
  footer: { paddingHorizontal: 8, paddingTop: 10, backgroundColor: SURFACE.base },
  primary: { height: 54, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: UI_FONT, fontSize: 16, color: SURFACE.base },
  primaryOff: { backgroundColor: SURFACE.active },
  primaryTextOff: { color: TEXT.tertiary },
});
