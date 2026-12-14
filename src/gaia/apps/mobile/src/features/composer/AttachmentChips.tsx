// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from "react";
import { Image as NativeImage, View } from "react-native";

import { isolate } from "@webui/i18n/registry";
import { middleTruncate } from "@webui/utils/format";

import { useT } from "@/i18n/useT";
import { UndoBar, useUndo } from "@/features/undo";
import { useCompactHeight } from "@/platform/layout";
import {
  AnimatedRow,
  AnimatedRows,
  Button,
  Icon,
  IconButton,
  ProgressLine,
  Row,
  Stack,
  Text,
  useTheme,
} from "@/ui";
import { FileText, X } from "@/ui/icons";

import type { Attachment, Attachments } from "./useAttachments";

const COMPACT_ROWS = 2;

/** One chip per attached file, with its upload state and a remove button. A short screen shows two, failed ones first, and folds the rest behind a button. */
export function AttachmentChips({ attachments, seedRemove }: { attachments: Attachments; seedRemove?: string }) {
  const t = useT();
  const noop = useCallback(() => Promise.resolve(), []);
  const { restore } = attachments;
  const put = useCallback((r: { item: Attachment; index: number }) => restore(r.item, r.index), [restore]);
  // The removal is applied at once, so a removed file is never sent; Undo puts it back where it was.
  const undo = useUndo<{ item: Attachment; index: number }>({ commit: noop, onUndo: put });
  const remove = (a: Attachment) => {
    const index = attachments.items.findIndex((i) => i.id === a.id);
    attachments.remove(a.id);
    undo.defer({ item: a, index }, t("mobileApp.undo.attachmentRemoved", { name: isolate(a.name, "ltr") }));
  };
  // Developer gallery: removes this attachment once on mount, so the Undo bar shows without a tap.
  const seeded = useRef(false);
  useEffect(() => {
    const a = attachments.items.find((i) => i.id === seedRemove);
    if (!a || seeded.current) return;
    seeded.current = true;
    remove(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <ChipList attachments={attachments} onRemove={remove} />
      <UndoBar undo={undo} testID="attachment-undo-bar" />
    </>
  );
}

function ChipList({ attachments, onRemove }: { attachments: Attachments; onRemove: (a: Attachment) => void }) {
  const t = useT();
  const { colors, radius, space } = useTheme();
  const compact = useCompactHeight();
  // Expanded for the list it was opened on: removing or sending an attachment folds it again.
  const [expandedAt, setExpandedAt] = useState<string | null>(null);
  const count = attachments.items.length;
  const listKey = attachments.items.map((a) => a.id).join("|");
  const expanded = expandedAt === listKey;
  if (count === 0) return null;
  const folded = compact && !expanded && count > COMPACT_ROWS;
  const items = folded
    ? [...attachments.items.filter((a) => a.status === "failed"), ...attachments.items.filter((a) => a.status !== "failed")].slice(0, COMPACT_ROWS)
    : attachments.items;
  const hidden = count - items.length;
  return (
    <View accessibilityRole="list" accessibilityLabel={t("composer.attached")}>
      <Stack gap="xs" testID="composer-attachments">
        <AnimatedRows style={{ gap: space.xs }}>
        {items.map((a) => (
          <AnimatedRow key={a.id}>
          <View
            style={{
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor:
                a.status === "failed" ? colors.danger : colors.borderLight,
              backgroundColor: colors.bgCard,
              paddingStart: 8,
            }}
          >
            <Row gap="sm" justify="between">
              <Row gap="sm" flex={1}>
                {a.isImage ? (
                  <NativeImage
                    source={{ uri: a.uri }}
                    style={{ width: 24, height: 24, borderRadius: radius.sm }}
                    accessibilityIgnoresInvertColors
                  />
                ) : (
                  <Icon icon={FileText} size="sm" tone="secondary" />
                )}
                <View style={{ flex: 1 }}>
                  <Text role="label" numberOfLines={1} compact glossInline dir="ltr">
                    {middleTruncate(a.name)}
                  </Text>
                  {a.status === "uploading" && a.progress !== undefined ? (
                    <Stack gap="xs">
                      <Text role="caption" tone="secondary" glossInline>
                        {t.bare("composer.uploadingPercent", {
                          percent: isolate(String(a.progress), "ltr"),
                        })}
                      </Text>
                      <ProgressLine value={a.progress / 100} />
                    </Stack>
                  ) : a.status === "uploading" ? (
                    <Text role="caption" tone="secondary" glossInline>
                      {t.bare("composer.uploading")}
                    </Text>
                  ) : a.status === "failed" ? (
                    <Text
                      role="caption"
                      tone="danger"
                      glossInline
                      accessibilityRole="alert"
                    >
                      {a.error}
                    </Text>
                  ) : a.isMedia ? (
                    <Text role="caption" tone="secondary" glossInline>
                      {t.bare("composer.mediaReady")}
                    </Text>
                  ) : null}
                </View>
              </Row>
              <IconButton
                icon={X}
                size="sm"
                label={t("composer.remove", { name: a.name })}
                onPress={() => onRemove(a)}
              />
            </Row>
          </View>
          </AnimatedRow>
        ))}
        </AnimatedRows>
        {hidden > 0 ? (
          <Button
            variant="secondary"
            size="sm"
            label={t("mobileApp.composer.moreAttachments", { n: hidden })}
            onPress={() => setExpandedAt(listKey)}
            testID="composer-attachments-more"
          />
        ) : null}
      </Stack>
    </View>
  );
}
