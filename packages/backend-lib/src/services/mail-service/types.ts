export type MailConfig= {
    host?: string;
    port?: number;
    username?: string;
    password?: string;
    api_key?:string;
    fromDisplayName?: string;
}
export type MailServiceDriver = 'nodemailer' | 'resend';

export type { Content, EmailDriverOptions, Envelop } from '@repo/common-lib/types/mail';
