import * as bcrypt from 'bcrypt';
import { createHash } from 'node:crypto';


export const hash = async (password: string, salt = 10) => {
    return await bcrypt.hash(password, salt);
}

export const compare = async (password: string, hash: string) => {
    return await bcrypt.compare(password, hash);
}

export const createBufferFingerPrint = (buffer: Buffer): string => {
  return createHash('sha256')
    .update(buffer)
    .digest('hex');
};

