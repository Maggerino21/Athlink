/**
 * FinesSection — the fine box (botkasse).
 *
 * Data comes from `useFineBox`; see that file for what each number means.
 * "Give a fine" opens `GiveFineScreen` as a sheet, where the fine list is
 * also edited. Everyone else gets "Fine list" in its place (`FineListScreen`),
 * the same list to read. The botsjef's other tools live where the thing they change is:
 * - **Record a payment**: "Register payment" on the manager card (a list of
 *   who owes), or on a player's page.
 * - **Remove a fine**: tap it, and the button is on its sheet (FineDetail).
 * - **The pot goal**: tap the pot.
 * Season resets are not built yet.
 *
 * **The leaderboard is also the player list**: the whole team is in it, players
 * without a fine last, and tapping anyone opens PlayerFinesScreen. What each one
 * still owes is shown to the whole squad, on purpose.
 *
 * Design notes:
 * - Cards follow the rest of the app: opaque `SURFACE` fills, `RADIUS.lg`, the
 *   8pt gutter, thin Inter for figures and Archivo for the section title.
 * - **No background glow here.** Home earns one because it has a single
 *   subject; this screen is a wall of varied content and emoji, and a coloured
 *   ground behind it would fight everything on top.
 * - The podium is the one place with colour of its own: gold, silver and
 *   bronze are the point of a leaderboard, and they say rank rather than
 *   category, so they do not collide with the event-type colours.
 * - **Reacting works like Messages' Tapback**: press and hold a fine, a row of
 *   emoji springs up, tap one. Apple does not expose Tapback as a component, so
 *   it is rebuilt here. The important half is what is NOT shown: a fine with no
 *   reactions shows nothing at all, instead of five grey glyphs on every card.
 */
import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Dimensions, RefreshControl, Alert, ActionSheetIOS } from 'react-native';
import type { TFunction } from 'i18next';
import { supabase } from '../../../lib/supabase';
import Animated, { ZoomIn, ZoomOut, FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Stop, Text as SvgText } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import i18n from '../../../i18n';
import PressableScale from '../../ui/PressableScale';
import Reveal from '../../ui/Reveal';
import haptics from '../../../utils/haptics';
import { SURFACE, TEXT, RADIUS } from '../../../utils/tokens';
import { DISPLAY_FONT, THIN_FONT, LIGHT_FONT, UI_FONT, UI_FONT_REGULAR, FLOURISH_FONT } from '../../../utils/type';
import { useAuth } from '../../../context/AuthContext';
import { useFineBox, notifyFineBoxChanged, REACTIONS, type Reaction, type FineBox, type FeedItem, type PlayerRow } from '../useFineBox';
import { recordPayment } from '../recordPayment';
import { Ionicons } from '@expo/vector-icons';
import { weekdayShort, dayMonth, kr, firstName, priceText, capital } from '../../../utils/format';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { AthleteStackParamList } from '../../../navigation/RootNavigator';

const { width: W } = Dimensions.get('window');

const PAD = 8;
const GAP = 8;
const HALF = Math.floor((W - PAD * 2 - GAP) / 2);
const CARD_W = W - PAD * 2;

/**
 * The total is the one piece of showing-off on the screen: centred, in the
 * brand face rather than Inter, and filled with a chrome gradient.
 *
 * It is drawn as SVG text because a gradient has to run THROUGH the letters —
 * RN text takes a flat colour only. The stops are a soft silver: bright top, a
 * gentle dip, a highlight below it, then a mild fall-off. An earlier version
 * had a hard dark band across the middle, the way a chrome logo does at large
 * sizes, and at 62pt it read as a crease folded across every digit.
 */
const CHROME_H = 92;
const CHROME_FONT = FLOURISH_FONT;
const CHROME_SIZE = 62;
const CHROME_UNIT = 26;
/** Gap between the figure and its unit. */
const CHROME_GAP = 9;
const CHROME = [
  ['0', '#FFFFFF'], ['0.3', '#E4E9F0'], ['0.55', '#B4BCC8'],
  ['0.68', '#EFF3F8'], ['0.86', '#C5CCD7'], ['1', '#A3ABB8'],
] as const;

/** The tab bar floats over content: 49pt of bar plus the home-indicator inset. */
const TAB_BAR = 49;

/**
 * Rank colours — the only colour on this screen. Muted like the rest of the
 * app rather than metallic-bright, so a podium does not glow in a dark room.
 */
const MEDAL = ['#C9A227', '#A8B0BA', '#B06A3B'] as const;

/**
 * How far down the leaderboard goes before you have to ask for the rest.
 * A full squad is 25 rows, and a wall of names is not what anybody opens the
 * fine box for — the top of the table is the story. Seven keeps the podium
 * plus a chasing pack on screen without the card running past the fold.
 */
const RANKS_SHOWN = 7;

export default function FinesSection({ isActive }: { isActive?: boolean }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();
  const { box, reload, react: writeReaction } = useFineBox(isActive);
  const navigation = useNavigation<NativeStackNavigationProp<AthleteStackParamList>>();
  const [refreshing, setRefreshing] = useState(false);

  // The leaderboard past the podium is capped until asked for — see RANKS_SHOWN.
  const [allRanks, setAllRanks] = useState(false);
  /** Which leaderboard: null is kr, otherwise the team's word for the thing. */
  const [boardUnit, setBoardUnit] = useState<string | null>(null);

  // Which fine has its picker open. One at a time, like a context menu.
  const [picking, setPicking] = useState<string | null>(null);

  const react = (fineId: string, emoji: Reaction, current: Reaction | null) => {
    haptics.selection();
    setPicking(null);
    writeReaction(fineId, emoji, current);
  };

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  /** "Register payment" on the manager card: pick who, from those who owe. */
  const pickPayer = () => {
    const debts = box.debts ?? [];
    if (debts.length === 0) { Alert.alert(t('fines.nobodyOwes')); return; }
    const shown = debts.slice(0, 20);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: t('fines.recordWho'),
        options: [...shown.map(d => `${d.name}  ·  ${kr(d.owed)} kr`), t('common.cancel')],
        cancelButtonIndex: shown.length,
      },
      i => { if (i < shown.length) recordPayment(t, shown[i]); },
    );
  };

  const openPlayer = (p: PlayerRow) => navigation.navigate('PlayerFines', { id: p.id, name: p.name });

  const openFine = (f: FeedItem) => {
    if (picking) { setPicking(null); return; }
    haptics.soft();
    navigation.navigate('FineDetail', {
      canRemove: box.isFineManager,
      fine: {
        id: f.id, who: f.who, what: f.what, amount: f.amount, note: f.note,
        createdAt: f.createdAt, ruleId: f.ruleId ?? f.id, color: f.color ?? null,
        unit: f.unit ?? null, quantity: f.quantity ?? null, doneAt: f.doneAt ?? null,
      },
    });
  };

  // kr first, then one leaderboard per thing the team has fined in. They are
  // never added together: 50 kr and 2 cakes have no sum.
  const boards = box.boards ?? [];
  const board = boards.find(b => b.unit === boardUnit) ?? null;
  const unit = board?.unit ?? t('common.kr');
  const rows = board?.rows ?? box.leaderboard;

  const owesLine = (p: PlayerRow) => {
    if (!p.owed) return null;
    return board
      ? t('fines.owesThing', { what: `${p.owed} ${board.unit}` })
      : t('fines.owesLine', { amount: kr(p.owed) });
  };


  const editGoal = () => {
    haptics.soft();
    navigation.navigate('FineForm', { kind: 'goal', label: box.goal?.label ?? null, amount: box.goal?.amount });
  };

  const goalPct = box.goal ? Math.min(1, box.total / box.goal.amount) : 0;
  // Only players with fines get a step on it; the rest of the team follows below.
  const podium = rows.slice(0, 3).filter(p => p.amount > 0);
  /** Everyone below the podium: all of them, or the first few. */
  const ranks = rows.slice(podium.length, allRanks ? undefined : RANKS_SHOWN);
  const hidden = rows.length - podium.length - ranks.length;
  /**
   * Your own row, pinned under the cut when the list is folded past you. The
   * question a collapsed table always raises is "where am I", and scrolling a
   * squad to find out is the chore the cap exists to avoid.
   */
  const myRank = rows.findIndex(p => p.id === profile?.id);
  const me = myRank >= RANKS_SHOWN && !allRanks ? rows[myRank] : null;

  const chromeText = kr(box.total);
  const chromeX = chromeLayout(chromeText, CARD_W - 36);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>{t('fines.title')}</Text>
      </View>

      {/* Title first, content when it is all in — see Reveal. */}
      <Reveal ready={box.loaded}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          // Scrolling away is the natural "never mind" for an open picker.
          onScrollBeginDrag={() => setPicking(null)}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={TEXT.tertiary} />}
          // The floating button sits over the list, so the list needs enough
          // extra room at the end to scroll the last fine clear of it.
          contentContainerStyle={{ paddingHorizontal: PAD, paddingTop: 14, paddingBottom: insets.bottom + TAB_BAR + 24 + 64, gap: GAP }}
        >
          {/* A box nobody runs never fills. Say so, and who can fix it. */}
          {box.loaded && !box.hasManager && (
            <View style={styles.card}>
              <Text style={styles.label}>{t('fines.noManagerTitle')}</Text>
              <Text style={styles.emptyText}>{t('fines.noManagerBody')}</Text>
            </View>
          )}

          {/* The botsjef's to-do: payments players say they've sent, plus where
              they should send them. Nothing here for anyone else. */}
          {box.isFineManager && <ManagerCard box={box} t={t} onRecordPayment={pickPayer} />}

          {/* The box itself. One figure, the way Home leads with one. The
              botsjef taps it to set what the squad is saving for. */}
          <PressableScale
            style={styles.card}
            scaleTo={0.985}
            dim={false}
            haptic="none"
            disabled={!box.isFineManager}
            onPress={editGoal}
          >
            <Text style={[styles.label, styles.centered]}>{t('fines.inTheBox')}</Text>

            <Svg width={CARD_W - 36} height={CHROME_H} style={styles.chrome}>
              <Defs>
                <LinearGradient id="chrome" x1="0" y1="0" x2="0" y2="1">
                  {CHROME.map(([offset, color]) => (
                    <Stop key={offset} offset={offset} stopColor={color} />
                  ))}
                </LinearGradient>
              </Defs>
              {/* Laid out by hand rather than with textAnchor="middle": the two
                  parts are different sizes, so SVG would centre the number and
                  let "kr" hang off the right edge (where it gets clipped). */}
              <SvgText
                x={chromeX.num}
                y={CHROME_H * 0.74}
                fontFamily={CHROME_FONT}
                fontSize={CHROME_SIZE}
                fill="url(#chrome)"
              >
                {chromeText}
              </SvgText>
              <SvgText
                x={chromeX.unit}
                y={CHROME_H * 0.74}
                fontFamily={CHROME_FONT}
                fontSize={CHROME_UNIT}
                fill="url(#chrome)"
              >
                kr
              </SvgText>
            </Svg>

            {box.goal && (
              <View style={styles.goal}>
                <View style={styles.goalTrack}>
                  <View style={[styles.goalFill, { width: `${goalPct * 100}%` }]} />
                </View>
                <View style={styles.goalRow}>
                  <Text style={styles.goalLabel}>{box.goal.label ?? t('fines.goal')}</Text>
                  <Text style={styles.goalLabel}>{kr(box.goal.amount)} kr</Text>
                </View>
              </View>
            )}
            {!box.goal && box.isFineManager && (
              <View style={styles.setGoal}>
                <Text style={styles.setGoalText}>{t('fines.setGoal')}</Text>
              </View>
            )}
          </PressableScale>

          {/* You. Owed first, because that is what you came to check. */}
          <View style={styles.row}>
            <View style={[styles.card, styles.halfCard]}>
              <Text style={styles.label}>{t('fines.youOwe')}</Text>
              <View style={styles.amountRow}>
                <Text style={styles.figure} allowFontScaling={false}>{kr(box.owed)}</Text>
                <Text style={styles.figureUnit} allowFontScaling={false}>kr</Text>
              </View>
              {/* Not kr, so not in the figure. Tapping shows which fines they are. */}
              {(box.myThings ?? []).length > 0 && profile && (
                <PressableScale
                  scaleTo={0.97}
                  haptic="soft"
                  onPress={() => navigation.navigate('PlayerFines', { id: profile.id, name: profile.full_name })}
                >
                  <Text style={styles.things}>
                    {(box.myThings ?? []).map(x => `+ ${x.count} ${x.unit}`).join('\n')}
                  </Text>
                </PressableScale>
              )}
              {/* Nothing owed, nothing to pay — the button would be a dead end. */}
              {box.owed > 0 && (
                <PressableScale
                  style={styles.payBtn}
                  scaleTo={0.96}
                  haptic="medium"
                  onPress={() => navigation.navigate('PayFine')}
                >
                  <Text style={styles.payBtnText}>{t('fines.payNow')}</Text>
                </PressableScale>
              )}
            </View>
            <View style={[styles.card, styles.halfCard]}>
              <Text style={styles.label}>{t('fines.youHavePaid')}</Text>
              <View style={styles.amountRow}>
                <Text style={styles.figure} allowFontScaling={false}>{kr(box.paid)}</Text>
                <Text style={styles.figureUnit} allowFontScaling={false}>kr</Text>
              </View>
            </View>
          </View>

          {/* Podium: three columns of different heights, then the rest as a list. */}
          <Animated.View style={styles.card} layout={LinearTransition.duration(260)}>
            <Text style={styles.label}>{t('fines.leaderboard')}</Text>
            {boards.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.boards}
                contentContainerStyle={styles.boardsRow}
              >
                {[null, ...boards.map(b => b.unit)].map(u => {
                  const on = u === (board?.unit ?? null);
                  return (
                    <PressableScale
                      key={u ?? 'kr'}
                      style={[styles.boardChip, on && styles.boardChipOn]}
                      scaleTo={0.95}
                      haptic="none"
                      onPress={() => { haptics.selection(); setBoardUnit(u); }}
                    >
                      <Text style={[styles.boardText, on && styles.boardTextOn]}>{u ? capital(u) : t('common.kr')}</Text>
                    </PressableScale>
                  );
                })}
              </ScrollView>
            )}

            {podium.length === 0 ? (
              <Text style={styles.emptyText}>{t('fines.nobodyFined')}</Text>
            ) : (
              <Animated.View key={unit} entering={FadeIn.duration(200)} style={styles.podium}>
                {[1, 0, 2].map(rank => {
                  const p = podium[rank];
                  if (!p) return <View key={rank} style={styles.podiumCol} />;
                  const height = rank === 0 ? 96 : rank === 1 ? 74 : 60;
                  return (
                    <PressableScale
                      key={p.id}
                      style={styles.podiumCol}
                      scaleTo={0.96}
                      haptic="soft"
                      onPress={() => openPlayer(p)}
                    >
                      <Text style={styles.podiumName} numberOfLines={1}>{firstName(p.name)}</Text>
                      {p.owed ? <Text style={styles.owes} numberOfLines={1}>{owesLine(p)}</Text> : null}
                      <Text style={styles.podiumAmount} allowFontScaling={false}>{kr(p.amount)}</Text>
                      <View style={[styles.podiumBlock, { height, backgroundColor: MEDAL[rank] }]}>
                        <Text style={styles.podiumRank} allowFontScaling={false}>{rank + 1}</Text>
                      </View>
                    </PressableScale>
                  );
                })}
              </Animated.View>
            )}

            {ranks.map((p, i) => (
              <Animated.View key={`${unit}:${p.id}`} entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)}>
                <PlayerLine
                  player={p}
                  unit={unit}
                  rank={podium.length + i + 1}
                  owes={owesLine(p)}
                  onPress={() => openPlayer(p)}
                />
              </Animated.View>
            ))}

            {me ? (
              <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)}>
                <PlayerLine player={me} unit={unit} rank={myRank + 1} owes={owesLine(me)} mine onPress={() => openPlayer(me)} />
              </Animated.View>
            ) : null}

            {hidden > 0 || (allRanks && rows.length > RANKS_SHOWN) ? (
              <PressableScale
                style={styles.moreBtn}
                scaleTo={0.97}
                haptic="none"
                onPress={() => { haptics.soft(); setAllRanks(v => !v); }}
              >
                <Text style={styles.moreText}>
                  {allRanks ? t('fines.showFewer') : t('fines.showAll', { count: hidden })}
                </Text>
              </PressableScale>
            ) : null}
          </Animated.View>

          {/* The feed. Where the banter lives, so reactions sit right on it. */}
          <Text style={[styles.label, styles.feedLabel]}>{t('fines.latest')}</Text>

          {box.loaded && box.feed.length === 0 && (
            <View style={styles.card}>
              <Text style={styles.emptyText}>{t('fines.noFines')}</Text>
            </View>
          )}

          {box.feed.map(f => {
            const chosen = f.mine;
            const counts = f.counts;
            const used = REACTIONS.filter(e => (counts[e] ?? 0) > 0);

            return (
              <PressableScale
                key={f.id}
                style={styles.card}
                scaleTo={0.985}
                dim={false}
                haptic="none"
                onPress={() => openFine(f)}
                onLongPress={() => { haptics.medium(); setPicking(f.id); }}
              >
                <View style={styles.fineTop}>
                  <View style={styles.fineWho}>
                    <Text style={styles.fineName} numberOfLines={1}>{f.who}</Text>
                    <Text style={styles.fineWhat} numberOfLines={1}>
                      {[f.what, f.doneAt ? t('fines.isDone') : null, f.note].filter(Boolean).join('  ·  ')}
                    </Text>
                  </View>
                  <View style={styles.fineRight}>
                    <Text style={styles.fineAmount} allowFontScaling={false}>{priceText(f)}</Text>
                    <Text style={styles.fineWhen}>{when(f.createdAt)}</Text>
                  </View>
                </View>

                {/* Only reactions people have actually given. */}
                {used.length > 0 && (
                  <View style={styles.reactionRow}>
                    {used.map(e => (
                      <PressableScale
                        key={e}
                        style={[styles.reaction, chosen === e && styles.reactionMine]}
                        scaleTo={0.9}
                        onPress={() => react(f.id, e, chosen)}
                      >
                        <Text style={styles.reactionEmoji}>{e}</Text>
                        <Text style={styles.reactionCount} allowFontScaling={false}>{counts[e]}</Text>
                      </PressableScale>
                    ))}
                  </View>
                )}

                {/* Tapback: springs up over the card, and is gone once you pick. */}
                {picking === f.id && (
                  <Animated.View
                    entering={ZoomIn.springify().damping(17).mass(0.5)}
                    exiting={ZoomOut.duration(120)}
                    style={styles.picker}
                  >
                    {REACTIONS.map(e => (
                      <PressableScale
                        key={e}
                        style={[styles.pickerItem, chosen === e && styles.pickerItemMine]}
                        scaleTo={0.85}
                        dim={false}
                        onPress={() => react(f.id, e, chosen)}
                      >
                        <Text style={styles.pickerEmoji}>{e}</Text>
                      </PressableScale>
                    ))}
                  </Animated.View>
                )}
              </PressableScale>
            );
          })}

        </ScrollView>

        {/* The botsjef gives a fine; everyone else looks up what one costs. */}
        {box.loaded && (
          <View style={[styles.fabRow, { bottom: insets.bottom + TAB_BAR + 16 }]}>
            <PressableScale
              style={styles.fab}
              scaleTo={0.96}
              haptic="medium"
              onPress={() => navigation.navigate(box.isFineManager ? 'GiveFine' : 'FineList')}
            >
              <Text style={styles.fabText}>{t(box.isFineManager ? 'fines.giveFine' : 'fines.fineList')}</Text>
            </PressableScale>
          </View>
        )}
      </Reveal>
    </View>
  );
}

/** One player below the podium. Someone with no fines has no rank to show. */
function PlayerLine({ player, unit, rank, owes, mine, onPress }: {
  player: PlayerRow; unit: string; rank: number; owes: string | null; mine?: boolean; onPress: () => void;
}) {
  return (
    <PressableScale style={[styles.rankRow, mine && styles.myRankRow]} scaleTo={0.98} haptic="soft" onPress={onPress}>
      <Text style={styles.rankNum} allowFontScaling={false}>{player.amount > 0 ? rank : '–'}</Text>
      <View style={styles.rankWho}>
        <Text style={[styles.rankName, mine && styles.myRankName]} numberOfLines={1}>{player.name}</Text>
        {owes ? <Text style={styles.owes} numberOfLines={1}>{owes}</Text> : null}
      </View>
      <Text style={styles.rankAmount} allowFontScaling={false}>{kr(player.amount)} {unit}</Text>
      <Ionicons name="chevron-forward" size={14} color={TEXT.faint} />
    </PressableScale>
  );
}

/**
 * Where to put the figure and its unit so the pair sits centred.
 *
 * SVG cannot measure text without rendering it, so the widths are estimated
 * from Space Grotesk's own proportions — digits are ~0.6em, the thin space
 * ~0.28em. An estimate is fine here: it only has to centre a short string, and
 * being a point or two out is invisible.
 */
/**
 * The botsjef's card. "Waiting for you" lists each "I've paid" a player has
 * filed — Got it records the payment, Not received drops the claim. Below it,
 * the Vipps number players are told to pay, set with one prompt (iOS's
 * Alert.prompt; the beta is iPhone only — Android needs its own input).
 */
function ManagerCard({ box, t, onRecordPayment }: { box: FineBox; t: TFunction; onRecordPayment: () => void }) {
  const [answering, setAnswering] = useState<string | null>(null);
  const claims = box.claims ?? [];

  const answer = async (id: string, received: boolean) => {
    setAnswering(id);
    const { error } = await supabase.rpc('resolve_fine_payment_claim', { p_claim_id: id, p_received: received });
    setAnswering(null);
    if (error) {
      haptics.error();
      Alert.alert(t('pay.failed'), error.message);
      return;
    }
    if (received) haptics.success(); else haptics.soft();
    notifyFineBoxChanged();
  };

  const editNumber = () => {
    Alert.prompt(
      t('fines.vippsLabel'),
      t('fines.vippsPromptBody'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('fines.save'),
          onPress: async (value?: string) => {
            const { error } = await supabase.rpc('set_fine_vipps_number', { p_number: value ?? '' });
            if (error) {
              haptics.error();
              Alert.alert(t('pay.failed'), error.message);
              return;
            }
            haptics.success();
            notifyFineBoxChanged();
          },
        },
      ],
      'plain-text',
      box.vippsNumber ?? '',
      'phone-pad',
    );
  };

  return (
    <View style={styles.card}>
      {claims.length > 0 && (
        <View style={styles.claims}>
          <Text style={styles.label}>{t('fines.claimsTitle')}</Text>
          {claims.map(c => (
            <Animated.View key={c.id} layout={LinearTransition} exiting={FadeOut} style={styles.claim}>
              <Text style={styles.claimText}>{t('fines.claimLine', { name: firstName(c.who), amount: kr(c.amount) })}</Text>
              <View style={styles.claimButtons}>
                <PressableScale
                  style={[styles.claimBtn, styles.claimBtnYes]}
                  scaleTo={0.95}
                  haptic="none"
                  onPress={answering ? undefined : () => answer(c.id, true)}
                >
                  <Text style={styles.claimBtnYesText}>{t('fines.received')}</Text>
                </PressableScale>
                <PressableScale
                  style={styles.claimBtn}
                  scaleTo={0.95}
                  haptic="none"
                  onPress={answering ? undefined : () => answer(c.id, false)}
                >
                  <Text style={styles.claimBtnText}>{t('fines.notReceived')}</Text>
                </PressableScale>
              </View>
            </Animated.View>
          ))}
        </View>
      )}

      <PressableScale style={styles.vippsRow} scaleTo={0.98} onPress={onRecordPayment}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t('fines.recordPayment')}</Text>
          <Text style={styles.emptyText}>{t('fines.recordPaymentSub')}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={TEXT.tertiary} />
      </PressableScale>

      <PressableScale style={[styles.vippsRow, styles.managerRowGap]} scaleTo={0.98} onPress={editNumber}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>{t('fines.vippsLabel')}</Text>
          <Text style={styles.emptyText}>
            {box.vippsNumber ? box.vippsNumber.replace(/^(\d{3})(\d{2})(\d{3})$/, '$1 $2 $3') : t('fines.vippsMissing')}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={TEXT.tertiary} />
      </PressableScale>
    </View>
  );
}

function chromeLayout(text: string, boxWidth: number): { num: number; unit: number } {
  const digits = [...text].filter(c => c !== '\u2009').length;
  const spaces = [...text].filter(c => c === '\u2009').length;
  const numW = (digits * 0.6 + spaces * 0.28) * CHROME_SIZE;
  const unitW = 1.1 * CHROME_UNIT;
  const start = Math.max(0, (boxWidth - (numW + CHROME_GAP + unitW)) / 2);
  return { num: start, unit: start + numW + CHROME_GAP };
}

/** "now", "12m", "3h", "Yesterday", "Mon", or "12 Sep" for anything older. */
function when(iso: string): string {
  const d = new Date(iso);
  const mins = Math.floor((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return i18n.t('fines.now');
  if (mins < 60) return `${mins}m`;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - day.getTime()) / 86400000);
  if (days === 0) return `${Math.floor(mins / 60)}h`;
  if (days === 1) return i18n.t('common.yesterday');
  if (days < 7) return weekdayShort(d);
  return dayMonth(d);
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: 4 },
  // Schedule's header, so section titles line up across tabs.
  header: { justifyContent: 'center', height: 44, paddingHorizontal: 20 },
  headerTitle: {
    fontFamily: DISPLAY_FONT, fontSize: 24, color: TEXT.primary, letterSpacing: -0.6,
  },

  card: {
    borderRadius: RADIUS.lg,
    backgroundColor: SURFACE.raised,
    paddingHorizontal: 18, paddingTop: 16, paddingBottom: 16,
  },
  row: { flexDirection: 'row', gap: GAP },
  halfCard: { width: HALF },

  label: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.primary },
  centered: { textAlign: 'center' },
  emptyText: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.secondary, marginTop: 6 },

  claims: { gap: 10, marginBottom: 18 },
  managerRowGap: { marginTop: 16 },
  setGoal: {
    alignSelf: 'center', marginTop: 6, height: 34, paddingHorizontal: 16,
    borderRadius: RADIUS.pill, backgroundColor: SURFACE.active, justifyContent: 'center',
  },
  setGoalText: { fontFamily: UI_FONT, fontSize: 13, color: TEXT.secondary },
  claim: { backgroundColor: SURFACE.active, borderRadius: RADIUS.md, padding: 14, gap: 12 },
  claimText: { fontFamily: UI_FONT, fontSize: 15, color: TEXT.primary },
  claimButtons: { flexDirection: 'row', gap: 8 },
  claimBtn: {
    flex: 1, height: 40, borderRadius: RADIUS.pill, backgroundColor: SURFACE.raised,
    alignItems: 'center', justifyContent: 'center',
  },
  claimBtnYes: { backgroundColor: TEXT.primary },
  claimBtnText: { fontFamily: UI_FONT, fontSize: 14, color: TEXT.primary },
  claimBtnYesText: { fontFamily: UI_FONT, fontSize: 14, color: SURFACE.base },
  vippsRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  chrome: { alignSelf: 'center', marginTop: 2 },
  feedLabel: { marginTop: 8, marginLeft: 4 },

  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5, marginTop: 6 },
  payBtn: {
    height: 38, marginTop: 12, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  payBtnText: { fontFamily: UI_FONT, fontSize: 15, color: SURFACE.base },
  figure: {
    fontFamily: THIN_FONT, fontSize: 40, lineHeight: 46,
    color: TEXT.primary, letterSpacing: -1.4,
  },
  figureUnit: { fontFamily: LIGHT_FONT, fontSize: 16, color: TEXT.primary },

  // The goal bar, in the same grey family: the fill is simply brighter.
  goal: { marginTop: 14 },
  goalTrack: { height: 6, borderRadius: RADIUS.pill, backgroundColor: SURFACE.base, overflow: 'hidden' },
  goalFill: { height: 6, borderRadius: RADIUS.pill, backgroundColor: TEXT.primary },
  goalRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 7 },
  goalLabel: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.secondary },

  things: { fontFamily: UI_FONT, fontSize: 15, lineHeight: 21, color: TEXT.primary, marginTop: 4 },
  boards: { marginTop: 12, marginHorizontal: -18 },
  boardsRow: { gap: 8, paddingHorizontal: 18 },
  boardChip: {
    height: 34, paddingHorizontal: 16, borderRadius: RADIUS.pill,
    backgroundColor: SURFACE.active, justifyContent: 'center',
  },
  boardChipOn: { backgroundColor: TEXT.primary },
  boardText: { fontFamily: UI_FONT, fontSize: 13, color: TEXT.secondary },
  boardTextOn: { color: SURFACE.base },
  podium: { flexDirection: 'row', alignItems: 'flex-end', gap: GAP, marginTop: 16, marginBottom: 6 },
  podiumCol: { flex: 1, alignItems: 'center' },
  podiumName: { fontFamily: UI_FONT, fontSize: 13, color: TEXT.primary },
  podiumAmount: {
    fontFamily: THIN_FONT, fontSize: 26, lineHeight: 32,
    color: TEXT.primary, letterSpacing: -0.8, marginBottom: 6,
  },
  podiumBlock: {
    width: '100%', borderTopLeftRadius: RADIUS.sm, borderTopRightRadius: RADIUS.sm,
    alignItems: 'center', paddingTop: 8,
  },
  podiumRank: {
    fontFamily: LIGHT_FONT, fontSize: 18,
    // The blocks are light enough that the rank has to go dark on them.
    color: SURFACE.base,
  },

  rankRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    paddingVertical: 9,
  },
  rankNum: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary, width: 18 },
  rankName: { fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.primary },
  rankWho: { flex: 1 },
  owes: { fontFamily: UI_FONT_REGULAR, fontSize: 12, color: TEXT.secondary, marginTop: 1 },
  rankAmount: { fontFamily: UI_FONT_REGULAR, fontSize: 15, color: TEXT.secondary },
  /**
   * You, when the cut is above you. Drawn the way everything "current" is in
   * this app — a brighter surface, no colour — so it reads as your row rather
   * than as another rank.
   */
  myRankRow: {
    backgroundColor: SURFACE.active,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    marginTop: 4,
  },
  myRankName: { fontFamily: UI_FONT },
  moreBtn: { alignSelf: 'center', paddingVertical: 10, paddingHorizontal: 14, marginTop: 2 },
  moreText: { fontFamily: UI_FONT, fontSize: 14, color: TEXT.secondary },

  fineTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  fineWho: { flex: 1 },
  fineName: { fontFamily: LIGHT_FONT, fontSize: 20, lineHeight: 25, color: TEXT.primary, letterSpacing: -0.3 },
  fineWhat: { fontFamily: UI_FONT_REGULAR, fontSize: 14, color: TEXT.secondary, marginTop: 2 },
  fineRight: { alignItems: 'flex-end' },
  fineAmount: { fontFamily: LIGHT_FONT, fontSize: 20, lineHeight: 25, color: TEXT.primary },
  fineWhen: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.tertiary, marginTop: 2 },

  reactionRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 },
  // Sits above the card it belongs to, anchored to its left edge, the way a
  // Tapback row sits above its bubble.
  picker: {
    position: 'absolute', top: -26, left: 14,
    flexDirection: 'row', alignItems: 'center', gap: 2,
    paddingHorizontal: 8, paddingVertical: 7,
    borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
  },
  pickerItem: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: RADIUS.pill },
  pickerItemMine: { backgroundColor: TEXT.faint },
  pickerEmoji: { fontSize: 24 },
  reaction: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    paddingHorizontal: 9, paddingVertical: 5,
    borderRadius: RADIUS.pill, backgroundColor: SURFACE.active,
  },
  // Your own reaction: brighter surface, no colour — the same "current" rule
  // Schedule uses for today.
  reactionMine: { backgroundColor: TEXT.faint },
  reactionEmoji: { fontSize: 15 },
  reactionCount: { fontFamily: UI_FONT_REGULAR, fontSize: 13, color: TEXT.primary },

  fabRow: { position: 'absolute', alignSelf: 'center', flexDirection: 'row', gap: 8 },
  fab: {
    paddingHorizontal: 22, paddingVertical: 13,
    borderRadius: RADIUS.pill, backgroundColor: TEXT.primary,
  },
  fabText: { fontFamily: UI_FONT, fontSize: 15, color: SURFACE.base },
});
