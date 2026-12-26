/**
 * Injection tokens for the message-service ports. Code in `apps/api` asks for a port by token and
 * is typed against the port interface only; `MessagingModule` is the one place that decides which
 * driver answers.
 */
export const JOB_CONSUMER = Symbol('JOB_CONSUMER');
export const JOB_PRODUCER = Symbol('JOB_PRODUCER');
export const QUEUE_INSPECTOR = Symbol('QUEUE_INSPECTOR');
