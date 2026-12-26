import type { JobProducer } from "@repo/messaging/services/message-service";
import { MailService } from "./mail.service";
import { NodemailerEmailDriver } from "./email-drivers/nodemailer-email-driver";
import { ResendEmailDriver } from "./email-drivers/resend-email-driver";
import { MailConfig, MailServiceDriver } from "./types";


export class FactoryMailService {
    public static createMailService(type: MailServiceDriver, config: MailConfig, producer?: JobProducer): MailService {
        switch (type) {
            case 'nodemailer':
                return new MailService(new NodemailerEmailDriver(config), producer);
            case 'resend':
                return new MailService(new ResendEmailDriver(config), producer);
            default:
                return new MailService(new NodemailerEmailDriver(config), producer);
        }
    }
}