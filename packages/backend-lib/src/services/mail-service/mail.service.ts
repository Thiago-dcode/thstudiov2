import { JOB_SEND_MAIL, JOB_SEND_BATCH_EMAIL } from "@repo/common-lib/constants/queues";
import { EmailDriver } from "./email-drivers/email-driver";
import { Content, EmailDriverOptions, Envelop } from "./types";
import { mailQueue } from "@repo/messaging/queues";
import type { EnqueueOptions, JobProducer } from "@repo/messaging/services/message-service";
import type { LogConfig } from "@repo/logging/services/log-service";

/** Options of a mail job. `removeOnFail` was the queue-wide default (5000) the raw `Queue` supplied. */
const DEFAULT_MAIL_JOB_OPTIONS: Omit<EnqueueOptions, 'trace'> = {
    priority: 10,
    removeOnComplete: true,
    removeOnFail: 5000,
    attempts: 3,
    backoff: { type: 'exponential', delayMs: 1000 },
};

export class MailService {

    constructor(
        protected readonly emailDriver: EmailDriver,
        protected readonly producer?: JobProducer,
    ) { }

    public async send(mailable: Mailable): Promise<any> {
        const { from, to, subject, cc, replyTo } = await mailable.envelope();
        const { text, html, headers } = await mailable.content();
        if (!this.hasContent({ text, html })) {
            return null;
        }
        return await this.emailDriver.sendEmail({ from, to, subject, text, html, cc, replyTo, headers });
    }

    public async sendRaw(options: EmailDriverOptions): Promise<any> {
        return await this.emailDriver.sendEmail(options);
    }

    public async sendBatch(mailables: Mailable[]): Promise<any> {
        const payloads = await Promise.all(
            mailables.map(async (mailable) => {
                const { from, to, subject, cc, replyTo } = await mailable.envelope();
                const { text, html, headers } = await mailable.content();
                if (!this.hasContent({ text, html })) {
                    return null;
                }
                return { from, to, subject, text, html, cc, replyTo, headers } as EmailDriverOptions;
            }),
        );

        const sendablePayloads = payloads.filter((payload): payload is EmailDriverOptions => payload !== null);
        if (sendablePayloads.length === 0) {
            return null;
        }

        return await this.emailDriver.sendBatch(sendablePayloads);
    }

    public async sendBatchRaw(options: EmailDriverOptions[]): Promise<any> {
        return await this.emailDriver.sendBatch(options);
    }

    /**
     * Queues the mailable for async delivery through the message service.
     * Requires a `JobProducer` passed in the constructor. `log` is the caller's log config: the
     * job carries its trace id.
     */
    public async sendAsync(mailable: Mailable, jobOptions?: Omit<EnqueueOptions, 'trace'>, log: Partial<LogConfig> = {}): Promise<any> {
        if (!this.producer) {
            throw new Error('MailService: a producer is required for sendAsync. Pass it in the constructor.');
        }

        const { from, to, subject, cc, replyTo } = await mailable.envelope();
        const { text, html, headers } = await mailable.content();
        if (!this.hasContent({ text, html })) {
            return null;
        }

        const payload: EmailDriverOptions = { from, to, subject, text, html, cc, replyTo, headers };

        return await this.producer.enqueue(mailQueue, JOB_SEND_MAIL, payload, {
            ...DEFAULT_MAIL_JOB_OPTIONS,
            jobId: `mail-${Date.now()}`,
            ...jobOptions,
            trace: log,
        });
    }

    /**
     * Queues a batch of mailables for async delivery through the message service.
     * Requires a `JobProducer` passed in the constructor. `log` is the caller's log config: the
     * job carries its trace id.
     */
    public async sendBatchAsync(mailables: Mailable[], jobOptions?: Omit<EnqueueOptions, 'trace'>, log: Partial<LogConfig> = {}): Promise<any> {
        if (!this.producer) {
            throw new Error('MailService: a producer is required for sendBatchAsync. Pass it in the constructor.');
        }

        const payloads = await Promise.all(
            mailables.map(async (mailable) => {
                const { from, to, subject, cc, replyTo } = await mailable.envelope();
                const { text, html, headers } = await mailable.content();
                if (!this.hasContent({ text, html })) {
                    return null;
                }
                return { from, to, subject, text, html, cc, replyTo, headers } as EmailDriverOptions;
            }),
        );

        const sendablePayloads = payloads.filter((payload): payload is EmailDriverOptions => payload !== null);
        if (sendablePayloads.length === 0) {
            return null;
        }

        return await this.producer.enqueue(mailQueue, JOB_SEND_BATCH_EMAIL, sendablePayloads, {
            ...DEFAULT_MAIL_JOB_OPTIONS,
            jobId: `batch-mail-${Date.now()}`,
            ...jobOptions,
            trace: log,
        });
    }

    private hasContent({ text, html }: Content): boolean {
        return Boolean(text || html);
    }
}

export abstract class Mailable {
    public abstract envelope(): Promise<Envelop>;
    public abstract content(): Promise<Content>;
}