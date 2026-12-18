import Logger from "@repo/logging/utils/console";
import { EmailDriverOptions, MailConfig } from "../types";
import { EmailDriver } from "./email-driver";
import nodemailer, { type Transporter } from "nodemailer";
    export class NodemailerEmailDriver extends EmailDriver {
        private transporter: Transporter;
        constructor(config: MailConfig) {
            super(config);
            
            this.transporter = nodemailer.createTransport({
                host: this.config.host,
                port: this.config.port,
                secure: false, // true for 465, false for other ports
                auth: {
                  user: this.config.username,
                  pass: this.config.password,
                },
              });
        }
        public async sendEmail({from,to,subject,text,html,cc,replyTo,headers}: EmailDriverOptions) {

          try {
            Logger.info(from,to,subject);
            return await this.transporter.sendMail({
                from,
                to,
                subject,
                text,
                html,
                cc,
                replyTo,
                headers,
              });
          } catch (error) {
            Logger.error(error);
            throw error;
          }
        
        }

        public async sendBatch(_options: EmailDriverOptions[]): Promise<any> {
          throw new Error("NodemailerEmailDriver: sendBatch is not implemented.");
        }
}







