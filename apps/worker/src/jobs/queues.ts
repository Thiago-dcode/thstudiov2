/**
 * The contract of every queue this worker consumes, declared once in `@repo/messaging/queues` so
 * producers (`JobDispatcher`) and this worker share the exact same queue handles and job maps.
 */
export {
    backupQueue,
    logQueue,
    mediaQueue,
    mediaThumbnailQueue,
    mediaVideoQueue,
    type BackupJobs,
    type LogJobs,
    type MediaProcessingJobs,
} from '@repo/messaging/queues';
