import 'reflect-metadata';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { jwtVerify } from 'jose';
import { FirebaseCloudMessagingSender } from 'modules/push-device/infrastructure/delivery/firebase-cloud-messaging.sender';
import { ApiConfigService } from 'shared/infrastructure/config/api-config.service';
import { PushDeliveryFailedError } from 'modules/push-device/application/errors/push-delivery-failed.error';

async function main() {
  // Ephemeral test key; no service account credentials or Google network calls.
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const clientEmail = 'fcm-test@example.invalid';
  const config = {
    fcm: {
      projectId: 'test-project',
      clientEmail,
      privateKey: keys.privateKey
        .export({ type: 'pkcs8', format: 'pem' })
        .toString(),
    },
  } as ApiConfigService;
  const sender = new FirebaseCloudMessagingSender(config);
  let oauthRequests = 0,
    messageRequests = 0;
  let rejectAccessOnce = false,
    rejectOAuth = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      oauthRequests++;
      const form = init!.body as URLSearchParams;
      assert.equal(
        form.get('grant_type'),
        'urn:ietf:params:oauth:grant-type:jwt-bearer',
      );
      const { payload } = await jwtVerify(
        form.get('assertion')!,
        keys.publicKey,
        {
          issuer: clientEmail,
          subject: clientEmail,
          audience: 'https://oauth2.googleapis.com/token',
          algorithms: ['RS256'],
        },
      );
      assert.equal(
        payload.scope,
        'https://www.googleapis.com/auth/firebase.messaging',
      );
      assert.ok(payload.exp! > payload.iat!);
      if (rejectOAuth) return new Response('{}', { status: 403 });
      return Response.json({
        access_token: `ephemeral-access-${oauthRequests}`,
        expires_in: 3600,
      });
    }
    assert.equal(
      url,
      'https://fcm.googleapis.com/v1/projects/test-project/messages:send',
    );
    messageRequests++;
    assert.equal(
      (init!.headers as Record<string, string>).authorization,
      `Bearer ephemeral-access-${oauthRequests}`,
    );
    const { message } = JSON.parse(init!.body as string);
    assert.equal(message.notification, undefined);
    assert.deepEqual(message.android, { priority: 'high' });
    assert.deepEqual(message.data, {
      messageId: 'chat-message',
      conversationId: 'conversation',
      title: 'Sender',
      body: 'Preview',
      parameters: '{"count":2}',
    });
    if (rejectAccessOnce) {
      rejectAccessOnce = false;
      return Response.json(
        { error: { status: 'UNAUTHENTICATED' } },
        { status: 401 },
      );
    }
    return Response.json({ name: 'projects/test-project/messages/test' });
  };
  const message = {
    title: 'Sender',
    body: 'Preview',
    data: {
      messageId: 'chat-message',
      conversationId: 'conversation',
      parameters: { count: 2 },
      absent: null,
    },
  };
  try {
    assert.equal(sender.isEnabled(), true);
    assert.deepEqual(
      await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          sender.send(`device-${i}`, message),
        ),
      ),
      Array(12).fill('sent'),
    );
    assert.equal(
      oauthRequests,
      1,
      'Concurrent sends must share one signed OAuth request',
    );
    assert.equal(messageRequests, 12);
    await sender.send('cached', message);
    assert.equal(oauthRequests, 1, 'Valid access token must be reused');
    rejectAccessOnce = true;
    await assert.rejects(
      sender.send('access-revoked', message),
      (error: unknown) =>
        error instanceof PushDeliveryFailedError &&
        error.status === 401 &&
        error.phase === 'fcm-send',
    );
    await sender.send('refresh', message);
    assert.equal(
      oauthRequests,
      2,
      '401 must invalidate access token for the next send',
    );
    rejectOAuth = true;
    const before = messageRequests;
    await assert.rejects(
      new FirebaseCloudMessagingSender(config).send('oauth-rejected', message),
      (error: unknown) =>
        error instanceof PushDeliveryFailedError &&
        error.status === 403 &&
        error.phase === 'oauth',
    );
    assert.equal(
      messageRequests,
      before,
      'OAuth rejection must not send FCM or classify a device as invalid',
    );
    process.stdout.write(
      'FCM OAuth passed: real RS256 signing, concurrent cache, data-only wire format, 401 refresh, OAuth failure\n',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
