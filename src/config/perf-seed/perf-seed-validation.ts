import {
  invariant,
  seedId,
  digest,
  type SeedPlan,
  type SeedRow,
  type SeedManifest,
} from './perf-seed-specification';

export function planValidate(
  d: SeedPlan,
  m: SeedManifest,
): Record<string, unknown> {
  const eq = (a: unknown, b: unknown, label: string) =>
    invariant(JSON.stringify(a) === JSON.stringify(b), label);
  const str = (r: SeedRow, k: string) => String(r[k]);
  const byId = (rows: SeedRow[]) => new Map(rows.map((r) => [String(r.id), r]));
  const counts = (rows: SeedRow[], k: string) =>
    rows.reduce<Record<string, number>>((n, r) => {
      const v = str(r, k);
      n[v] = (n[v] ?? 0) + 1;
      return n;
    }, {});
  const exactCounts = (
    rows: SeedRow[],
    k: string,
    wanted: Record<string, number>,
    label: string,
  ) =>
    eq(
      Object.entries(counts(rows, k)).sort(),
      Object.entries(wanted).sort(),
      label,
    );
  for (const [t, n] of Object.entries(m.counts)) {
    eq(d[t].length, n, t + ' count');
    eq(new Set(d[t].map((r) => r.id)).size, n, t + ' unique IDs');
    invariant(
      d[t].every((r) => r.is_deleted === false),
      t + ' soft deleted',
    );
  }
  const tenants = d.users
    .filter((r) => r.role === 'tenant')
    .sort((a, b) => str(a, 'email').localeCompare(str(b, 'email')));
  const landlords = d.users
    .filter((r) => r.role === 'landlord')
    .sort((a, b) => str(a, 'email').localeCompare(str(b, 'email')));
  eq(
    tenants.map((r) => r.email),
    Array.from(
      { length: 100 },
      (_, j) => `perf_tenant_${String(j + 1).padStart(3, '0')}@rentify.test`,
    ),
    'Tenant email range',
  );
  eq(
    landlords.map((r) => r.email),
    Array.from(
      { length: 15 },
      (_, j) => `perf_landlord_${String(j + 1).padStart(2, '0')}@rentify.test`,
    ),
    'Landlord email range',
  );
  eq(new Set(d.users.map((r) => r.phone)).size, 115, 'Phone uniqueness');
  invariant(
    d.users.every(
      (r) => r.status === 'active' && /^090\d{7}$/.test(str(r, 'phone')),
    ),
    'Active fake accounts',
  );
  invariant(
    d.landlord_profiles.every(
      (r) => r.account_number === null && r.bank_code === null,
    ),
    'No bank data',
  );
  const b = byId(d.buildings),
    rooms = byId(d.rooms),
    contracts = byId(d.contracts),
    conv = byId(d.conversations),
    members = byId(d.conversation_members);
  for (let k = 0; k < 300; k++) {
    const r = b.get(seedId('buildings', k));
    invariant(r, 'Missing building');
    eq(
      [r.landlord_id, r.province, r.ward, r.status],
      [
        landlords[k % 15].id,
        m.areas[Math.floor(k / 10)].provinceName,
        m.areas[Math.floor(k / 10)].wardName,
        'approved',
      ],
      'Building formula',
    );
    const ownedRooms = d.rooms.filter((x) => x.building_id === r.id);
    eq(ownedRooms.length, k < 15 ? 24 : 4, 'Rooms per building');
    invariant(
      ownedRooms.every((x) => x.landlord_id === r.landlord_id),
      'Room ownership',
    );
  }
  eq(
    new Set(d.buildings.map((r) => r.name)).size,
    300,
    'Building name diversity',
  );
  eq(new Set(d.buildings.map((r) => r.address)).size, 300, 'Address diversity');
  exactCounts(
    d.buildings,
    'landlord_id',
    Object.fromEntries(landlords.map((r) => [r.id, 20])),
    '20 buildings per landlord',
  );
  eq(
    Object.values(counts(d.buildings, 'province')).sort((a, b) => a - b),
    [20, 20, 20, 20, 20, 20, 20, 20, 20, 120],
    'Province distribution',
  );
  eq(
    Object.values(counts(d.buildings, 'ward')),
    Array(30).fill(10),
    '10 buildings per ward',
  );
  exactCounts(
    d.rooms,
    'status',
    { occupied: 100, available: 1400 },
    'Room status',
  );
  for (const field of ['area', 'rent_price'])
    eq(
      new Set(d.rooms.map((r) => String(r[field]))).size,
      1500,
      field + ' diversity',
    );
  exactCounts(
    d.contracts,
    'status',
    { active: 100, draft: 10, expired: 5, terminated: 5 },
    'Contract statuses',
  );
  const active = d.contracts.filter((c) => c.status === 'active');
  for (let j = 0; j < 100; j++) {
    const tenant = tenants[j],
      own = active.filter((c) => c.tenant_id === tenant.id);
    eq(own.length, 1, 'One active contract per tenant');
    eq(
      [own[0].landlord_id, own[0].room_id],
      [
        landlords[j % 15].id,
        seedId('rooms', `${j % 15}:${Math.floor(j / 15) + 1}`),
      ],
      'Active contract formula',
    );
    const memberships = d.conversation_members.filter(
      (cm) => cm.user_id === tenant.id,
    );
    eq(memberships.length, 3, 'Three conversations per tenant');
    eq(
      memberships
        .map(
          (cm) =>
            conv.get(str(cm, 'conversation_id'))?.context_type ?? 'direct',
        )
        .sort(),
      ['building', 'contract', 'direct'],
      'Tenant conversation kinds',
    );
    for (const cm of memberships) {
      const c = conv.get(str(cm, 'conversation_id'));
      invariant(c, 'Conversation missing');
      invariant(
        d.conversation_members.some(
          (x) =>
            x.conversation_id === c.id &&
            x.user_id === landlords[j % 15].id &&
            x.role === 'admin',
        ),
        'Conversation landlord',
      );
      if (c.context_type === 'contract')
        eq(c.context_id, own[0].id, 'Contract conversation link');
      if (c.context_type === 'building')
        eq(
          c.context_id,
          seedId('buildings', j % 15),
          'Building conversation link',
        );
    }
    const profiles = d.roommate_profiles.filter(
      (p) => p.tenant_id === tenant.id,
    );
    eq(profiles.length, 1, 'One profile per tenant');
    invariant(profiles[0].is_visible && profiles[0].bio, 'Visible profile');
    const notes = d.notifications.filter(
      (n) => n.recipient_user_id === tenant.id,
    );
    exactCounts(
      notes,
      'type',
      { invoice: 20, issue: 20, system: 10 },
      'Notification types per tenant',
    );
    exactCounts(
      notes.filter((n) => n.read_at === null),
      'type',
      { invoice: 8, issue: 8, system: 4 },
      'Unread notifications per tenant',
    );
  }
  for (let j = 0; j < 15; j++) {
    const landlord = landlords[j],
      own = d.contracts.filter((c) => c.landlord_id === landlord.id);
    eq(own.length, j < 5 ? 9 : j < 10 ? 8 : 7, 'Contract totals per landlord');
    eq(
      own.filter((c) => c.status === 'active').length,
      j < 10 ? 7 : 6,
      'Active landlord distribution',
    );
    const issues = d.issue_reports.filter(
      (r) => contracts.get(str(r, 'contract_id'))?.landlord_id === landlord.id,
    );
    exactCounts(
      issues,
      'status',
      { open: 8, in_progress: 6, resolved: 4, cancelled: 2 },
      'Issue statuses per landlord',
    );
    const readings = d.meter_readings.filter(
      (r) => r.landlord_id === landlord.id,
    );
    exactCounts(
      readings,
      'type',
      { electricity: 25, water: 25 },
      'Meter types per landlord',
    );
  }
  for (const [status, first, last] of [
    ['draft', 1, 10],
    ['expired', 11, 15],
    ['terminated', 16, 20],
  ] as const) {
    eq(
      d.contracts
        .filter((c) => c.status === status)
        .map((c) => c.tenant_id)
        .sort(),
      tenants
        .slice(first - 1, last)
        .map((t) => t.id)
        .sort(),
      'History tenant assignment',
    );
  }
  for (const c of d.contracts) {
    const r = rooms.get(str(c, 'room_id'));
    invariant(r && r.landlord_id === c.landlord_id, 'Contract room ownership');
    const index = tenants.findIndex((t) => t.id === c.tenant_id);
    invariant(
      index >= 0 && c.landlord_id === landlords[index % 15].id,
      'Historical landlord',
    );
    if (c.status !== 'active')
      invariant(
        !active.some((a) => a.room_id === c.room_id),
        'History on a different room',
      );
    const cm = d.contract_members.filter((x) => x.contract_id === c.id);
    eq(cm.length, 1, 'Contract member count');
    eq(
      [cm[0].tenant_id, cm[0].tenant_phone, cm[0].joined_at],
      [c.tenant_id, c.tenant_phone, c.start_date],
      'Contract member snapshot',
    );
  }
  eq(
    d.rooms
      .filter((r) => r.status === 'occupied')
      .map((r) => r.id)
      .sort(),
    active.map((c) => c.room_id).sort(),
    'Occupied iff active',
  );
  eq(
    d.tenant_user_projections.map((r) => r.user_id).sort(),
    tenants.map((t) => t.id).sort(),
    'Tenant projections',
  );
  for (const p of d.tenant_user_projections)
    eq(
      p.phone,
      tenants.find((t) => t.id === p.user_id)?.phone,
      'Projection phone',
    );
  invariant(
    d.rooms.every((r) => Number(r.max_occupancy) > 1),
    'Roommate vacancy',
  );
  invariant(
    new Set(d.roommate_profiles.map((p) => p.preferred_area)).size >= 10,
    'Preferred area diversity',
  );
  eq(
    d.conversations.filter((c) => c.kind === 'direct').length,
    100,
    'Direct count',
  );
  eq(
    d.conversations.filter((c) => c.context_type === 'contract').length,
    100,
    'Contract group count',
  );
  eq(
    d.conversations.filter((c) => c.context_type === 'building').length,
    15,
    'Building group count',
  );
  const users = byId(d.users);
  for (const c of d.conversations) {
    const cm = d.conversation_members.filter((x) => x.conversation_id === c.id);
    invariant(
      cm.every(
        (x) =>
          x.status === 'active' &&
          x.left_at === null &&
          x.participant_type === 'user' &&
          users.has(str(x, 'user_id')),
      ),
      'Active human members',
    );
    eq(
      new Set(cm.map((x) => x.user_id)).size,
      cm.length,
      'Unique conversation members',
    );
    if (c.kind === 'direct')
      eq(
        c.direct_pair_key,
        cm
          .map((x) => x.user_id)
          .sort()
          .join(':'),
        'Direct pair key',
      );
    if (c.context_type === 'building') {
      const landlordId = b.get(str(c, 'context_id'))?.landlord_id;
      const expected = active
        .filter(
          (a) => rooms.get(str(a, 'room_id'))?.building_id === c.context_id,
        )
        .map((a) => a.tenant_id);
      eq(
        cm.map((x) => x.user_id).sort(),
        [landlordId, ...expected].sort(),
        'Exact building members',
      );
    } else eq(cm.length, 2, 'Direct/contract member count');
    const ordered = cm.sort(
      (a, b) =>
        Number(a.role !== 'admin') - Number(b.role !== 'admin') ||
        String(users.get(str(a, 'user_id'))?.email).localeCompare(
          String(users.get(str(b, 'user_id'))?.email),
        ),
    );
    const messages = d.messages
      .filter((x) => x.conversation_id === c.id)
      .sort((a, b) => Number(a.sequence) - Number(b.sequence));
    eq(messages.length, 100, '100 messages per conversation');
    for (let n = 0; n < 100; n++) {
      const msg = messages[n];
      eq(Number(msg.sequence), n + 1, 'Continuous sequence');
      eq(
        msg.sender_member_id,
        ordered[n % ordered.length].id,
        'Alternating sender',
      );
      invariant(
        msg.content &&
          members.get(str(msg, 'sender_member_id'))?.conversation_id === c.id,
        'Message membership',
      );
      invariant(
        Date.parse(msg.created_at) >= Date.parse(m.anchor) - 60 * 86400000 &&
          Date.parse(msg.created_at) <= Date.parse(m.anchor),
        'Message date window',
      );
      eq(
        msg.sender_name_snapshot,
        members.get(str(msg, 'sender_member_id'))?.display_name,
        'Sender snapshot',
      );
    }
  }
  const meterGroups = new Map<string, SeedRow[]>();
  for (const r of d.meter_readings) {
    const room = rooms.get(str(r, 'room_id'));
    invariant(
      room?.status === 'occupied' &&
        room.landlord_id === r.landlord_id &&
        room.building_id === r.building_id,
      'Meter references active room',
    );
    invariant(
      str(r, 'period') >= '2026-06' && str(r, 'period') <= '2026-11',
      'Meter period',
    );
    const key = r.room_id + ':' + r.type;
    const a = meterGroups.get(key) ?? [];
    a.push(r);
    meterGroups.set(key, a);
  }
  for (const rows of meterGroups.values()) {
    rows.sort((a, b) => str(a, 'period').localeCompare(str(b, 'period')));
    eq(
      rows.map((r) => r.is_baseline),
      [true, ...Array(rows.length - 1).fill(false)],
      'First meter baseline',
    );
    for (let j = 1; j < rows.length; j++) {
      invariant(
        Number(rows[j].current_reading) > Number(rows[j - 1].current_reading),
        'Meter increasing',
      );
      eq(
        Number(rows[j].previous_reading),
        Number(rows[j - 1].current_reading),
        'Meter continuity',
      );
    }
  }
  for (const r of d.issue_reports) {
    const c = contracts.get(str(r, 'contract_id')),
      room = rooms.get(str(r, 'room_id'));
    invariant(
      c?.status === 'active' &&
        c.tenant_id === r.creator_id &&
        c.room_id === r.room_id &&
        room?.building_id === r.building_id,
      'Issue source references',
    );
    invariant(str(r, 'title').startsWith('[perf-test]'), 'Issue title');
    eq(
      r.closed_at !== null,
      ['resolved', 'cancelled'].includes(str(r, 'status')),
      'Issue closure',
    );
  }
  exactCounts(
    d.issue_reports,
    'category',
    Object.fromEntries(
      [
        'PLUMBING',
        'ELECTRICAL',
        'APPLIANCE',
        'STRUCTURAL',
        'SECURITY',
        'OTHER',
      ].map((k) => [k, 50]),
    ),
    'Balanced categories',
  );
  exactCounts(
    d.issue_reports,
    'urgency',
    Object.fromEntries(
      ['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY'].map((k) => [k, 75]),
    ),
    'Balanced urgency',
  );
  invariant(
    d.buildings.every(
      (b) =>
        Date.parse(b.created_at) >= Date.parse(m.anchor) - 90 * 86400000 &&
        Date.parse(b.created_at) <= Date.parse(m.anchor),
    ),
    'Building date window',
  );
  return {
    valid: true,
    counts: m.counts,
    tableDigests: Object.fromEntries(
      Object.entries(d).map(([t, rows]) => [t, digest(rows)]),
    ),
    userReferenceDigest: digest(
      d.users.map((u) => ({ id: u.id, email: u.email, phone: u.phone })),
    ),
    tenancyReferenceDigest: digest([
      ...d.buildings,
      ...d.rooms,
      ...d.contracts,
    ]),
  };
}
