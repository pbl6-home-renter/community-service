import 'reflect-metadata';
import 'tsconfig-paths/register';
import { NestFactory } from '@nestjs/core';
import { ChatUserLockBackfillModule } from './chat-user-lock-backfill.module';
import { ChatUserLockBackfillCommandHandler } from '../../application/commands/chat-user-lock-backfill/chat-user-lock-backfill.command.handler';
async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(
    ChatUserLockBackfillModule,
  );
  try {
    const count = await app.get(ChatUserLockBackfillCommandHandler).execute();
    process.stdout.write(`Initialized ${count} chat user lock states.\n`);
  } finally {
    await app.close();
  }
}
void main().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
