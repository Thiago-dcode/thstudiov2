import * as readline from 'readline';
import Logger from '@repo/logging/utils/console';
import {
  APP_SECRET_ENV,
  DESTRUCTIVE_PASSWORD_ENV,
  verifyAppSecret,
  verifyDestructivePassword,
} from '../scripts/utils/destructive-password';

// Interactive prompts shared by dbcli and opscli (exported through `@repo/database/cli`).

/** Requires the user to type the exact word "continue" — no accidental yes/y/enter. */
export async function confirmAction(message: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(`${message} Type "continue" to proceed: `, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase() === 'continue');
    });
  });
}

/** Prompt for a password without echoing characters to the terminal. */
export async function askPassword(message: string): Promise<string> {
  if (!process.stdin.isTTY) {
    Logger.error(
      '❌ No interactive TTY — cannot prompt for password. Re-run via dbcli-prod.sh / opscli-prod.sh from a real terminal (those scripts allocate -it).',
    );
    process.exit(1);
  }

  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(`${message}: `);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let password = '';
    let inBracketedPaste = false;

    const finish = () => {
      stdin.setRawMode(false);
      stdin.removeListener('data', onData);
      stdin.pause();
      stdout.write('\n');
      resolve(password);
    };

    const onData = (chunk: string) => {
      // Pastes often arrive as one multi-char chunk (sometimes wrapped in
      // bracketed-paste markers). Walk byte-by-byte so typing and paste both work.
      for (let i = 0; i < chunk.length; i++) {
        if (chunk.startsWith('\u001b[200~', i)) {
          inBracketedPaste = true;
          i += 5; // loop +1 → skip full "\x1b[200~"
          continue;
        }
        if (chunk.startsWith('\u001b[201~', i)) {
          inBracketedPaste = false;
          i += 5;
          continue;
        }

        const char = chunk[i]!;
        switch (char) {
          case '\n':
          case '\r':
          case '\u0004':
            finish();
            return;
          case '\u0003':
            stdin.setRawMode(false);
            stdin.removeListener('data', onData);
            stdout.write('\n');
            process.exit(1);
            break;
          case '\u007f':
          case '\b':
            if (password.length > 0) {
              password = password.slice(0, -1);
              stdout.write('\b \b');
            }
            break;
          default:
            // Drop other escape sequences (arrows, etc.) outside of a paste.
            if (!inBracketedPaste && char === '\u001b') {
              while (i + 1 < chunk.length) {
                i += 1;
                const next = chunk[i]!;
                if ((next >= 'A' && next <= 'Z') || (next >= 'a' && next <= 'z') || next === '~') {
                  break;
                }
              }
              break;
            }
            if (char < ' ' && char !== '\t') {
              break;
            }
            password += char;
            stdout.write('*');
            break;
        }
      }
    };
    stdin.on('data', onData);
  });
}

/**
 * Prompts for the destructive-action password and validates it, returning the
 * plaintext so it can be forwarded to sub-scripts (clean:s3, clean:stripe), which
 * re-validate it themselves rather than trusting the CLI's check.
 */
export async function promptDestructivePassword(): Promise<string> {
  if (!process.env[DESTRUCTIVE_PASSWORD_ENV]) {
    Logger.error(
      `❌ ${DESTRUCTIVE_PASSWORD_ENV} is not set. Refusing destructive CLI command.`,
    );
    process.exit(1);
  }

  const password = await askPassword('Enter migrate:refresh password');
  if (!password) {
    Logger.error('❌ No password entered');
    process.exit(1);
  }
  if (!verifyDestructivePassword(password)) {
    Logger.error('❌ Invalid password');
    process.exit(1);
  }
  return password;
}

/** Prompts for the `APP_SECRET` password and validates it, returning the plaintext for the script to re-check. */
export async function promptAppSecret(): Promise<string> {
  if (!process.env[APP_SECRET_ENV]) {
    Logger.error(`❌ ${APP_SECRET_ENV} is not set. Refusing restore.`);
    process.exit(1);
  }

  const password = await askPassword(`Enter ${APP_SECRET_ENV} password`);
  if (!password || !verifyAppSecret(password)) {
    Logger.error('❌ Invalid password');
    process.exit(1);
  }
  return password;
}
