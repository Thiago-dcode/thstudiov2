'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

type ShareData = {
    title?: string
    text?: string
    url: string
}

type ShareStatus = 'idle' | 'shared' | 'copied'

export type ShareMethod = 'native' | 'copy'

export const useShare = (options?: {
    fallbackCopy?: boolean
    /** Called only after a share actually happened: the native sheet completed or the copy landed. */
    onShared?: (method: ShareMethod) => void
}) => {
    const [status, setStatus] = useState<ShareStatus>('idle')
    const [supported] = useState(
        () => typeof navigator !== 'undefined' && !!navigator.share && !!navigator.canShare,
    )
    // A ref, so a new callback identity doesn't recreate `share`. Synced after render (never during
    // it); a share only happens on a later user action, so the ref is always current by then.
    const onShared = options?.onShared
    const onSharedRef = useRef(onShared)
    useEffect(() => {
        onSharedRef.current = onShared
    }, [onShared])

    const resetAfterDelay = useCallback(() => {
        setTimeout(() => setStatus('idle'), 2000)
    }, [])

    const share = useCallback(async (data: ShareData) => {
        if (navigator.share && navigator.canShare?.({ url: data.url })) {
            try {
                await navigator.share(data)
                setStatus('shared')
                resetAfterDelay()
                onSharedRef.current?.('native')
            } catch {
                // User dismissed the dialog or share failed
            }
            return
        }

        if (options?.fallbackCopy) {
            await navigator.clipboard.writeText(data.url)
            setStatus('copied')
            resetAfterDelay()
            onSharedRef.current?.('copy')
        }
    }, [options?.fallbackCopy, resetAfterDelay])

    return { share, status, active: status !== 'idle', supported } as const
}
