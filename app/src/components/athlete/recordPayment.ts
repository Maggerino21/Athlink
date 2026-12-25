/**
 * The botsjef records money that came in outside "I've paid" — cash, or a Vipps
 * nobody marked. One prompt, pre-filled with the whole debt: that is the usual
 * case, so a full payment is one tap. Shared by the Fines tab and a player's page.
 */
import { Alert } from 'react-native';
import type { TFunction } from 'i18next';
import { supabase } from '../../lib/supabase';
import haptics from '../../utils/haptics';
import { kr, firstName } from '../../utils/format';
import { notifyFineBoxChanged } from './useFineBox';

export function recordPayment(t: TFunction, player: { id: string; name: string; owed: number }) {
  const { id, name, owed } = player;
  haptics.soft();
  Alert.prompt(
    t('fines.recordTitle', { name: firstName(name) }),
    owed > 0 ? t('fines.recordBody', { amount: kr(owed) }) : t('fines.recordBodyNone'),
    [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('fines.save'),
        onPress: async (value?: string) => {
          const amount = parseInt((value ?? '').replace(/\D/g, ''), 10) || 0;
          if (amount <= 0) return;
          const { error } = await supabase.rpc('record_fine_payment', { p_athlete_id: id, p_amount: amount });
          if (error) { haptics.error(); Alert.alert(t('pay.failed'), error.message); return; }
          haptics.success();
          notifyFineBoxChanged();
        },
      },
    ],
    'plain-text',
    owed > 0 ? String(owed) : '',
    'number-pad',
  );
}
