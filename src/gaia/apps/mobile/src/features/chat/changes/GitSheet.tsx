// Copyright(C) 2026 Advanced Micro Devices, Inc. All rights reserved.
// SPDX-License-Identifier: MIT

import { useRef, useState, type ComponentRef } from "react";
import type { TextInput } from "react-native";

import type { GitRepo } from "@/api/client.types";
import { useT } from "@/i18n/useT";
import { Button, Notice, Row, Sheet, Stack, Text, TextField, useSheetDraft, type SheetCloseReason } from "@/ui";
import { isolate } from "@webui/i18n/registry";

import { useTypeFirst } from "@/features/states/useTypeFirst";
import { failureNoticeProps } from "../header/failureText";

export type GitKind = "commit" | "pr";

export function repoName(root: string): string {
  const parts = root.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? root;
}

interface GitSheetProps {
  kind: GitKind;
  repo: GitRepo;
  onClose: () => void;
  /** Runs git on the PC; called only from the sheet's own button. Resolves to the line to show afterward. */
  onRun: (fields: { title: string; body: string }) => Promise<string>;
  onDone: (text: string) => void;
}

/** The message drafted from the chat's turns, editable. Nothing runs until the button is pressed, in any permission mode. */
export function GitSheet({
  kind,
  repo,
  onClose,
  onRun,
  onDone,
}: GitSheetProps) {
  const t = useT();
  const draftKey = `git:${kind}:${repo.root}`;
  const [title, setTitle, clearTitle] = useSheetDraft(`${draftKey}:title`, repo.draft.title);
  const [body, setBody, clearBody] = useSheetDraft(`${draftKey}:body`, repo.draft.body);
  const [running, setRunning] = useState(false);
  const typeFirst = useTypeFirst(title);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const [error, setError] = useState<{ message: string; detail?: string } | null>(null);
  const commit = kind === "commit";
  const where = commit ? repo.root : repo.remote;
  const files = commit && !repo.status_unchecked ? repo.uncommitted : repo.files;

  const clearDraft = () => {
    clearTitle();
    clearBody();
  };
  // A blur-close keeps the message; the user's own close drops it.
  const close = (reason?: SheetCloseReason) => {
    if (reason !== "blur") clearDraft();
    onClose();
  };

  const run = async () => {
    if (!title.trim()) {
      typeFirst.flag();
      titleField.current?.focus();
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const line = await onRun({ title, body });
      clearDraft();
      onDone(line);
    } catch (err) {
      setError(failureNoticeProps(err, t, { withReason: 'mobileApp.chg.gitFailed', noReason: 'mobileApp.chg.gitFailedShort' }));
      setRunning(false);
    }
  };

  return (
    <Sheet
      open
      onClose={close}
      dismissible={!running}
      title={t(
        commit
          ? "mobileApp.changes.git.commitTitle"
          : "mobileApp.changes.git.prTitle",
      )}
      footer={
        <Stack paddingX="lg" paddingY="md">
          <Row gap="sm" stack>
            <Button
              label={t("mobileApp.changes.cancel")}
              variant="secondary"
              disabled={running}
              onPress={() => close()}
              testID="git-sheet-cancel"
            />
            <Button
              label={
                running
                  ? t("mobileApp.changes.git.working")
                  : commit
                    ? t.plural("mobileApp.changes.git.commitGo", files.length)
                    : t("mobileApp.changes.git.prGo")
              }
              variant="primary"
              busy={running}
              disabled={running}
              onPress={() => void run()}
              testID="git-sheet-run"
            />
          </Row>
        </Stack>
      }
    >
      <Stack gap="md" paddingX="lg" paddingY="md">
        <Text role="caption" tone="secondary" dir="auto">
          {commit
            ? t("mobileApp.changes.git.commitNote", {
                branch: isolate(repo.branch, "ltr"),
              })
            : t("mobileApp.changes.git.prNote", {
                branch: isolate(repo.branch, "ltr"),
              })}
        </Text>
        {where ? (
          <Text role="caption" tone="muted" dir="ltr" align="ltr" testID="git-sheet-root">
            {where}
          </Text>
        ) : null}
        <TextField
          label={t(
            commit
              ? "mobileApp.changes.git.summary"
              : "mobileApp.changes.git.prTitleField",
          )}
          value={title}
          onChangeText={setTitle}
          disabled={running}
          inputRef={titleField}
          error={typeFirst.error}
          errorTone={typeFirst.tone}
          testID="git-sheet-title"
        />
        <TextField
          label={t(
            commit
              ? "mobileApp.changes.git.details"
              : "mobileApp.changes.git.prBodyField",
          )}
          value={body}
          onChangeText={setBody}
          multiline
          maxLines={8}
          disabled={running}
          testID="git-sheet-body"
        />
        <Text role="caption" tone="muted" dir="auto">
          {t.plural("mobileApp.changes.git.files", files.length)}
        </Text>
        <Text role="caption" tone="muted" dir="ltr" align="ltr" testID="git-sheet-files">
          {files.join(", ")}
        </Text>
        {commit && repo.ignored.length > 0 ? (
          <Text role="caption" tone="muted" dir="auto">
            {t.plural("mobileApp.changes.git.ignored", repo.ignored.length)}
          </Text>
        ) : null}
        {commit && repo.ignored.length > 0 ? (
          <Text role="caption" tone="muted" dir="ltr" align="ltr" testID="git-sheet-ignored">
            {repo.ignored.join(", ")}
          </Text>
        ) : null}
        {error ? (
          <Notice tone="danger" message={error.message} detail={error.detail} testID="git-sheet-error" />
        ) : null}
      </Stack>
    </Sheet>
  );
}
