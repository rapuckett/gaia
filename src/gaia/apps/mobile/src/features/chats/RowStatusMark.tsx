// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import {
  noteRowStatus,
  smiled,
  wasSeenAtWork,
} from "@webui/utils/seenAtWork.core";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { StatusRing, Swap } from "@/ui";

import { RING, type RowStatus } from "./chatList";
import { STATUS_EYES_SIZE, StatusEyes, type StatusEyesAct } from "./StatusEyes";

// The eyes are wider than the row's 16 pt icon slot; they overhang it evenly so nothing shifts.
const OVERHANG = (16 - STATUS_EYES_SIZE) / 2;

function Eyes({
  id,
  act,
  onDone,
}: {
  id: string;
  act: StatusEyesAct;
  onDone?: () => void;
}) {
  return (
    <View style={{ margin: OVERHANG }}>
      <StatusEyes id={id} act={act} onDone={onDone} />
    </View>
  );
}

/** The eyes smile once at a job done that was seen at work, then cross-fade to the ready ring. */
function ReadyMark({ id }: { id: string }) {
  const [smiling, setSmiling] = useState(() => wasSeenAtWork(id));
  const over = useCallback(() => {
    smiled(id);
    setSmiling(false);
  }, [id]);
  return (
    <Swap keyed={smiling ? "happy" : "ready"}>
      {smiling ? (
        <Eyes id={id} act="happy" onDone={over} />
      ) : (
        <StatusRing status="ready" />
      )}
    </Swap>
  );
}

/** The mark in a row's icon slot: eyes while running or queued, the ring for every other status. */
export function RowStatusMark({
  id,
  status,
  act,
}: {
  id: string;
  status: RowStatus;
  act: "think" | "read" | "tool";
}) {
  useEffect(() => noteRowStatus(id, status), [id, status]);
  switch (status) {
    case "running":
      return <Eyes id={id} act={act} />;
    case "queued":
      return <Eyes id={id} act="sleepy" />;
    case "done":
      return <ReadyMark id={id} />;
    default:
      return <StatusRing status={RING[status]} />;
  }
}
