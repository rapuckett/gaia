// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import {
  EYES_ANIMATIONS,
  EYES_CELL,
  EYES_CHANGES,
  EYES_VARIANTS,
} from "@webui/components/gaiaEyesSheet";
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { useDirection } from "@/i18n/useT";
import { framePath, useAppActive } from "@/features/chat/eyes/GaiaEyes";
import { ringColor, useTheme } from "@/ui";
import { a11yVisibility } from "@/ui/theme/a11y";

/** What a row's eyes act out; `sleepy` waits and never moves, `happy` plays once. */
export type StatusEyesAct = "think" | "read" | "tool" | "sleepy" | "happy";

/** Each sheet pixel drawn 1.25 pt wide: the 16-cell frame fills 20 pt. */
export const STATUS_EYES_SCALE = 1.25;
export const STATUS_EYES_SIZE = EYES_CELL * STATUS_EYES_SCALE;

/** Whether the drawer is open and which rows are on screen; null ids = not measured yet, so all count. */
export interface EyesGate {
  awake: boolean;
  visible: ReadonlySet<string> | null;
}
export const EyesGateContext = createContext<EyesGate>({
  awake: true,
  visible: null,
});

const ASLEEP = EYES_ANIMATIONS.sleepy.start + EYES_ANIMATIONS.sleepy.frames - 1;

const TONE = {
  think: "working",
  read: "working",
  tool: "working",
  sleepy: "queued",
  happy: "ready",
} as const;

/**
 * GAIA's eyes for a list row. One timer per pair sets only its own frame, and runs only
 * while the drawer is open, the row is on screen and the app is active; otherwise the
 * frame holds. Reduce Motion shows the pose frame. Hidden from screen readers.
 */
export const StatusEyes = memo(function StatusEyes({
  id,
  act,
  onDone,
}: {
  id: string;
  act: StatusEyesAct;
  onDone?: () => void;
}) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const appActive = useAppActive();
  const rtl = useDirection() === "rtl";
  const gate = useContext(EyesGateContext);
  const seen = gate.awake && (gate.visible === null || gate.visible.has(id));
  const runs = seen && appActive && !reduced;
  const done = useRef(onDone);
  done.current = onDone;
  const names = EYES_VARIANTS[act];
  const [cell, setCell] = useState(() =>
    act === "sleepy"
      ? ASLEEP
      : EYES_ANIMATIONS[names[0]].start + EYES_ANIMATIONS[names[0]].pose,
  );
  // Where the loop stands, kept across a pause so the eyes resume rather than restart.
  const at = useRef({
    act,
    turn: Math.floor(Math.random() * names.length),
    step: 0,
  });

  useEffect(() => {
    if (act === "sleepy") {
      setCell(ASLEEP);
      return undefined;
    }
    const first = EYES_ANIMATIONS[names[0]];
    if (reduced) {
      setCell(first.start + first.pose);
      if (!first.loop) done.current?.();
      return undefined;
    }
    if (!runs) return undefined;
    if (at.current.act !== act)
      at.current = {
        act,
        turn: Math.floor(Math.random() * names.length),
        step: 0,
      };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const name = names[at.current.turn];
      const { start, frames, fps, loop } = EYES_ANIMATIONS[name];
      const changes = (EYES_CHANGES as Readonly<Record<string, readonly number[]>>)[name]!;
      setCell(start + changes[at.current.step]);
      const until = changes[at.current.step + 1] ?? frames;
      timer = setTimeout(
        () => {
          at.current.step += 1;
          if (at.current.step < changes.length) tick();
          else if (loop) {
            at.current = {
              act,
              turn: (at.current.turn + 1) % names.length,
              step: 0,
            };
            tick();
          } else done.current?.();
        },
        ((until - changes[at.current.step]) * 1000) / fps,
      );
    };
    tick();
    return () => clearTimeout(timer);
  }, [act, names, reduced, runs]);

  const d = useMemo(() => framePath(cell), [cell]);
  const color = ringColor(colors, TONE[act]);
  return (
    <View
      style={{
        width: STATUS_EYES_SIZE,
        height: STATUS_EYES_SIZE,
        transform: rtl ? [{ scaleX: -1 }] : undefined,
      }}
      {...a11yVisibility({
        accessibilityElementsHidden: true,
        importantForAccessibility: "no-hide-descendants",
      })}
      testID={`status-eyes-${act}`}
    >
      <Svg
        width={STATUS_EYES_SIZE}
        height={STATUS_EYES_SIZE}
        viewBox={`0 0 ${EYES_CELL} ${EYES_CELL}`}
      >
        <Path d={d} fill={color} />
      </Svg>
    </View>
  );
});
