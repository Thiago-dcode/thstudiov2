"use client";

import { MAX_MEDIA_UPLOAD_FILES } from "@repo/common-lib/constants/limits";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useSession } from "@/lib/providers/session.provider";
import { useMedia } from "@/modules/media/providers/media.provider";
import { useSubscribeToUserNotification } from "@/modules/user-notifications/hooks/useSubscribeToUserNotification";
import usersClientService from "@/modules/users/users.client.service";

/** A burst of notifications becomes one read. Also keeps the reads well under the API's limit. */
const REFRESH_DEBOUNCE_MS = 2000;

type ServerRead = {
  /** Media the server was still processing. */
  processing: number[];
  /** This tab's created media at the moment the read was sent: the answer covers these. */
  covered: Set<number>;
};

/**
 * How many more files the user may upload: `MAX_MEDIA_UPLOAD_FILES` minus everything still in
 * flight, so submitting one full batch does not make room for another.
 *
 * The server is asked what it is still processing whenever the upload dialog opens, and again as
 * things change while it stays open. It is not tallied in the browser: a folder delete sends no
 * notification and a dropped socket loses them, which would leave slots taken for good. This tab
 * only adds what the answer cannot know yet: files not sent, or created after the read.
 */
export function useUploadSlots() {
  const { session } = useSession();
  const userId = session?.id;
  const { mediaCreatesInProgress } = useMedia();

  const createdIds = mediaCreatesInProgress.flatMap((upload) =>
    upload.id ? [upload.id] : [],
  );
  /** Not on the server yet: waiting its turn, or its bytes are still going to S3. */
  const sending = mediaCreatesInProgress.length - createdIds.length;
  const createdIdsRef = useRef(createdIds);
  createdIdsRef.current = createdIds;

  const [isOpen, setIsOpen] = useState(false);
  const [read, setRead] = useState<ServerRead | null>(null);
  /** Bumped by every media notification, to read again. */
  const [changes, setChanges] = useState(0);
  const latestRequest = useRef(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    latestRequest.current += 1;
    const request = latestRequest.current;
    const covered = new Set(createdIdsRef.current);
    const response = await usersClientService.getProcessingMedia(userId);
    // An older answer arriving late must not replace a newer one. A failed read changes nothing.
    if (request !== latestRequest.current || !response.data) return;
    setRead({ processing: response.data.map((media) => media.id), covered });
  }, [userId]);

  /** Call when the upload dialog opens or closes. */
  const onUploadDialogOpenChange = useCallback(
    (open: boolean) => {
      setIsOpen(open);
      if (open) void refresh();
    },
    [refresh],
  );

  const createdKey = createdIds.join();
  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => void refresh(), REFRESH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [isOpen, changes, createdKey, refresh]);

  const changed = () => setChanges((count) => count + 1);
  useSubscribeToUserNotification({
    callbackId: `upload-slots-${useId()}`,
    createUpdateMediaCallback: changed,
    onDeleteMediaCallback: changed,
  });

  const processing = new Set(read?.processing);
  for (const id of createdIds) {
    if (!read?.covered.has(id)) processing.add(id);
  }

  return {
    slots: Math.max(0, MAX_MEDIA_UPLOAD_FILES - sending - processing.size),
    onUploadDialogOpenChange,
  };
}
