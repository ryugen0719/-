import fs from 'node:fs';
import path from 'node:path';
import type { Server as HttpServer } from 'node:http';
import type { Express, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type { LitterReport } from '../src/types/litter.ts';
import type { LatLngPoint, SurveyCoveragePlan } from '../src/utils/surveyCoveragePlanner.ts';
import {
  applyTeamSegmentAction,
  autoSplitSegmentsAcrossMembers,
  createInitialSegmentStates,
  generateRoomCode,
  normalizeRoomCode,
  pickMemberColor,
  sanitizeDisplayName,
  type TeamMember,
  type TeamSegmentAction,
  type TeamSurveyRoom,
} from '../src/utils/teamSurvey.ts';

const MAX_ROOMS = 60;
const MAX_MEMBERS_PER_ROOM = 20;
const MAX_SHARED_REPORTS = 300;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const MEMBER_ID_REGEX = /^[a-zA-Z0-9_-]{3,80}$/;

interface SocketClient {
  ws: WebSocket;
  roomCode: string;
  memberId: string;
}

function isValidMemberId(id: unknown): id is string {
  return typeof id === 'string' && MEMBER_ID_REGEX.test(id);
}

function isValidLatLng(val: unknown): val is LatLngPoint {
  if (!val || typeof val !== 'object') return false;
  const o = val as Record<string, unknown>;
  return (
    typeof o.lat === 'number' &&
    typeof o.lng === 'number' &&
    Number.isFinite(o.lat) &&
    Number.isFinite(o.lng) &&
    o.lat >= -90 &&
    o.lat <= 90 &&
    o.lng >= -180 &&
    o.lng <= 180
  );
}

function sanitizeSharedReport(raw: unknown): LitterReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || r.id.length < 3 || r.id.length > 100) return null;
  if (typeof r.latitude !== 'number' || typeof r.longitude !== 'number') return null;
  if (!Number.isFinite(r.latitude) || !Number.isFinite(r.longitude)) return null;
  if (typeof r.category !== 'string' || typeof r.quantityLevel !== 'string') return null;

  const nowIso = new Date().toISOString();
  return {
    id: r.id,
    userId: typeof r.userId === 'string' ? r.userId.slice(0, 100) : 'team-member',
    anonymousReporterId:
      typeof r.anonymousReporterId === 'string' ? r.anonymousReporterId.slice(0, 32) : 'SURV-TEAM',
    reporterDisplayName: sanitizeDisplayName(
      typeof r.reporterDisplayName === 'string' ? r.reporterDisplayName : undefined,
      '調査メンバー',
    ),
    latitude: r.latitude,
    longitude: r.longitude,
    category: r.category as LitterReport['category'],
    subCategory: typeof r.subCategory === 'string' ? r.subCategory.slice(0, 80) : undefined,
    count: typeof r.count === 'number' && Number.isFinite(r.count) ? r.count : null,
    quantityLevel: r.quantityLevel as LitterReport['quantityLevel'],
    shotScale:
      r.shotScale === 'closeup' || r.shotScale === 'medium' || r.shotScale === 'wide'
        ? r.shotScale
        : undefined,
    countType:
      r.countType === 'measured' || r.countType === 'estimated' || r.countType === 'visual'
        ? r.countType
        : 'visual',
    condition:
      r.condition === 'scattered' || r.condition === 'concentrated' || r.condition === 'piled'
        ? r.condition
        : 'scattered',
    environment:
      typeof r.environment === 'string' ? (r.environment as LitterReport['environment']) : 'road',
    spotType:
      typeof r.spotType === 'string' ? (r.spotType as LitterReport['spotType']) : undefined,
    areaId: typeof r.areaId === 'string' ? r.areaId.slice(0, 64) : 'area-default',
    comment: typeof r.comment === 'string' ? r.comment.slice(0, 500) : '',
    imageUrl:
      typeof r.imageUrl === 'string' && r.imageUrl.startsWith('http') && r.imageUrl.length <= 600
        ? r.imageUrl
        : undefined,
    photoHash:
      typeof r.photoHash === 'string' && /^[a-f0-9]{64}$/i.test(r.photoHash)
        ? r.photoHash.toLowerCase()
        : undefined,
    observedAt: typeof r.observedAt === 'string' ? r.observedAt.slice(0, 40) : nowIso,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt.slice(0, 40) : nowIso,
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt.slice(0, 40) : nowIso,
    status:
      r.status === 'published' || r.status === 'verified' || r.status === 'flagged'
        ? r.status
        : 'published',
    revisionCount: typeof r.revisionCount === 'number' ? Math.max(0, r.revisionCount) : 0,
    hasTrashBin: typeof r.hasTrashBin === 'boolean' ? r.hasTrashBin : undefined,
    nearDrain: typeof r.nearDrain === 'boolean' ? r.nearDrain : undefined,
    hasShrubs: typeof r.hasShrubs === 'boolean' ? r.hasShrubs : undefined,
    hasFence: typeof r.hasFence === 'boolean' ? r.hasFence : undefined,
    footTraffic:
      r.footTraffic === 'low' || r.footTraffic === 'medium' || r.footTraffic === 'high'
        ? r.footTraffic
        : undefined,
    cleanupState:
      r.cleanupState === 'before_cleanup' ||
      r.cleanupState === 'after_cleanup' ||
      r.cleanupState === 'routine'
        ? r.cleanupState
        : 'routine',
    contextTags: Array.isArray(r.contextTags)
      ? (r.contextTags
          .filter((t): t is string => typeof t === 'string' && t.length <= 32)
          .slice(0, 6) as LitterReport['contextTags'])
      : undefined,
    surveyPlanId: typeof r.surveyPlanId === 'string' ? r.surveyPlanId.slice(0, 64) : undefined,
    segmentId: typeof r.segmentId === 'string' ? r.segmentId.slice(0, 64) : undefined,
    source: 'cloud',
  };
}

function validatePlanPayload(raw: unknown): SurveyCoveragePlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<SurveyCoveragePlan>;
  if (!p.boundary || !Array.isArray(p.segments) || p.segments.length === 0 || p.segments.length > 260) {
    return null;
  }
  return {
    id: typeof p.id === 'string' ? p.id.slice(0, 64) : `plan-${Date.now()}`,
    areaGroupId: typeof p.areaGroupId === 'string' ? p.areaGroupId.slice(0, 64) : undefined,
    roundNumber: typeof p.roundNumber === 'number' && p.roundNumber >= 1 ? Math.round(p.roundNumber) : 1,
    name: sanitizeDisplayName(p.name, '複数人調査ルート'),
    boundary: p.boundary,
    source: p.source === 'osm_roads' ? 'osm_roads' : 'grid_fallback',
    sourceNote: typeof p.sourceNote === 'string' ? p.sourceNote.slice(0, 200) : undefined,
    segments: p.segments.map((s, idx) => ({
      id: typeof s.id === 'string' ? s.id.slice(0, 64) : `seg-${idx + 1}`,
      name: sanitizeDisplayName(s.name, `区間 ${idx + 1}`),
      highway: typeof s.highway === 'string' ? s.highway.slice(0, 32) : 'footway',
      points: Array.isArray(s.points) ? s.points.filter(isValidLatLng) : [],
      lengthMeters: Math.max(5, Math.round(Number(s.lengthMeters) || 30)),
      midpoint: isValidLatLng(s.midpoint) ? s.midpoint : { lat: 35.6138, lng: 139.6285 },
      orderIndex: typeof s.orderIndex === 'number' ? s.orderIndex : idx + 1,
      bearingLabel: typeof s.bearingLabel === 'string' ? s.bearingLabel.slice(0, 8) : '北',
      visited: Boolean(s.visited && !s.skipped),
      visitedAt: typeof s.visitedAt === 'string' ? s.visitedAt.slice(0, 40) : undefined,
      skipped: Boolean(s.skipped),
      skipReason:
        s.skipReason === 'construction' ||
        s.skipReason === 'private' ||
        s.skipReason === 'unsafe' ||
        s.skipReason === 'other'
          ? s.skipReason
          : undefined,
      skippedAt: typeof s.skippedAt === 'string' ? s.skippedAt.slice(0, 40) : undefined,
      cleanReasonTag:
        s.cleanReasonTag === 'high_visibility' ||
        s.cleanReasonTag === 'recent_cleanup' ||
        s.cleanReasonTag === 'has_bin' ||
        s.cleanReasonTag === 'low_traffic'
          ? s.cleanReasonTag
          : undefined,
      cleanNote: typeof s.cleanNote === 'string' ? s.cleanNote.slice(0, 140) : undefined,
    })),
    totalLengthMeters: Math.max(10, Math.round(Number(p.totalLengthMeters) || 100)),
    estimatedWalkMinutes: Math.max(1, Math.round(Number(p.estimatedWalkMinutes) || 10)),
    createdAt: typeof p.createdAt === 'string' ? p.createdAt.slice(0, 40) : new Date().toISOString(),
  };
}

export class TeamSurveyHub {
  private rooms = new Map<string, TeamSurveyRoom>();
  private clientsByRoom = new Map<string, Set<SocketClient>>();
  private persistencePath: string;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(storageDir: string) {
    this.persistencePath = path.join(storageDir, 'team-surveys.json');
    this.loadFromDisk();
  }

  private loadFromDisk() {
    try {
      if (!fs.existsSync(this.persistencePath)) return;
      const raw = fs.readFileSync(this.persistencePath, 'utf-8');
      const parsed = JSON.parse(raw) as TeamSurveyRoom[];
      if (!Array.isArray(parsed)) return;
      const cutoff = Date.now() - ROOM_TTL_MS;
      for (const room of parsed) {
        if (!room || !room.code || !room.plan) continue;
        const ts = Date.parse(room.updatedAt || room.createdAt || '');
        if (Number.isFinite(ts) && ts < cutoff) continue;
        // Mark members offline on fresh server boot until sockets connect
        const hydrated: TeamSurveyRoom = {
          ...room,
          members: (room.members ?? []).map((m) => ({ ...m, online: false })),
        };
        this.rooms.set(room.code, hydrated);
      }
    } catch {
      // Ignore corrupt cache and start clean
    }
  }

  private schedulePersist() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        const dir = path.dirname(this.persistencePath);
        fs.mkdirSync(dir, { recursive: true });
        const cutoff = Date.now() - ROOM_TTL_MS;
        const active: TeamSurveyRoom[] = [];
        for (const [code, room] of this.rooms.entries()) {
          const ts = Date.parse(room.updatedAt || room.createdAt || '');
          if (Number.isFinite(ts) && ts < cutoff) {
            this.rooms.delete(code);
          } else {
            active.push(room);
          }
        }
        fs.writeFileSync(this.persistencePath, JSON.stringify(active), 'utf-8');
      } catch {
        // Non-fatal persistence error
      }
    }, 400);
  }

  private pruneIfNeeded() {
    if (this.rooms.size < MAX_ROOMS) return;
    const sorted = Array.from(this.rooms.values()).sort((a, b) =>
      a.updatedAt.localeCompare(b.updatedAt),
    );
    while (this.rooms.size >= MAX_ROOMS && sorted.length > 0) {
      const oldest = sorted.shift();
      if (oldest) this.rooms.delete(oldest.code);
    }
  }

  private broadcastRoom(room: TeamSurveyRoom, excludeWs?: WebSocket) {
    const clients = this.clientsByRoom.get(room.code);
    if (!clients || clients.size === 0) return;
    const payload = JSON.stringify({ type: 'room:state', room });
    for (const client of clients) {
      if (client.ws === excludeWs) continue;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  private refreshOnlineStatus(code: string) {
    const room = this.rooms.get(code);
    if (!room) return;
    const clients = this.clientsByRoom.get(code);
    const onlineIds = new Set<string>();
    if (clients) {
      for (const c of clients) {
        if (c.ws.readyState === WebSocket.OPEN) {
          onlineIds.add(c.memberId);
        }
      }
    }
    const updated: TeamSurveyRoom = {
      ...room,
      members: room.members.map((m) => ({
        ...m,
        online: onlineIds.has(m.memberId),
      })),
    };
    this.rooms.set(code, updated);
    this.broadcastRoom(updated);
  }

  createRoom(params: {
    plan: SurveyCoveragePlan;
    hostMemberId: string;
    hostDisplayName: string;
    hostUserId?: string;
    initialReports?: LitterReport[];
  }): TeamSurveyRoom {
    this.pruneIfNeeded();
    let code = generateRoomCode();
    let guard = 0;
    while (this.rooms.has(code) && guard < 30) {
      code = generateRoomCode();
      guard += 1;
    }

    const nowIso = new Date().toISOString();
    const hostName = sanitizeDisplayName(params.hostDisplayName, '調査リーダー');
    const host: TeamMember = {
      memberId: params.hostMemberId,
      userId: params.hostUserId,
      displayName: hostName,
      color: pickMemberColor(0),
      isHost: true,
      online: true,
      joinedAt: nowIso,
      lastActiveAt: nowIso,
    };

    const segmentStates = createInitialSegmentStates(params.plan, host.memberId, host.displayName);

    const sharedReports: LitterReport[] = [];
    if (Array.isArray(params.initialReports)) {
      for (const rawRep of params.initialReports.slice(0, MAX_SHARED_REPORTS)) {
        const clean = sanitizeSharedReport(rawRep);
        if (clean && !sharedReports.some((r) => r.id === clean.id)) {
          sharedReports.push(clean);
        }
      }
    }

    const room: TeamSurveyRoom = {
      code,
      name: params.plan.name,
      hostMemberId: host.memberId,
      divisionMode: 'free_claim',
      plan: params.plan,
      members: [host],
      segmentStates,
      sharedReports,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.rooms.set(code, room);
    this.schedulePersist();
    return room;
  }

  getRoom(rawCode: string): TeamSurveyRoom | null {
    const code = normalizeRoomCode(rawCode);
    if (!code) return null;
    return this.rooms.get(code) ?? null;
  }

  joinRoom(params: {
    code: string;
    memberId: string;
    displayName: string;
    userId?: string;
  }): { ok: true; room: TeamSurveyRoom } | { ok: false; error: string; status: number } {
    const code = normalizeRoomCode(params.code);
    if (!code) {
      return { ok: false, error: '招待コードは6文字の英数字で入力してください。', status: 400 };
    }
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: '指定された招待コードの調査ルームが見つかりません。', status: 404 };
    }

    const nowIso = new Date().toISOString();
    const cleanName = sanitizeDisplayName(params.displayName, '調査メンバー');
    const existingIdx = room.members.findIndex((m) => m.memberId === params.memberId);

    let nextMembers: TeamMember[];
    let isNewMember = false;

    if (existingIdx >= 0) {
      nextMembers = room.members.map((m, idx) =>
        idx === existingIdx
          ? {
              ...m,
              displayName: cleanName,
              userId: params.userId ?? m.userId,
              online: true,
              lastActiveAt: nowIso,
            }
          : m,
      );
    } else {
      if (room.members.length >= MAX_MEMBERS_PER_ROOM) {
        return {
          ok: false,
          error: `1つの調査ルームに参加できるのは最大${MAX_MEMBERS_PER_ROOM}名までです。`,
          status: 409,
        };
      }
      isNewMember = true;
      const newMember: TeamMember = {
        memberId: params.memberId,
        userId: params.userId,
        displayName: cleanName,
        color: pickMemberColor(room.members.length),
        isHost: false,
        online: true,
        joinedAt: nowIso,
        lastActiveAt: nowIso,
      };
      nextMembers = [...room.members, newMember];
    }

    let nextSegmentStates = room.segmentStates;
    // If room is already in auto_split mode and a new teammate joined, rebalance remaining streets
    if (isNewMember && room.divisionMode === 'auto_split') {
      nextSegmentStates = autoSplitSegmentsAcrossMembers(room.plan, room.segmentStates, nextMembers);
    }

    const updated: TeamSurveyRoom = {
      ...room,
      members: nextMembers,
      segmentStates: nextSegmentStates,
      updatedAt: nowIso,
    };

    this.rooms.set(code, updated);
    this.broadcastRoom(updated);
    this.schedulePersist();
    return { ok: true, room: updated };
  }

  applyAction(
    rawCode: string,
    action: TeamSegmentAction,
  ): { ok: true; room: TeamSurveyRoom } | { ok: false; error: string } {
    const code = normalizeRoomCode(rawCode);
    if (!code) return { ok: false, error: '無効なルームコードです。' };
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: '調査ルームが見つかりません。' };

    if (action.type === 'expand_segments') {
      const sanitizedPlan = validatePlanPayload(action.incomingPlan);
      if (!sanitizedPlan) {
        return { ok: false, error: '追加する道路データが不正です。' };
      }
      const updated = applyTeamSegmentAction(room, {
        ...action,
        incomingPlan: sanitizedPlan,
      });
      this.rooms.set(code, updated);
      this.broadcastRoom(updated);
      this.schedulePersist();
      return { ok: true, room: updated };
    }

    const updated = applyTeamSegmentAction(room, action);
    this.rooms.set(code, updated);
    this.broadcastRoom(updated);
    this.schedulePersist();
    return { ok: true, room: updated };
  }

  addSharedReport(rawCode: string, rawReport: unknown): TeamSurveyRoom | null {
    const code = normalizeRoomCode(rawCode);
    if (!code) return null;
    const room = this.rooms.get(code);
    if (!room) return null;
    const clean = sanitizeSharedReport(rawReport);
    if (!clean) return null;

    // Idempotent check
    if (room.sharedReports.some((r) => r.id === clean.id)) {
      return room;
    }

    const nextReports = [clean, ...room.sharedReports].slice(0, MAX_SHARED_REPORTS);
    const updated: TeamSurveyRoom = {
      ...room,
      sharedReports: nextReports,
      updatedAt: new Date().toISOString(),
    };
    this.rooms.set(code, updated);
    this.broadcastRoom(updated);
    this.schedulePersist();
    return updated;
  }

  updateMemberLocation(rawCode: string, memberId: string, position: LatLngPoint): TeamSurveyRoom | null {
    const code = normalizeRoomCode(rawCode);
    if (!code) return null;
    const room = this.rooms.get(code);
    if (!room) return null;
    if (!room.members.some((m) => m.memberId === memberId)) return null;

    const nowIso = new Date().toISOString();
    const updated: TeamSurveyRoom = {
      ...room,
      members: room.members.map((m) =>
        m.memberId === memberId ? { ...m, lastPosition: position, lastActiveAt: nowIso } : m,
      ),
      updatedAt: nowIso,
    };
    this.rooms.set(code, updated);
    this.broadcastRoom(updated);
    return updated;
  }

  mountExpressRoutes(app: Express) {
    app.post('/api/team-surveys', (req: Request, res: Response) => {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body) {
        res.status(400).json({ error: 'リクエストデータが不足しています。' });
        return;
      }
      const plan = validatePlanPayload(body.plan);
      if (!plan) {
        res.status(400).json({ error: '有効な調査ルートを作成してからルームを発行してください。' });
        return;
      }
      if (!isValidMemberId(body.memberId)) {
        res.status(400).json({ error: 'メンバー識別子が不正です。' });
        return;
      }

      const room = this.createRoom({
        plan,
        hostMemberId: body.memberId,
        hostDisplayName:
          typeof body.displayName === 'string' ? body.displayName : '調査リーダー',
        hostUserId: typeof body.userId === 'string' ? body.userId.slice(0, 128) : undefined,
        initialReports: Array.isArray(body.initialReports)
          ? (body.initialReports as LitterReport[])
          : undefined,
      });

      res.status(201).json({ room });
    });

    app.get('/api/team-surveys/:code', (req: Request, res: Response) => {
      const room = this.getRoom(String(req.params.code ?? ''));
      if (!room) {
        res.status(404).json({ error: '指定された招待コードの調査ルームが見つかりません。' });
        return;
      }
      res.json({ room });
    });

    app.post('/api/team-surveys/:code/join', (req: Request, res: Response) => {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || !isValidMemberId(body.memberId)) {
        res.status(400).json({ error: 'メンバー情報が不足しています。' });
        return;
      }
      const result = this.joinRoom({
        code: String(req.params.code ?? ''),
        memberId: body.memberId,
        displayName: typeof body.displayName === 'string' ? body.displayName : '調査メンバー',
        userId: typeof body.userId === 'string' ? body.userId.slice(0, 128) : undefined,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json({ room: result.room });
    });

    app.post('/api/team-surveys/:code/action', (req: Request, res: Response) => {
      const code = String(req.params.code ?? '');
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body.kind !== 'string') {
        res.status(400).json({ error: '操作内容が不正です。' });
        return;
      }

      if (body.kind === 'segment_action' && body.action && typeof body.action === 'object') {
        const result = this.applyAction(code, body.action as TeamSegmentAction);
        if (!result.ok) {
          res.status(404).json({ error: result.error });
          return;
        }
        res.json({ room: result.room });
        return;
      }

      if (body.kind === 'report_add') {
        const room = this.addSharedReport(code, body.report);
        if (!room) {
          res.status(400).json({ error: '調査報告の共有に失敗しました。' });
          return;
        }
        res.json({ room });
        return;
      }

      if (body.kind === 'location' && isValidMemberId(body.memberId) && isValidLatLng(body.position)) {
        const room = this.updateMemberLocation(code, body.memberId, body.position);
        if (!room) {
          res.status(404).json({ error: '調査ルームが見つかりません。' });
          return;
        }
        res.json({ room });
        return;
      }

      res.status(400).json({ error: '未対応の操作種別です。' });
    });
  }

  attachWebSocketServer(httpServer: HttpServer) {
    const wss = new WebSocketServer({ server: httpServer, path: '/ws/team-survey' });

    wss.on('connection', (ws, req) => {
      const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
      const code = normalizeRoomCode(parsedUrl.searchParams.get('code') ?? '');
      const memberId = parsedUrl.searchParams.get('memberId') ?? '';

      if (!code || !isValidMemberId(memberId)) {
        ws.send(JSON.stringify({ type: 'room:error', error: 'ルーム接続パラメータが不正です。' }));
        ws.close(1008, 'Invalid params');
        return;
      }

      const room = this.rooms.get(code);
      if (!room) {
        ws.send(JSON.stringify({ type: 'room:error', error: '調査ルームが見つかりません。' }));
        ws.close(1008, 'Room not found');
        return;
      }

      const client: SocketClient = { ws, roomCode: code, memberId };
      let set = this.clientsByRoom.get(code);
      if (!set) {
        set = new Set();
        this.clientsByRoom.set(code, set);
      }
      set.add(client);

      this.refreshOnlineStatus(code);
      const latestRoom = this.rooms.get(code);
      if (latestRoom && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'room:init', room: latestRoom }));
      }

      ws.on('message', (rawBuf) => {
        try {
          const text = typeof rawBuf === 'string' ? rawBuf : rawBuf.toString('utf-8');
          if (text.length > 100_000) return;
          const msg = JSON.parse(text) as Record<string, unknown>;
          if (msg.type === 'ping') {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'pong' }));
            }
            return;
          }
          if (msg.type === 'segment:action' && msg.action && typeof msg.action === 'object') {
            this.applyAction(code, msg.action as TeamSegmentAction);
            return;
          }
          if (msg.type === 'report:add' && msg.report) {
            this.addSharedReport(code, msg.report);
            return;
          }
          if (msg.type === 'member:location' && isValidLatLng(msg.position)) {
            this.updateMemberLocation(code, memberId, msg.position);
            return;
          }
        } catch {
          // Ignore malformed client WS messages
        }
      });

      ws.on('close', () => {
        const roomSet = this.clientsByRoom.get(code);
        if (roomSet) {
          roomSet.delete(client);
          if (roomSet.size === 0) {
            this.clientsByRoom.delete(code);
          }
        }
        this.refreshOnlineStatus(code);
      });
    });

    return wss;
  }
}
