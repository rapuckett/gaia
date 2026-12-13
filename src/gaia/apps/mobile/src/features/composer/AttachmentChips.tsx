// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useState } from "react";
import { Image as NativeImage, useWindowDimensions, View } from "react-native";

import { isolate } from "@webui/i18n/registry";
import { middleTruncate } from "@webui/utils/format";

import { useT } from "@/i18n/useT";
import {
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

import type { Attachments } from "./useAttachments";

const COMPACT_HEIGHT = 700;
const COMPACT_ROWS = 2;

/** One chip per attached file, with its upload state and a remove button. A short screen shows two, failed ones first, and folds the rest behind a button. */
export function AttachmentChips({ attachments }: { attachments: Attachments }) {
  const t = useT();
  const { colors, radius } = useTheme();
  const compact = useWindowDimensions().height < COMPACT_HEIGHT;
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
        {items.map((a) => (
          <View
            key={a.id}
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
                onPress={() => attachments.remove(a.id)}
              />
            </Row>
          </View>
        ))}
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
