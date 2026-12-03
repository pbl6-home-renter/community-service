import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Uuid } from 'shared/domain/value-objects/uuid.vo';

export type SeedRow = {
  id: Uuid;
  created_at: string;
  updated_at: string;
  is_deleted: boolean;
} & Record<string, unknown>;
export type SeedPlan = Record<string, SeedRow[]>;
export type SeedArea = {
  provinceCode: string;
  provinceName: string;
  wardCode: string;
  wardName: string;
};
export type SeedManifest = {
  version: number;
  namespace: string;
  anchor: string;
  apiBase: string;
  areas: SeedArea[];
  counts: Record<string, number>;
};
export const namespace = '197da045-2976-5313-b83f-ae8d573930f0';
export function seedId(kind: string, ...keys: (string | number)[]): Uuid {
  const bytes = createHash('sha1')
    .update(Buffer.from(namespace.replaceAll('-', ''), 'hex'))
    .update([kind, ...keys].join(':'))
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as Uuid;
}
export function invariant(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
export function manifestRead(): SeedManifest {
  const m = JSON.parse(
    readFileSync(resolve('perf-seed/manifest.json'), 'utf8'),
  ) as SeedManifest;
  invariant(
    m.version === 1 && m.namespace === namespace && m.areas.length === 30,
    'Invalid seed manifest',
  );
  invariant(
    new Set(m.areas.map((a) => a.wardCode)).size === 30,
    'Duplicate ward codes',
  );
  invariant(
    m.areas
      .slice(0, 12)
      .every(
        (a) =>
          a.provinceCode === m.areas[0].provinceCode &&
          a.provinceName.includes('Đà Nẵng'),
      ),
    'Da Nang allocation',
  );
  invariant(
    new Set(m.areas.map((a) => a.provinceCode)).size === 10,
    'Province count',
  );
  return m;
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value !== null && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
export function digest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
export function planCreate(m: SeedManifest): SeedPlan {
  const d: SeedPlan = Object.fromEntries(
    Object.keys(m.counts).map((t) => [t, []]),
  );
  const at = (days: number) =>
    new Date(Date.parse(m.anchor) - days * 86400000).toISOString();
  const add = (
    table: string,
    key: string | number,
    fields: Record<string, unknown>,
    days = 89,
  ): SeedRow => {
    const r = {
      id: seedId(table, key),
      created_at: at(days),
      updated_at: at(days),
      is_deleted: false,
      ...fields,
    };
    d[table].push(r);
    return r;
  };
  const users: Record<string, SeedRow> = {},
    buildings: SeedRow[] = [],
    rooms: Record<string, SeedRow> = {},
    active: Record<number, SeedRow> = {};
  const tenant = (i: number) => users[`tenant:${i}`];
  const landlord = (i: number) => users[`landlord:${i}`];
  const owner = (i: number) => ((i - 1) % 15) + 1;
  const surnames = [
    'Nguyễn',
    'Trần',
    'Lê',
    'Phạm',
    'Hoàng',
    'Vũ',
    'Đặng',
    'Bùi',
    'Đỗ',
    'Hồ',
  ];
  const names = [
    'Minh An',
    'Ngọc Ánh',
    'Quốc Bảo',
    'Thu Hà',
    'Đức Huy',
    'Khánh Linh',
    'Gia Phúc',
    'Hải Yến',
    'Thanh Tâm',
    'Quỳnh Mai',
  ];
  for (const [role, count] of [
    ['tenant', 100],
    ['landlord', 15],
  ] as const)
    for (let i = 1; i <= count; i++) {
      const n = role === 'tenant' ? i : i + 100;
      const u = add('users', `${role}:${i}`, {
        phone: `090${String(n).padStart(7, '0')}`,
        email: `perf_${role}_${String(i).padStart(role === 'tenant' ? 3 : 2, '0')}@rentify.test`,
        password: '@COMMON_PASSWORD_HASH@',
        name: `${surnames[(n - 1) % 10]} ${names[Math.floor((n - 1) / 10) % 10]} Giả Lập ${n}`,
        role,
        status: 'active',
        lock_reason: null,
        locked_at: null,
      });
      users[`${role}:${i}`] = u;
      if (role === 'tenant')
        add('tenant_user_projections', i, { user_id: u.id, phone: u.phone });
      else
        add('landlord_profiles', i, {
          user_id: u.id,
          bank_code: null,
          account_number: null,
          account_name: null,
        });
    }
  const streets = [
    'Nguyễn Văn Linh',
    'Trần Phú',
    'Lê Duẩn',
    'Điện Biên Phủ',
    'Hoàng Diệu',
    'Ngô Quyền',
    'Phan Đình Phùng',
    'Lý Thường Kiệt',
    'Nguyễn Trãi',
    'Võ Nguyên Giáp',
  ];
  const houseNames = [
    'An Bình',
    'Bình Minh',
    'Hướng Dương',
    'Mây Trắng',
    'Sông Xanh',
    'Đại Phúc',
    'Gia Hưng',
    'Hoà An',
    'Thiên Thanh',
    'Vườn Nắng',
  ];
  for (let k = 0; k < 300; k++) {
    const a = m.areas[Math.floor(k / 10)];
    const days = 89 - (k * 89) / 299;
    const b = add(
      'buildings',
      k,
      {
        landlord_id: landlord((k % 15) + 1).id,
        name: `Nhà trọ ${houseNames[k % 10]} Giả Lập ${String(k + 1).padStart(3, '0')}`,
        province: a.provinceName,
        ward: a.wardName,
        address: `${k + 1} đường ${streets[Math.floor(k / 10) % 10]}, ${a.wardName}, ${a.provinceName}`,
        latitude: Number((10 + k * 0.037).toFixed(6)),
        longitude: Number((105 + k * 0.011).toFixed(6)),
        status: 'approved',
        reviewed_by: null,
        reviewed_at: at(days),
        note: 'Dữ liệu giả phục vụ kiểm thử',
      },
      days,
    );
    buildings.push(b);
    for (let n = 1; n <= (k < 15 ? 24 : 4); n++) {
      const serial = d.rooms.length;
      const occupied = k < 15 && (n - 1) * 15 + k + 1 <= 100;
      rooms[`${k}:${n}`] = add(
        'rooms',
        `${k}:${n}`,
        {
          landlord_id: b.landlord_id,
          building_id: b.id,
          floor_number: Math.floor((n - 1) / 4) + 1,
          name: `Phòng ${String(n).padStart(2, '0')}`,
          description: `Phòng thoáng mát, dữ liệu giả số ${serial + 1}.`,
          area: Number((18 + serial * 0.013).toFixed(3)),
          amenities: {
            aircon: serial % 2 === 0,
            wcInside: true,
            waterHeater: serial % 3 === 0,
          },
          max_occupancy: 3,
          gender_policy: ['any', 'male', 'female'][serial % 3],
          rent_price: 1800000 + serial * 1000,
          deposit_amount: 1800000 + serial * 1000,
          status: occupied ? 'occupied' : 'available',
          photo_media_ids: [],
        },
        days,
      );
    }
  }
  const contract = (i: number, status: string) => {
    const l = owner(i),
      n =
        status === 'active'
          ? Math.floor((i - 1) / 15) + 1
          : status === 'terminated'
            ? 15
            : 14;
    const r = rooms[`${l - 1}:${n}`],
      u = tenant(i);
    const start =
      status === 'active'
        ? '2026-06-01'
        : status === 'draft'
          ? '2027-01-01'
          : '2025-06-01';
    const end =
      status === 'active'
        ? '2027-05-31'
        : status === 'draft'
          ? '2027-12-31'
          : '2026-05-31';
    const c = add(
      'contracts',
      `${status}:${i}`,
      {
        landlord_id: r.landlord_id,
        room_id: r.id,
        tenant_id: u.id,
        tenant_name: u.name,
        tenant_phone: u.phone,
        status,
        deposit_amount: r.deposit_amount,
        rent_price: r.rent_price,
        start_date: start,
        end_date: end,
        vehicle_count: i % 3,
        description: 'Hợp đồng giả lập phục vụ kiểm thử',
        activated_at: status === 'draft' ? null : start + 'T00:00:00.000Z',
        template_key: null,
        signed_contract_media_ids: [],
        lock_termination_cycle_id: null,
        handover_completed_on: null,
      },
      88,
    );
    add(
      'contract_members',
      `${status}:${i}`,
      {
        contract_id: c.id,
        tenant_id: u.id,
        tenant_name: u.name,
        tenant_phone: u.phone,
        joined_at: start,
        left_at: ['expired', 'terminated'].includes(status) ? end : null,
      },
      88,
    );
    if (status === 'active') active[i] = c;
  };
  for (let i = 1; i <= 100; i++) contract(i, 'active');
  for (let i = 1; i <= 20; i++)
    contract(i, i <= 10 ? 'draft' : i <= 15 ? 'expired' : 'terminated');
  for (let i = 1; i <= 100; i++) {
    const a = m.areas[(i - 1) % 30];
    add(
      'roommate_profiles',
      i,
      {
        tenant_id: tenant(i).id,
        is_visible: true,
        bio: `Tôi là người dùng giả lập ${i}, tìm bạn ở ghép gọn gàng và thân thiện.`,
        gender: ['male', 'female', 'other'][i % 3],
        birth_year: 1990 + (i % 15),
        occupation: [
          'Sinh viên',
          'Kỹ sư',
          'Giáo viên',
          'Nhân viên văn phòng',
          'Thiết kế',
        ][i % 5],
        preferred_province: a.provinceName,
        preferred_district: null,
        preferred_area: `${a.wardName}, ${a.provinceName}`,
        budget_min: 1000000 + i * 10000,
        budget_max: 3000000 + i * 20000,
        move_in_on: '2026-12-15',
        lifestyle: {
          cleanAndTidy: true,
          earlyBird: i % 2 === 0,
          cooking: i % 3 === 0,
        },
      },
      60 - i / 2,
    );
  }
  const conversation = (
    key: string,
    kind: string,
    contextType: string | null,
    contextId: unknown,
    participants: SeedRow[],
  ) => {
    const c = add(
      'conversations',
      key,
      {
        kind,
        context_type: contextType,
        context_id: contextId,
        direct_pair_key:
          kind === 'direct'
            ? participants
                .map((u) => u.id)
                .sort()
                .join(':')
            : null,
        title: kind === 'direct' ? null : `Nhóm giả lập ${key}`,
        avatar_media_id: null,
        created_by_user_id: participants[0].id,
      },
      61,
    );
    const members = participants.map((u, j) =>
      add(
        'conversation_members',
        `${key}:${u.id}`,
        {
          conversation_id: c.id,
          participant_type: 'user',
          user_id: u.id,
          display_name: u.name,
          system_participant_key: null,
          role: j === 0 ? 'admin' : 'member',
          status: 'active',
          joined_at: at(61),
          left_at: null,
          left_sequence: null,
          last_read_sequence: 0,
        },
        61,
      ),
    );
    const phrases = [
      'Chào bạn, hôm nay mọi việc vẫn ổn chứ?',
      'Mình đã kiểm tra thông tin phòng rồi nhé.',
      'Cảm ơn bạn, mình sẽ trao đổi thêm ngày mai.',
      'Chúng ta cùng giữ không gian sống sạch sẽ nhé.',
      'Lịch sinh hoạt trong tuần đã được cập nhật.',
    ];
    for (let n = 1; n <= 100; n++) {
      const sender = members[(n - 1) % members.length];
      add(
        'messages',
        `${key}:${n}`,
        {
          conversation_id: c.id,
          sender_member_id: sender.id,
          sender_name_snapshot: sender.display_name,
          client_message_id: null,
          message_type: 'text',
          content: `${phrases[(n - 1) % 5]} Tin nhắn giả lập ${n}.`,
          payload: null,
          sequence: n,
          media_ids: [],
          reply_to_message_id: null,
        },
        59 - ((n - 1) * 58.9) / 99,
      );
    }
  };
  for (let i = 1; i <= 100; i++) {
    const members = [landlord(owner(i)), tenant(i)];
    conversation(`direct:${i}`, 'direct', null, null, members);
    conversation(`contract:${i}`, 'group', 'contract', active[i].id, members);
  }
  for (let l = 1; l <= 15; l++) {
    const indices = Array.from({ length: 100 }, (_, j) => j + 1).filter(
      (i) => owner(i) === l,
    );
    conversation(`building:${l}`, 'group', 'building', buildings[l - 1].id, [
      landlord(l),
      ...indices.map(tenant),
    ]);
    for (const type of ['electricity', 'water'])
      for (let n = 1; n <= 5; n++) {
        let reading = 100 + n * 10;
        for (let j = 0; j < 5; j++) {
          const period = `2026-${String(6 + j + (n === 5 ? 1 : 0)).padStart(2, '0')}`,
            previous = reading;
          if (j) reading += (type === 'electricity' ? 37 : 5) + n;
          add(
            'meter_readings',
            `${l}:${type}:${n}:${period}`,
            {
              landlord_id: landlord(l).id,
              building_id: buildings[l - 1].id,
              room_id: rooms[`${l - 1}:${n}`].id,
              type,
              period,
              previous_reading: previous,
              current_reading: reading,
              is_baseline: j === 0,
              evidence_media_ids: [],
            },
            80 - j * 10,
          );
        }
      }
    for (let j = 0; j < 20; j++) {
      const c = active[indices[j % indices.length]],
        status =
          j < 8
            ? 'open'
            : j < 14
              ? 'in_progress'
              : j < 18
                ? 'resolved'
                : 'cancelled',
        serial = (l - 1) * 20 + j;
      add(
        'issue_reports',
        `${l}:${j}`,
        {
          room_id: c.room_id,
          building_id: buildings[l - 1].id,
          contract_id: c.id,
          creator_id: c.tenant_id,
          title: `[perf-test] Sự cố giả lập ${l}-${j + 1}`,
          description: 'Sự cố mô phỏng để kiểm tra bộ lọc và phân trang.',
          category: [
            'PLUMBING',
            'ELECTRICAL',
            'APPLIANCE',
            'STRUCTURAL',
            'SECURITY',
            'OTHER',
          ][serial % 6],
          urgency: ['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'][serial % 4],
          status,
          closed_at: ['resolved', 'cancelled'].includes(status)
            ? at(20 - j / 2)
            : null,
          assigned_to: null,
          repair_cost: status === 'resolved' ? 100000 + j * 1000 : null,
          resolution_note:
            status === 'resolved' ? 'Đã xử lý tình huống giả lập.' : null,
        },
        50 - j,
      );
    }
  }
  for (let i = 1; i <= 100; i++)
    for (const [type, count, unread] of [
      ['invoice', 20, 8],
      ['issue', 20, 8],
      ['system', 10, 4],
    ] as const)
      for (let j = 0; j < count; j++) {
        add(
          'notifications',
          `${i}:${type}:${j}`,
          {
            recipient_user_id: tenant(i).id,
            source_service: 'perf-seed',
            event_id: seedId('notification-event', i, type, j),
            type,
            title: `Thông báo giả lập ${type} ${j + 1}`,
            body: 'Nội dung tiếng Việt phục vụ kiểm thử thông báo.',
            deep_link: null,
            data: { perfSeed: true },
            read_at: j < unread ? null : at(0.01),
          },
          59 - j * 2,
        );
      }
  for (const [table, count] of Object.entries(m.counts))
    invariant(
      d[table]?.length === count,
      `Incorrect generated count: ${table}`,
    );
  return d;
}
