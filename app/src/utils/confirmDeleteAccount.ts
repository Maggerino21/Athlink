import { Alert } from 'react-native';
import type { TFunction } from 'i18next';

/** Ask once, then delete. Used from the avatar menu and the "no longer in this team" screen. */
export function confirmDeleteAccount(t: TFunction, deleteAccount: () => Promise<boolean>) {
  Alert.alert(t('account.deleteTitle'), t('account.deleteBody'), [
    { text: t('common.cancel'), style: 'cancel' },
    {
      text: t('account.delete'),
      style: 'destructive',
      onPress: async () => {
        if (!(await deleteAccount())) Alert.alert(t('account.deleteFailed'), t('account.deleteFailedBody'));
      },
    },
  ]);
}
