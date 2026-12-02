import 'reflect-metadata';
import assert from 'node:assert/strict';
import { RequestMethod } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CqrsModule } from '@nestjs/cqrs';
import { Reflector } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ChatContactModule } from 'modules/chat-contact/chat-contact.module';
import { CHAT_CONTACT_QUERY } from 'modules/chat-contact/application/ports/chat-contact-query.port';
import { ServiceTokenGuard } from 'shared/presentation/guards/service-token.guard';
import { JwtAuthGuard } from 'shared/presentation/guards/jwt-auth.guard';
import { ApiConfigService } from 'shared/infrastructure/config/api-config.service';
import { AccessTokenVerifier } from 'shared/infrastructure/security/access-token-verifier.service';
import { ResponseTransformInterceptor } from 'shared/presentation/http/interceptors/response-transform.interceptor';
import { LoggingExceptionFilter } from 'shared/presentation/http/filters/error-handling-exception.filter';
import { generateUuid } from 'shared/domain/value-objects/uuid.vo';

async function main() {
  const caller = generateUuid(),
    ids = Array.from({ length: 150 }, () => generateUuid());
  let reads = 0;
  const mod = await Test.createTestingModule({
    imports: [CqrsModule.forRoot(), ChatContactModule],
  })
    .overrideProvider(CHAT_CONTACT_QUERY)
    .useValue({
      findRelatedUserIds: async (userId: string) => {
        reads++;
        assert.equal(userId, caller);
        return ids;
      },
    })
    .compile();
  const app = mod.createNestApplication<NestExpressApplication>({
    logger: false,
  });
  const reflector = new Reflector();
  app.useGlobalGuards(
    new ServiceTokenGuard(reflector, {
      auth: { serviceToken: 'contacts-test-service-token' },
    } as ApiConfigService),
    new JwtAuthGuard(reflector, {
      verify: async () => {
        throw new Error('Internal contacts must not verify JWT');
      },
    } as unknown as AccessTokenVerifier),
  );
  app.useGlobalInterceptors(new ResponseTransformInterceptor(reflector));
  app.useGlobalFilters(new LoggingExceptionFilter());
  app.setGlobalPrefix('api/v1', {
    exclude: [{ path: 'internal/(.*)', method: RequestMethod.ALL }],
  });
  try {
    await app.listen(0, '127.0.0.1');
    const base = `${await app.getUrl()}/internal/chat-contacts/users`;
    for (const headers of [
      {},
      { 'x-service-token': 'wrong' },
      { authorization: 'Bearer caller-jwt' },
    ] as Record<string, string>[]) {
      const denied = await fetch(`${base}/${caller}`, { headers });
      assert.equal(denied.status, 401);
      assert.deepEqual(await denied.json(), {
        statusCode: 401,
        code: 'UNAUTHORIZED',
      });
    }
    assert.equal(reads, 0);
    const headers = { 'x-service-token': 'contacts-test-service-token' };
    assert.equal((await fetch(`${base}/invalid`, { headers })).status, 400);
    assert.equal(reads, 0);
    const response = await fetch(`${base}/${caller}`, { headers });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      statusCode: 200,
      code: 'CHAT_CONTACT_IDS_FETCHED',
      data: ids,
    });
    assert.equal(reads, 1);
    process.stdout.write(
      'Internal contacts HTTP passed: service auth, UUID validation, full IDs, CQRS module wiring\n',
    );
  } finally {
    await app.close();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
