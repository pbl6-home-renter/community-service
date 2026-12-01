import { ChatUserLockApplyCommandHandler } from 'modules/conversation/application/commands/chat-user-lock-apply/chat-user-lock-apply.command.handler';
import { ChatUserLockBackfillCommandHandler } from 'modules/conversation/application/commands/chat-user-lock-backfill/chat-user-lock-backfill.command.handler';
import { ChatUserLockSubscriber } from 'modules/conversation/presentation/messaging/chat-user-lock.subscriber';
import { generateUuid } from 'shared/domain/value-objects/uuid.vo';
import { TransactionContext } from 'shared/domain/repositories/transaction-context';

jest.mock('@golevelup/nestjs-rabbitmq', () => ({
  RabbitSubscribe: () => () => undefined,
}));

const userId = generateUuid();
const conversationId = generateUuid();
const context: TransactionContext = { kind: 'transaction' };
const change = {
  id: generateUuid(),
  userId,
  isLocked: true,
  occurredAt: new Date('2026-12-01T00:00:00Z'),
};
function setup() {
  const order: string[] = [];
  const processed = new Set<string>();
  const inbox = {
    recordIfNew: jest.fn(async (id: string) => {
      if (processed.has(id)) return false;
      processed.add(id);
      return true;
    }),
  };
  const states = {
    apply: jest.fn(async () => true),
    conversationIds: jest.fn(async () => [conversationId]),
  };
  const uow = {
    run: jest.fn(async <T>(work: (ctx: TransactionContext) => Promise<T>) => {
      const result = await work(context);
      order.push('commit');
      return result;
    }),
  };
  const realtime = {
    memberLockUpdated: jest.fn(() => {
      order.push('socket');
    }),
  };
  return {
    states,
    inbox,
    uow,
    realtime,
    order,
    handler: new ChatUserLockApplyCommandHandler(
      states as never,
      inbox,
      uow as never,
      realtime as never,
    ),
  };
}

describe('Chat lock projection command', () => {
  it('deduplicates events in the transaction and emits silently after commit', async () => {
    const s = setup();
    await s.handler.execute({ change });
    await s.handler.execute({ change });
    expect(s.inbox.recordIfNew).toHaveBeenCalledWith(
      change.id,
      'user.locked',
      context,
    );
    expect(s.states.apply).toHaveBeenCalledTimes(1);
    expect(s.states.apply).toHaveBeenCalledWith(change, context);
    expect(s.realtime.memberLockUpdated).toHaveBeenCalledTimes(1);
    expect(s.realtime.memberLockUpdated).toHaveBeenCalledWith(
      conversationId,
      userId,
    );
    expect(s.order).toEqual(['commit', 'socket', 'commit']);
  });
  it('applies unlocks using the same path', async () => {
    const s = setup();
    await s.handler.execute({ change: { ...change, isLocked: false } });
    expect(s.inbox.recordIfNew).toHaveBeenCalledWith(
      change.id,
      'user.unlocked',
      context,
    );
    expect(s.realtime.memberLockUpdated).toHaveBeenCalledTimes(1);
  });
  it('does not emit for stale state', async () => {
    const s = setup();
    s.states.apply.mockResolvedValue(false);
    await s.handler.execute({ change });
    expect(s.states.conversationIds).not.toHaveBeenCalled();
    expect(s.realtime.memberLockUpdated).not.toHaveBeenCalled();
  });
  it('propagates persistence errors for broker retry without emitting', async () => {
    const s = setup();
    s.states.apply.mockRejectedValue(new Error('db unavailable'));
    await expect(s.handler.execute({ change })).rejects.toThrow(
      'db unavailable',
    );
    expect(s.realtime.memberLockUpdated).not.toHaveBeenCalled();
  });
});

describe('ChatUserLockSubscriber', () => {
  const event = {
    id: change.id,
    aggregateId: userId,
    aggregateType: 'User',
    occurredAt: change.occurredAt.toISOString(),
    routingKey: 'user.locked',
    eventType: 'user.locked',
    payload: { userId, status: 'locked', lockReason: 'private' },
  };
  it.each([
    ['user.locked', 'locked', true],
    ['user.unlocked', 'active', false],
  ])(
    'maps %s without forwarding private fields',
    async (type, status, isLocked) => {
      const commands = { execute: jest.fn() };
      const subscriber = new ChatUserLockSubscriber(commands as never);
      await subscriber.handle({
        ...event,
        routingKey: type,
        eventType: type,
        payload: { ...event.payload, status },
      });
      expect(commands.execute).toHaveBeenCalledWith({
        change: { ...change, isLocked },
      });
    },
  );
  it.each([
    null,
    {},
    { ...event, id: 'invalid' },
    { ...event, payload: { userId: generateUuid(), status: 'locked' } },
    { ...event, occurredAt: 'invalid' },
    { ...event, routingKey: 'user.deleted' },
    { ...event, payload: { userId, status: 'active' } },
  ])('rejects invalid envelopes before dispatch: %j', async (input) => {
    const commands = { execute: jest.fn() };
    const subscriber = new ChatUserLockSubscriber(commands as never);
    await expect(subscriber.handle(input)).rejects.toThrow();
    expect(commands.execute).not.toHaveBeenCalled();
  });
});

describe('Chat lock backfill', () => {
  function setupBackfill(inserted = true) {
    const states = {
      missingUserIds: jest
        .fn()
        .mockResolvedValueOnce([userId])
        .mockResolvedValue([]),
      initialize: jest.fn(async () => inserted),
      conversationIds: jest.fn(async () => [conversationId]),
    };
    const users = {
      findLockStates: jest.fn(
        async () => new Map([[userId.toLowerCase(), true]]),
      ),
    };
    const uow = {
      run: async <T>(work: (ctx: TransactionContext) => Promise<T>) =>
        work(context),
    };
    const realtime = { memberLockUpdated: jest.fn() };
    return {
      states,
      users,
      realtime,
      handler: new ChatUserLockBackfillCommandHandler(
        states as never,
        users,
        uow,
        realtime as never,
      ),
    };
  }
  it('initializes locked users in batches and resumes by user ID', async () => {
    const s = setupBackfill();
    expect(await s.handler.execute()).toBe(1);
    expect(s.states.initialize).toHaveBeenCalledWith(
      userId,
      true,
      expect.any(Date),
      context,
    );
    expect(s.states.missingUserIds.mock.calls).toEqual([
      [null, 100],
      [userId, 100],
    ]);
    expect(s.realtime.memberLockUpdated).toHaveBeenCalledWith(
      conversationId,
      userId,
    );
  });
  it('leaves projections created by racing events unchanged', async () => {
    const s = setupBackfill(false);
    expect(await s.handler.execute()).toBe(0);
    expect(s.states.conversationIds).not.toHaveBeenCalled();
    expect(s.realtime.memberLockUpdated).not.toHaveBeenCalled();
  });
  it('fails rather than assuming an absent Identity user is unlocked', async () => {
    const s = setupBackfill();
    s.users.findLockStates.mockResolvedValue(new Map());
    await expect(s.handler.execute()).rejects.toThrow(
      'Identity snapshot missing',
    );
    expect(s.states.initialize).not.toHaveBeenCalled();
  });
  it('propagates Identity outages without writing a false snapshot', async () => {
    const s = setupBackfill();
    s.users.findLockStates.mockRejectedValue(new Error('Identity down'));
    await expect(s.handler.execute()).rejects.toThrow('Identity down');
    expect(s.states.initialize).not.toHaveBeenCalled();
  });
});
