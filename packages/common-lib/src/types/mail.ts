import { JOB_ERROR_500_MAIL } from '../constants/queues';

export type Error500MailPayload = {
  message: string;
  /** Mail subject. Jobs queued before it existed fall back to `ERROR 500`. */
  subject?: string;
  options?: Record<string, unknown>;
};

export type Error500MailJob = {
  name: typeof JOB_ERROR_500_MAIL;
  payload: Error500MailPayload;
};

export type MailJob = Error500MailJob; // add more variants later

export type Envelop = {
  from: string;
  to: string | string[];
  subject: string;
  cc?: string | string[];
  replyTo?: string;
};

export type Content = {
  text?: string;
  html?: string;
  headers?: Record<string, string>;
};

/** One email as the mail drivers and the `send-mail` / `send-batch-email` jobs carry it. */
export type EmailDriverOptions = {
  from: string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  cc?: string | string[];
  replyTo?: string;
  headers?: Record<string, string>;
};
