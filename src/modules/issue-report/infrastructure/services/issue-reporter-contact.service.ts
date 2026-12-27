import { Inject, Injectable, Logger } from '@nestjs/common';
import { INTERNAL_HTTP_DI_TOKEN } from 'shared/application/di-tokens';
import { PeerService } from 'shared/application/http/peer-service.enum';
import { IInternalHttpClient } from 'shared/application/ports/internal-http-client.port';
import { Uuid } from 'shared/domain/value-objects/uuid.vo';

interface DirectoryUser {
  id: Uuid;
  name: string | null;
  phone: string | null;
  isDeleted: boolean;
}

@Injectable()
export class IssueReporterContactService {
  private readonly logger = new Logger(IssueReporterContactService.name);

  constructor(
    @Inject(INTERNAL_HTTP_DI_TOKEN.CLIENT)
    private readonly http: IInternalHttpClient,
  ) {}

  async find(ids: Uuid[]): Promise<Map<Uuid, DirectoryUser>> {
    if (!ids.length) return new Map();
    try {
      const users = await this.http.get<DirectoryUser[]>(
        PeerService.IDENTITY,
        '/internal/users',
        {
          query: { ids: [...new Set(ids)].join(',') },
        },
      );
      return new Map(
        users.filter((user) => !user.isDeleted).map((user) => [user.id, user]),
      );
    } catch {
      this.logger.warn('Issue reporter contacts unavailable');
      return new Map();
    }
  }
}
