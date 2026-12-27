/**
 * HomeBackdrop — the light behind Home.
 *
 * **It hangs from the top** (2026-09-20, after a reference Magne liked) rather
 * than rising from the floor, and reaches only about half way down, so the
 * screen has turned back to the page colour by the time the boxes start. The
 * headline sits in the colour; the boxes sit in the dark.
 *
 * **It lives in `AthleteFrame`, not in the section**, so it covers the header
 * as well. Drawn inside the section it began under the wordmark, which put a
 * hard horizontal seam across the top of the screen.
 *
 * **Always the same cool blue.** Club colours are gone from the app (Dec
 * 2026), and so is the old idea of tinting it with the next opponent's colour.
 *
 * **`quiet`** is the same light for the other tabs' pages: fainter, and
 * reaching only about a third of the way down, so it sits behind the title and
 * is gone before the content starts. Home keeps the full one.
 *
 * **Matchday** adds a denser layer over the everyday one — more saturated, a
 * brighter core, and a slow breath — so the two can never disagree about where
 * the light sits.
 *
 * Gradients, not blur, so nothing ends in a hard edge, and drawn in a 100×100
 * viewBox stretched to the frame (`preserveAspectRatio="none"`): the pools are
 * fractions of the width across and the height down either way, so the shapes
 * are identical and nothing waits for a measured size.
 *
 * **`TopFade`** is where a tab's list meets its title. Content used to be cut
 * off there by a hard, invisible line. The fade is a strip of this same light,
 * cut to the strip's place on screen and faded out downwards, so whatever
 * scrolls up dissolves into the background rather than meeting a wall. It is
 * SVG all the way through (a `Mask`), because masking ordinary views needs a
 * native module the app does not have.
 *
 * Both read the light from `BackdropLight`, one per tab, so the strip and the
 * screen behind it can never disagree — not even mid-breath on matchday.
 */
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useSharedValue, useAnimatedStyle, useDerivedValue, withTiming, withRepeat, withSequence,
  cancelAnimation, Easing, type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, RadialGradient, LinearGradient, Stop, Ellipse, Rect, Mask, G } from 'react-native-svg';
import { hsla, SURFACE_BASE } from '../../utils/theme';

/** The light's hue: the cool blue. */
const HUE = 200;

/** How much of the full light the other tabs get, and how far down it reaches. */
const QUIET_STRENGTH = 0.55;
const QUIET_REACH = 0.6;

/**
 * The fade under a tab's title. It starts `FADE_OVERLAP` above the list — in
 * the empty space under the title — fully covering, and has let go completely
 * `FADE_HEIGHT` further down. Lists keep their first item clear of it at rest.
 */
const FADE_OVERLAP = 8;
const FADE_HEIGHT = 30;

const EASE = Easing.bezier(0.22, 1, 0.36, 1);

const a = hsla(HUE, 95, 58);
const b = hsla(HUE + 18, 95, 64);
const c = hsla(HUE, 100, 62);
const core = hsla(HUE - 12, 100, 72);

type ViewRef = React.ElementRef<typeof View>;
interface Light {
  quiet: boolean;
  glow: SharedValue<number>;
  /** The tab's frame — what the backdrop is drawn against — and its size. */
  frame: React.RefObject<ViewRef | null>;
  size: { w: number; h: number } | null;
}
const LightContext = createContext<Light | null>(null);

/** One per tab, around its frame: which light it has, and matchday's glow. */
export function BackdropLight({ quiet = false, matchday = false, children }: {
  quiet?: boolean; matchday?: boolean; children: React.ReactNode;
}) {
  const boost = useSharedValue(matchday ? 1 : 0);
  const breath = useSharedValue(1);

  useEffect(() => {
    boost.value = withTiming(matchday ? 1 : 0, { duration: 700, easing: EASE });
    if (matchday) {
      breath.value = withRepeat(
        withSequence(
          withTiming(0.55, { duration: 2400, easing: Easing.inOut(Easing.sin) }),
          withTiming(1, { duration: 2400, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
      );
    } else {
      cancelAnimation(breath);
      breath.value = withTiming(1, { duration: 400 });
    }
  }, [matchday]); // eslint-disable-line react-hooks/exhaustive-deps

  const glow = useDerivedValue(() => boost.value * breath.value);
  const frame = useRef<ViewRef>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const value = useMemo(() => ({ quiet, glow, frame, size }), [quiet, glow, size]);
  return (
    <LightContext.Provider value={value}>
      <View
        ref={frame}
        style={styles.frame}
        onLayout={e => {
          const { width: w, height: h } = e.nativeEvent.layout;
          if (!size || size.w !== w || size.h !== h) setSize({ w, h });
        }}
      >
        {children}
      </View>
    </LightContext.Provider>
  );
}

/** The everyday light: two pools hanging from the ceiling. */
function Everyday({ quiet }: { quiet: boolean }) {
  const reach = quiet ? QUIET_REACH : 1;
  return (
    <G opacity={quiet ? QUIET_STRENGTH : 1}>
      {/* Centres sit on the ceiling, so the pools hang from it, and reach
          a little past half way down — the boxes sit in the dark below. */}
      <Ellipse cx={46} cy={0} rx={96} ry={60 * reach} fill="url(#hangA)" />
      <Ellipse cx={88} cy={0} rx={62} ry={42 * reach} fill="url(#hangB)" />
    </G>
  );
}

function EverydayDefs() {
  return (
    <>
      <RadialGradient id="hangA" cx="50%" cy="50%" r="50%">
        <Stop offset={0} stopColor={a} stopOpacity={0.8} />
        <Stop offset={0.55} stopColor={a} stopOpacity={0.34} />
        <Stop offset={1} stopColor={a} stopOpacity={0} />
      </RadialGradient>
      <RadialGradient id="hangB" cx="50%" cy="50%" r="50%">
        <Stop offset={0} stopColor={b} stopOpacity={0.55} />
        <Stop offset={0.5} stopColor={b} stopOpacity={0.2} />
        <Stop offset={1} stopColor={b} stopOpacity={0} />
      </RadialGradient>
    </>
  );
}

/** Matchday's denser layer. */
function Boost() {
  return (
    <>
      <Ellipse cx={50} cy={0} rx={112} ry={66} fill="url(#boostWide)" />
      <Ellipse cx={52} cy={0} rx={64} ry={36} fill="url(#boostCore)" />
    </>
  );
}

function BoostDefs() {
  return (
    <>
      <RadialGradient id="boostWide" cx="50%" cy="50%" r="50%">
        <Stop offset={0} stopColor={c} stopOpacity={0.85} />
        <Stop offset={0.5} stopColor={c} stopOpacity={0.4} />
        <Stop offset={0.9} stopColor={c} stopOpacity={0} />
      </RadialGradient>
      <RadialGradient id="boostCore" cx="50%" cy="50%" r="50%">
        <Stop offset={0} stopColor={core} stopOpacity={0.7} />
        <Stop offset={0.4} stopColor={core} stopOpacity={0.35} />
        <Stop offset={1} stopColor={core} stopOpacity={0} />
      </RadialGradient>
    </>
  );
}

/** The light behind a whole tab. Reads `BackdropLight`. */
export default function HomeBackdrop() {
  const light = useContext(LightContext);
  const glowStyle = useAnimatedStyle(() => ({ opacity: light ? light.glow.value : 0 }));
  if (!light) return null;
  return (
    <>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
          <Defs><EverydayDefs /></Defs>
          <Everyday quiet={light.quiet} />
        </Svg>
      </View>
      {!light.quiet && (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, glowStyle]}>
          <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
            <Defs><BoostDefs /></Defs>
            <Boost />
          </Svg>
        </Animated.View>
      )}
    </>
  );
}

/**
 * Put directly above a tab's list, as its sibling: takes no room, and draws the
 * fade over the list's top edge. Outside a `BackdropLight` it draws nothing.
 * `moved`: change it when something above pushes the list, so it measures again.
 */
export function TopFade({ moved }: { moved?: unknown }) {
  const light = useContext(LightContext);
  const ref = useRef<ViewRef>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const glowStyle = useAnimatedStyle(() => ({ opacity: light ? light.glow.value : 0 }));
  const remeasure = useRef<() => void>(() => {});
  useEffect(() => { remeasure.current(); }, [moved]);
  if (!light || !light.size) return null;
  const W = light.size.w, H = light.size.h;

  // The strip shows the backdrop as it is at this exact place, so it must know
  // where that is — measured against the tab's frame, not the window: inside a
  // native tab the window measure comes back short by the safe area. Until it
  // knows, it draws nothing; a list at rest has nothing under it anyway.
  const measure = () => {
    const self = ref.current, frame = light.frame.current;
    if (!self || !frame) return;
    self.measureLayout(frame, (x: number, y: number) => {
      if (!at || at.x !== x || at.y !== y) setAt({ x, y });
    });
  };
  remeasure.current = measure;

  // In the SVG's 0–100 space, the fade runs from y0 (fully covering) to y1 (gone).
  const top = at ? at.y - FADE_OVERLAP : 0;
  const y0 = (top / H) * 100;
  const y1 = ((top + FADE_HEIGHT) / H) * 100;
  const hold = FADE_OVERLAP / FADE_HEIGHT;

  const masked = (id: string, defs: React.ReactNode, content: React.ReactNode) => (
    <Svg width={W} height={H} viewBox="0 0 100 100" preserveAspectRatio="none">
      <Defs>
        {defs}
        <LinearGradient id={`${id}G`} x1={0} y1={y0} x2={0} y2={y1} gradientUnits="userSpaceOnUse">
          <Stop offset={0} stopColor="#FFFFFF" stopOpacity={1} />
          <Stop offset={hold} stopColor="#FFFFFF" stopOpacity={1} />
          <Stop offset={hold + (1 - hold) * 0.5} stopColor="#FFFFFF" stopOpacity={0.45} />
          <Stop offset={1} stopColor="#FFFFFF" stopOpacity={0} />
        </LinearGradient>
        <Mask id={`${id}M`} maskUnits="userSpaceOnUse" x={0} y={0} width={100} height={100}>
          <Rect x={0} y={0} width={100} height={100} fill={`url(#${id}G)`} />
        </Mask>
      </Defs>
      <G mask={`url(#${id}M)`}>{content}</G>
    </Svg>
  );

  return (
    <View ref={ref} onLayout={measure} pointerEvents="none" style={styles.anchor}>
      {at && (
        <View style={[styles.strip, { top: -FADE_OVERLAP, height: FADE_HEIGHT }]}>
          {/* The whole screen's backdrop, shifted so its own top-left is the
              screen's; the strip's bounds cut it to this place. */}
          <View style={{ position: 'absolute', left: -at.x, top: -top, width: W, height: H }}>
            {masked('fade', <EverydayDefs />, (
              <>
                <Rect x={0} y={0} width={100} height={100} fill={SURFACE_BASE} />
                <Everyday quiet={light.quiet} />
              </>
            ))}
            {!light.quiet && (
              <Animated.View style={[StyleSheet.absoluteFill, glowStyle]}>
                {masked('fadeBoost', <BoostDefs />, <Boost />)}
              </Animated.View>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1 },
  // Zero height, so it takes no room; above the list, so the strip draws over it.
  anchor: { height: 0, zIndex: 10, elevation: 10 },
  strip: { position: 'absolute', left: 0, right: 0, overflow: 'hidden' },
});
