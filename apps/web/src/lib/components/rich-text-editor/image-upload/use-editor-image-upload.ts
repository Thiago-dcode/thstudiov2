"use client";

import {
  ALLOWED_EDITOR_IMAGE_FILE_TYPES,
  EDITOR_IMAGE_MAX_BYTES,
  EDITOR_IMAGE_MAX_MB,
  MAX_JOURNAL_IMAGES,
} from "@repo/common-lib/constants/limits";
import type { CreateEditorAssetUploadUrlInput } from "@repo/common-lib/types/editor-asset";
import { collectTiptapImageNodes } from "@repo/common-lib/utils/tiptap-assets";
import { toast } from "@repo/ui/sonner";
import FileHandler from "@tiptap/extension-file-handler";
import type { Transaction } from "@tiptap/pm/state";
import { NodeSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import journalAssetsClientService from "@/modules/journal-assets/journal-assets.client.service";
import { uploadFileToStorage } from "@/modules/media/api/storage-upload.client";

export const MAX_CONCURRENT_IMAGE_UPLOADS = 3;

export type ImageUploadStatus =
  | "queued"
  | "uploading"
  | "processing"
  | "failed";

export type ImageUploadItem = {
  id: string;
  name: string;
  status: ImageUploadStatus;
  percent: number;
  message?: string;
  /** A failed upload can be retried; a rejected file (type, size) cannot. */
  retryable?: boolean;
};

/** `pos` is kept in step with every document change (see `bindEditor`), so it stays where requested. */
type Job = { id: string; file: File; pos: number | null };

/**
 * Image upload flow for the journal editor: presign, PUT to storage, confirm (the API
 * compresses and moderates inside the request), then insert the node. Nothing enters the
 * document until the API has approved the image, so saved JSON never holds placeholders.
 * `journalId: null` (unsaved journal) or `disabled` makes every entry point inert.
 */
export const useEditorImageUpload = ({
  journalId,
  disabled = false,
}: {
  journalId: number | null;
  disabled?: boolean;
}) => {
  const t = useTranslations("richTextEditor.image");
  const [items, setItems] = useState<ImageUploadItem[]>([]);
  const editorRef = useRef<Editor | null>(null);
  const filesRef = useRef(new Map<string, Job>());
  const queueRef = useRef<Job[]>([]);
  const runningRef = useRef(0);
  const mountedRef = useRef(true);
  const counterRef = useRef(0);
  const pickerRef = useRef<HTMLInputElement | null>(null);
  const itemsRef = useRef<ImageUploadItem[]>([]);
  itemsRef.current = items;
  const unbindRef = useRef<(() => void) | null>(null);

  const disabledReason = journalId === null ? t("saveFirst") : null;
  const canAdd = journalId !== null && !disabled;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const patch = useCallback((id: string, next: Partial<ImageUploadItem>) => {
    if (!mountedRef.current) return;
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...next } : item)),
    );
  }, []);

  const remove = useCallback((id: string) => {
    filesRef.current.delete(id);
    if (!mountedRef.current) return;
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const fail = useCallback(
    (id: string, name: string, message: string) => {
      patch(id, { status: "failed", message, retryable: true });
      toast.error(t("failed", { name, message }));
    },
    [patch, t],
  );

  const insertImage = useCallback(
    (
      attrs: {
        asset_id: string;
        src: string;
        width: number | null;
        height: number | null;
      },
      pos: number | null,
    ): boolean => {
      const editor = editorRef.current;
      if (!editor || editor.isDestroyed) return false;
      const { state, view } = editor;
      const node = state.schema.nodes.image?.create(attrs);
      if (!node) return false;
      // The author may be typing while the upload finished: never select the new node or move
      // focus then, or the next keystroke would replace the image. Their caret just maps through
      // the insert. Only an idle editor gets the image selected (which shows its panel).
      const typing = view.hasFocus();
      const { from: caretFrom, to: caretTo } = state.selection;
      const docSize = state.doc.content.size;
      const target = Math.min(pos ?? caretTo, docSize);
      const $pos = state.doc.resolve(target);
      let tr = state.tr;
      let insertedAt: number;
      if ($pos.depth >= 1) {
        const block = $pos.node(1);
        const blockStart = $pos.before(1);
        const blockEnd = $pos.after(1);
        const caretInBlock = caretFrom >= blockStart && caretTo <= blockEnd;
        const replaceEmpty =
          block.isTextblock && block.content.size === 0 && !caretInBlock;
        if (replaceEmpty) {
          insertedAt = blockStart;
          tr = tr.replaceWith(blockStart, blockEnd, node);
        } else {
          insertedAt = blockEnd;
          tr = tr.insert(blockEnd, node);
        }
      } else {
        insertedAt = target;
        tr = tr.insert(target, node);
      }
      if (!typing) {
        tr = tr.setSelection(NodeSelection.create(tr.doc, insertedAt));
      }
      const before = editor.state.doc;
      view.dispatch(tr.scrollIntoView());
      // A plugin (e.g. the text limit) can refuse the transaction: report it, don't assume.
      return editor.state.doc !== before;
    },
    [],
  );

  const run = useCallback(
    async (job: Job) => {
      const { id, file } = job;
      if (journalId === null) return;
      patch(id, { status: "uploading", percent: 0, message: undefined });

      const presign = await journalAssetsClientService.createUploadUrl(
        journalId,
        {
          content_type:
            file.type as CreateEditorAssetUploadUrlInput["content_type"],
          size: file.size,
        },
      );
      if (!presign.ok) {
        fail(id, file.name, presign.message || t("genericError"));
        return;
      }

      const upload = await uploadFileToStorage(
        presign.data.upload_url,
        file,
        (percent) => patch(id, { percent }),
      );
      if (!upload.ok) {
        fail(id, file.name, t("genericError"));
        return;
      }

      patch(id, { status: "processing", percent: 100 });
      const confirmed = await journalAssetsClientService.confirm(journalId, {
        upload_id: presign.data.upload_id,
      });
      if (!confirmed.ok) {
        fail(
          id,
          file.name,
          confirmed.timedOut
            ? t("timeout")
            : confirmed.message || t("genericError"),
        );
        return;
      }

      const inserted = insertImage(
        {
          asset_id: confirmed.data.id,
          src: confirmed.data.url,
          width: confirmed.data.width,
          height: confirmed.data.height,
        },
        job.pos,
      );
      if (!inserted) {
        // Nothing in the text points at the new asset: delete it now rather than leave an
        // orphan row until the next save. Best effort; the save's cleanup is the fallback.
        void journalAssetsClientService
          .remove(journalId, confirmed.data.id)
          .catch(() => undefined);
        fail(id, file.name, t("genericError"));
        return;
      }
      remove(id);
      toast.success(t("uploaded"));
    },
    [journalId, patch, fail, insertImage, remove, t],
  );

  const pump = useCallback(() => {
    while (
      runningRef.current < MAX_CONCURRENT_IMAGE_UPLOADS &&
      queueRef.current.length > 0
    ) {
      const job = queueRef.current.shift();
      if (!job) break;
      runningRef.current += 1;
      void run(job)
        .catch(() => {
          const name = job.file.name;
          fail(job.id, name, t("genericError"));
        })
        .finally(() => {
          runningRef.current -= 1;
          pump();
        });
    }
  }, [run, fail, t]);

  const enqueue = useCallback(
    (job: Job) => {
      queueRef.current.push(job);
      pump();
    },
    [pump],
  );

  /** Images in the body plus uploads still in progress; failed entries hold no image. */
  const countImages = useCallback(() => {
    const editor = editorRef.current;
    const inDocument = editor
      ? collectTiptapImageNodes(editor.getJSON()).length
      : 0;
    const inFlight = Array.from(filesRef.current.keys()).filter(
      (id) =>
        itemsRef.current.find((item) => item.id === id)?.status !== "failed",
    ).length;
    return inDocument + inFlight;
  }, []);

  const addFiles = useCallback(
    (files: File[], pos: number | null): boolean => {
      // Image files are always swallowed, so the browser never navigates to a dropped file.
      if (journalId === null) {
        toast.error(t("saveFirst"));
        return true;
      }
      if (!canAdd) return true;

      const editor = editorRef.current;
      const counted = countImages();
      const capturedPos = pos ?? editor?.state.selection.to ?? null;
      let accepted = 0;

      for (const file of files) {
        const id = `img-${++counterRef.current}`;
        if (!ALLOWED_EDITOR_IMAGE_FILE_TYPES.includes(file.type as never)) {
          const message = t("wrongType", { name: file.name });
          setItems((c) => [
            ...c,
            { id, name: file.name, status: "failed", percent: 0, message },
          ]);
          toast.error(message);
          continue;
        }
        if (file.size > EDITOR_IMAGE_MAX_BYTES) {
          const message = t("tooLarge", {
            name: file.name,
            mb: EDITOR_IMAGE_MAX_MB,
          });
          setItems((c) => [
            ...c,
            { id, name: file.name, status: "failed", percent: 0, message },
          ]);
          toast.error(message);
          continue;
        }
        if (counted + accepted >= MAX_JOURNAL_IMAGES) {
          toast.error(t("limitReached", { max: MAX_JOURNAL_IMAGES }));
          break;
        }
        accepted += 1;
        const job: Job = { id, file, pos: capturedPos };
        filesRef.current.set(id, job);
        setItems((c) => [
          ...c,
          { id, name: file.name, status: "queued", percent: 0 },
        ]);
        enqueue(job);
      }
      return true;
    },
    [journalId, canAdd, enqueue, countImages, t],
  );

  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;

  // Created once: the editor keeps the first extension list it is given. `allowedMimeTypes` is
  // left out on purpose: every dropped or pasted file reaches `addFiles`, which answers a GIF, a
  // PDF or any other type with the "wrong type" toast instead of the browser opening it.
  const extensions = useMemo(
    () => [
      FileHandler.configure({
        onDrop: (_editor, files, pos) => addFilesRef.current(files, pos),
        onPaste: (_editor, files, html) => {
          // A copy from Word or a spreadsheet carries a preview image next to its text: let
          // the text paste. An image copied from a web page has markup with no text.
          const text = html
            ? new DOMParser().parseFromString(html, "text/html").body
                .textContent
            : "";
          if (text?.trim()) return;
          addFilesRef.current(files, null);
        },
      }),
    ],
    [],
  );

  const bindEditor = useCallback((editor: Editor | null) => {
    unbindRef.current?.();
    unbindRef.current = null;
    editorRef.current = editor;
    if (!editor) return;
    // Pending inserts follow the document as the author keeps typing.
    const onTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.docChanged) return;
      for (const job of filesRef.current.values()) {
        if (job.pos !== null) job.pos = transaction.mapping.map(job.pos);
      }
    };
    editor.on("transaction", onTransaction);
    unbindRef.current = () => editor.off("transaction", onTransaction);
  }, []);

  const pickFiles = useCallback(() => {
    if (!canAdd) return;
    if (!pickerRef.current) {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.accept = ALLOWED_EDITOR_IMAGE_FILE_TYPES.join(",");
      input.addEventListener("change", () => {
        addFilesRef.current(Array.from(input.files ?? []), null);
        input.value = "";
      });
      pickerRef.current = input;
    }
    pickerRef.current.click();
  }, [canAdd]);

  const retry = useCallback(
    (id: string) => {
      const job = filesRef.current.get(id);
      if (!job) return;
      // Same cap as a new upload; the entry stays failed so it can be dismissed or retried later.
      if (countImages() >= MAX_JOURNAL_IMAGES) {
        toast.error(t("limitReached", { max: MAX_JOURNAL_IMAGES }));
        return;
      }
      enqueue(job);
      patch(id, { status: "queued", percent: 0, message: undefined });
    },
    [enqueue, patch, countImages, t],
  );

  const dismiss = useCallback(
    (id: string) => {
      queueRef.current = queueRef.current.filter((job) => job.id !== id);
      remove(id);
    },
    [remove],
  );

  /**
   * Deletes the asset of the selected image. 200 removes the node; 409 (the saved journal
   * still uses it) removes the node only and says the file goes on save; any other error
   * keeps the node. Resolves to whether the node was removed.
   */
  const deleteImage = useCallback(
    async (assetId: string): Promise<boolean> => {
      const editor = editorRef.current;
      if (journalId === null || !editor) return false;
      const result = await journalAssetsClientService.remove(
        journalId,
        assetId,
      );
      if (result.status === "error") {
        toast.error(result.message || t("deleteFailed"));
        return false;
      }
      const { selection } = editor.state;
      if (
        selection instanceof NodeSelection &&
        selection.node.type.name === "image" &&
        selection.node.attrs.asset_id === assetId
      ) {
        editor.chain().focus().deleteSelection().run();
      } else {
        editor.commands.focus();
      }
      toast.success(
        result.status === "in_use" ? t("removedFromText") : t("deleted"),
      );
      return true;
    },
    [journalId, t],
  );

  return {
    extensions,
    bindEditor,
    items,
    pickFiles,
    retry,
    dismiss,
    deleteImage,
    canAdd,
    disabledReason,
  };
};

export type EditorImageUpload = ReturnType<typeof useEditorImageUpload>;
