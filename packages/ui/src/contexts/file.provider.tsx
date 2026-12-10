'use client'

import { useState, useContext, createContext, ReactElement, useMemo, useCallback, useRef, useEffect } from "react"
import { MimeTypes } from '@repo/common-lib/types/general'
import { fingerprintFile } from "../lib/file-fingerprint"

/**
 * Structured rather than a ready-made sentence: this package has no i18n, so consumers
 * translate the code themselves (`validation.file.invalidType` / `validation.file.tooLarge`).
 */
export type FileValidationError = {
    code: 'invalid_type' | 'too_large' | 'too_many' | 'total_too_large' | 'duplicate',
    /**
     * For `too_many` and `total_too_large`, the first file that did not fit; for `duplicate`, the
     * file left out.
     */
    fileName: string,
    /** For `too_many`: the provider's `maxFiles`, and the slots that were free at the pick. */
    max?: number,
    remaining?: number,
    /**
     * The cap this file was measured against: per file for `too_large`, for all held files together
     * for `total_too_large`. Carried on the error because
     * the limit can differ per file (video vs image), so the consumer cannot recover it from
     * a single provider-level number when it renders the message.
     */
    limitBytes?: number
}

/** Per-file byte cap, for consumers whose limit depends on what the file is. */
export type MaxFileSizeResolver = (file: File) => number

/**
 * A held file with the SHA-256 of its bytes (see `fingerprintFile`). Absent only where the browser
 * cannot hash (an insecure origin): such a file is held all the same, just never deduplicated.
 */
export type HashedFile = File & { content_hash?: string }

type FilesAddedListener = (files: HashedFile[]) => void

type FileContextProvider = {
    files?: HashedFile[],
    errors?: FileValidationError[],
    /** A pick is being validated and fingerprinted. Every `FileInput` is disabled meanwhile. */
    isLoading: boolean,
    allowedMimeTypes?: MimeTypes[],
    maxFiles?: number,
    maxFileSizeBytes?: number,
    maxFileSizeBytesFor?: MaxFileSizeResolver,
    maxTotalFilesSizeBytes?: number,
    setFiles: (files: FileList | File[]) => void,
    /** Sets the held files exactly, unvalidated: for a consumer that removed some of them. */
    replaceFiles: (files: File[]) => void,
    /**
     * Takes back files the provider accepted but the consumer refuses (e.g. a duplicate only the
     * consumer can see): drops them from `files` and adds a `code` error for each.
     */
    rejectFiles: (files: File[], code: FileValidationError['code']) => void,
    /** See {@link useFilesAdded}. */
    subscribe: (listener: FilesAddedListener) => () => void
}

/** A file this browser can fingerprint gets its hash; one it cannot is kept without it. */
const hashFile = async (file: File): Promise<HashedFile> => {
    try {
        return Object.assign(file, { content_hash: await fingerprintFile(file) })
    } catch {
        return file
    }
}

const FileContext = createContext<FileContextProvider | null>(null)

/** Throws outside a {@link FileInputProvider}: without one, nothing would validate or keep the files. */
export const useInputFile = () => {
    const context = useContext(FileContext)
    if (!context) {
        throw new Error('useInputFile (and FileInput) must be used inside a FileInputProvider')
    }
    return context
};

/**
 * Calls `listener` once with each batch of files the provider accepts, after validation,
 * fingerprinting and deduplication: the files that just joined `files`, never the ones held before.
 */
export const useFilesAdded = (listener: FilesAddedListener) => {
    const { subscribe } = useInputFile()
    const listenerRef = useRef(listener)
    useEffect(() => {
        listenerRef.current = listener
    })
    useEffect(() => subscribe((files) => listenerRef.current(files)), [subscribe])
}

export const FileInputProvider = ({ children, allowedMimeTypes, maxFiles, maxFileSizeBytes, maxFileSizeBytesFor, maxTotalFilesSizeBytes }: {
    children: ReactElement,
    /** The accepted types: becomes the picker's `accept` and rejects anything else. */
    allowedMimeTypes?: MimeTypes[],
    /**
     * Makes the inputs append-style: each pick is added to `files` up to this many, a file already
     * held (same fingerprint) is refused as `duplicate`, the inputs disable themselves once full, and
     * they reset so the same file can be picked again. A consumer that drops a file must say so with
     * `replaceFiles`, or it keeps taking a slot.
     */
    maxFiles?: number,
    /** Rejects anything larger, so oversize files fail at selection instead of after upload. */
    maxFileSizeBytes?: number,
    /**
     * Takes precedence over {@link maxFileSizeBytes} when the cap depends on the file itself.
     * Media uploads need it: a video is allowed to be twenty times an image's size, and one
     * flat number would either reject legitimate video or wave through an enormous PNG.
     */
    maxFileSizeBytesFor?: MaxFileSizeResolver,
    /**
     * Caps the combined size of every held file. A file that would push the total over is left
     * out (`total_too_large`); a smaller one later in the same pick can still fit.
     */
    maxTotalFilesSizeBytes?: number
}) => {
    const [errors, setErrors] = useState<FileValidationError[]>()
    const [files, _setFiles] = useState<HashedFile[]>();
    const [pendingPicks, setPendingPicks] = useState(0)
    // The held files, kept in step with `files` synchronously: a pick that finishes hashing reads
    // them here, so it sees a removal made while it was hashing, or the pick queued before it.
    const heldRef = useRef<HashedFile[] | undefined>(undefined)
    // Picks run one after another, so each counts free slots and duplicates against the last.
    const queueRef = useRef<Promise<void>>(Promise.resolve())
    const listenersRef = useRef(new Set<FilesAddedListener>())

    const commit = useCallback((next: HashedFile[]) => {
        heldRef.current = next
        _setFiles(next)
    }, [])

    const notify = useCallback((added: HashedFile[]) => {
        for (const listener of listenersRef.current) listener(added)
    }, [])

    /**
     * The `candidates` that fit under `maxTotalFilesSizeBytes` on top of `held`, in order. Each one
     * left out is skipped, not the end: a smaller file after it may still fit. The first one left
     * out is reported.
     */
    const fitTotal = useCallback((candidates: HashedFile[], held: HashedFile[], errors: FileValidationError[]) => {
        if (typeof maxTotalFilesSizeBytes !== 'number') return candidates
        let total = held.reduce((sum, file) => sum + file.size, 0)
        const fitting: HashedFile[] = []
        let leftOut: HashedFile | undefined
        for (const file of candidates) {
            if (total + file.size > maxTotalFilesSizeBytes) {
                leftOut ??= file
                continue
            }
            total += file.size
            fitting.push(file)
        }
        if (leftOut) {
            errors.push({ code: 'total_too_large', fileName: leftOut.name, limitBytes: maxTotalFilesSizeBytes })
        }
        return fitting
    }, [maxTotalFilesSizeBytes])

    const processPick = useCallback(async (picked: File[]) => {
        const errors: FileValidationError[] = []
        const valid: File[] = []
        for (const file of picked) {
            if (!allowedMimeTypes?.includes(file.type as MimeTypes)) {
                errors.push({ code: 'invalid_type', fileName: file.name });
                continue;
            }
            const limit = maxFileSizeBytesFor?.(file) ?? maxFileSizeBytes;
            if (typeof limit === 'number' && file.size > limit) {
                errors.push({ code: 'too_large', fileName: file.name, limitBytes: limit });
                continue;
            }
            valid.push(file)
        }

        // One at a time: each file is read whole into memory to be hashed, and a pick can be twenty videos.
        const hashed: HashedFile[] = []
        for (const file of valid) hashed.push(await hashFile(file))

        if (typeof maxFiles === 'number') {
            const held = heldRef.current ?? []
            const seen = new Set(held.flatMap((file) => file.content_hash ? [file.content_hash] : []))
            const unique: HashedFile[] = []
            for (const file of hashed) {
                if (file.content_hash && seen.has(file.content_hash)) {
                    errors.push({ code: 'duplicate', fileName: file.name })
                    continue
                }
                if (file.content_hash) seen.add(file.content_hash)
                unique.push(file)
            }
            const remaining = Math.max(0, maxFiles - held.length)
            // Size first, so a file left out for size does not take one of the free slots.
            const fitting = fitTotal(unique, held, errors)
            const leftOut = fitting[remaining]
            if (leftOut) {
                errors.unshift({ code: 'too_many', fileName: leftOut.name, max: maxFiles, remaining })
            }
            setErrors(errors)
            const added = fitting.slice(0, remaining)
            if (added.length) {
                commit([...held, ...added])
                notify(added)
            }
            return
        }

        // A pick replaces the held files, so its total starts from nothing.
        const kept = fitTotal(hashed, [], errors)
        setErrors(errors)
        // A pick replaces the held files, keeping the good ones of a mixed selection: one oversize PNG
        // in a batch of twenty used to throw the other nineteen away too. One with nothing valid (any
        // single-file pick that fails) changes nothing; an empty one clears.
        if (!picked.length || kept.length) {
            commit(kept)
            if (kept.length) notify(kept)
        }
    }, [allowedMimeTypes, maxFiles, maxFileSizeBytes, maxFileSizeBytesFor, fitTotal, commit, notify])

    const setFiles = useCallback((picked: FileList | File[]) => {
        const list = Array.from(picked)
        setPendingPicks((count) => count + 1)
        queueRef.current = queueRef.current
            .then(() => processPick(list))
            // Hashing failures are handled per file; nothing else here is expected to throw, and a
            // rejection must not stop the picks queued after this one.
            .catch(() => undefined)
            .finally(() => setPendingPicks((count) => count - 1))
    }, [processPick])

    const replaceFiles = useCallback((next: File[]) => {
        const current = heldRef.current ?? []
        // Same files: keep the same list, so effects watching `files` do not run again.
        const unchanged = current.length === next.length && current.every((file, i) => file === next[i])
        if (!unchanged) commit(next)
    }, [commit])

    const rejectFiles = useCallback((rejected: File[], code: FileValidationError['code']) => {
        if (!rejected.length) return
        const out = new Set<File>(rejected)
        commit((heldRef.current ?? []).filter((file) => !out.has(file)))
        // Appended: called from a `useFilesAdded` listener, right after the pick set its own errors.
        setErrors((prev) => [...(prev ?? []), ...rejected.map((file) => ({ code, fileName: file.name }))])
    }, [commit])

    const subscribe = useCallback((listener: FilesAddedListener) => {
        listenersRef.current.add(listener)
        return () => {
            listenersRef.current.delete(listener)
        }
    }, [])

    const isLoading = pendingPicks > 0

    // Memoize the context value to prevent unnecessary re-renders
    const value = useMemo(() => ({
        files,
        errors,
        isLoading,
        allowedMimeTypes,
        maxFiles,
        maxFileSizeBytes,
        maxFileSizeBytesFor,
        maxTotalFilesSizeBytes,
        setFiles,
        replaceFiles,
        rejectFiles,
        subscribe
    }), [files, errors, isLoading, allowedMimeTypes, maxFiles, maxFileSizeBytes, maxFileSizeBytesFor, maxTotalFilesSizeBytes, setFiles, replaceFiles, rejectFiles, subscribe])


    return (
        <FileContext.Provider value={value}>
            {children}
        </FileContext.Provider>
    )

}
