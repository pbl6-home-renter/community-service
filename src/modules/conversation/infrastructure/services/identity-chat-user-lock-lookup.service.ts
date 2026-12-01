import { Inject, Injectable } from '@nestjs/common';
import { INTERNAL_HTTP_DI_TOKEN } from 'shared/application/di-tokens';
import { PeerService } from 'shared/application/http/peer-service.enum';
import { IInternalHttpClient } from 'shared/application/ports/internal-http-client.port';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';
import { ChatUserLockLookupPort } from '../../application/ports/chat-user-lock-lookup.port';
import {
  IDENTITY_ROUTES,
  IDENTITY_USER_LOOKUP_BATCH_SIZE,
} from '../constants/identity-routes.constant';
interface IdentityUserLockSummary {
  id: Uuid;
  status: string;
}
@Injectable()
export class IdentityChatUserLockLookupService implements ChatUserLockLookupPort {
  constructor(
    @Inject(INTERNAL_HTTP_DI_TOKEN.CLIENT)
    private readonly client: IInternalHttpClient,
  ) {}
  async findLockStates(
    userIds: readonly Uuid[],
  ): Promise<ReadonlyMap<string, boolean>> {
    const states = new Map<string, boolean>();
    for (
      let index = 0;
      index < userIds.length;
      index += IDENTITY_USER_LOOKUP_BATCH_SIZE
    ) {
      const users = await this.client.get<IdentityUserLockSummary[]>(
        PeerService.IDENTITY,
        IDENTITY_ROUTES.USERS,
        {
          query: {
            ids: userIds
              .slice(index, index + IDENTITY_USER_LOOKUP_BATCH_SIZE)
              .join(','),
          },
        },
      );
      for (const user of users) {
        if (
          typeof user.id !== 'string' ||
          !['active', 'locked', 'pending_verification'].includes(user.status)
        )
          throw new Error('Invalid Identity user lock snapshot');
        states.set(user.id.toLowerCase(), user.status === 'locked');
      }
    }
    return states;
  }
}
