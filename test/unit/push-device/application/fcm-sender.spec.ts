import { FirebaseCloudMessagingSender } from 'modules/push-device/infrastructure/delivery/firebase-cloud-messaging.sender';
import { ApiConfigService } from 'shared/infrastructure/config/api-config.service';
import { PushMessage } from 'modules/push-device/application/ports/push-delivery.port';

jest.mock('jose', () => ({ importPKCS8: jest.fn(), SignJWT: jest.fn() }));
jest.mock('shared/infrastructure/config/api-config.service', () => ({
  ApiConfigService: class {},
}));

const message: PushMessage = {
  title: 'INVOICE_ISSUED_TITLE',
  body: 'INVOICE_ISSUED_BODY',
  data: {
    notificationId: 'inbox-id',
    type: 'invoice',
    messageKey: 'invoice.issued',
    invoiceId: 'invoice-id',
    object: { n: 1 },
    array: [1, 'two'],
    number: 2,
    boolean: false,
    nil: null,
    missing: undefined,
    title: 'spoofed',
    body: 'spoofed',
    from: 'bad',
    notification: 'bad',
    message_type: 'bad',
    collapse_key: 'bad',
    googleKey: 'bad',
    gcmKey: 'bad',
  },
};
let sender: FirebaseCloudMessagingSender;
beforeEach(() => {
  sender = new FirebaseCloudMessagingSender({
    fcm: {
      projectId: 'test-project',
      clientEmail: 'configured',
      privateKey: 'configured',
    },
  } as ApiConfigService);
  Object.assign(sender, {
    accessToken: 'test-access-token',
    accessTokenExpiresAt: Date.now() + 3600000,
  });
});
afterEach(() => jest.restoreAllMocks());

describe('FCM HTTP v1', () => {
  it('sends data only, high Android priority, strings, and protected system keys', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('{}', { status: 200 }));
    expect(await sender.send('test-device-token', message)).toBe('sent');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://fcm.googleapis.com/v1/projects/test-project/messages:send',
    );
    const sent = JSON.parse(init!.body as string).message;
    expect(sent.notification).toBeUndefined();
    expect(sent.android).toEqual({ priority: 'high' });
    expect(sent.data).toEqual({
      notificationId: 'inbox-id',
      type: 'invoice',
      title: message.title,
      body: message.body,
      messageKey: 'invoice.issued',
      invoiceId: 'invoice-id',
      object: '{"n":1}',
      array: '[1,"two"]',
      number: '2',
      boolean: 'false',
    });
    expect(Object.values(sent.data).every((v) => typeof v === 'string')).toBe(
      true,
    );
  });
  it.each([
    [
      {
        error: {
          status: 'NOT_FOUND',
          details: [{ errorCode: 'UNREGISTERED' }],
        },
      },
      'invalid-token',
    ],
    [
      {
        error: {
          status: 'INVALID_ARGUMENT',
          details: [{ fieldViolations: [{ field: 'message.token' }] }],
        },
      },
      'invalid-token',
    ],
  ])(
    'revokes only explicit invalid token response %j',
    async (error, result) => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(
          new Response(JSON.stringify(error), { status: 400 }),
        );
      expect(await sender.send('token', message)).toBe(result);
    },
  );
  it.each([
    [
      400,
      {
        error: {
          status: 'INVALID_ARGUMENT',
          details: [
            {
              errorCode: 'INVALID_ARGUMENT',
              fieldViolations: [{ field: 'message.data' }],
            },
          ],
        },
      },
    ],
    [403, { error: { status: 'PERMISSION_DENIED' } }],
    [503, { error: { status: 'UNAVAILABLE' } }],
    [
      400,
      {
        error: {
          status: 'INVALID_ARGUMENT',
          details: [{ errorCode: 'INVALID_ARGUMENT' }],
        },
      },
    ],
  ])(
    'does not classify HTTP %s payload/config errors as a dead token',
    async (status, error) => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response(JSON.stringify(error), { status }));
      await expect(sender.send('token', message)).rejects.toThrow(
        `HTTP ${status}`,
      );
    },
  );
  it('propagates network failure for best-effort delivery without revoking', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network'));
    await expect(sender.send('token', message)).rejects.toThrow('network');
  });
});
