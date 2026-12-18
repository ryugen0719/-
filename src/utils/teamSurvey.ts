import type { CleanReasonTagId, LitterReport } from '../types/litter.ts';
import {
  mergeCoveragePlanExpansion,
  type LatLngPoint,
  type RoadSegment,
  type SegmentSkipReason,
  type SurveyCoveragePlan,
} from './surveyCoveragePlanner.ts';

export type TeamDivisionMode = 'auto_split' | 'free_claim';

export interface TeamMember {
  memberId: string;
  userId?: string;
  displayName: string;
  color: string;
  isHost: boolean;
  online: boolean;
  joinedAt: string;
  lastActiveAt: string;
  lastPosition?: LatLngPoint | null;
}

export interface TeamSegmentState {
  segmentId: string;
  assignedMemberId?: string;
  visited: boolean;
  visitedByMemberId?: string;
  visitedByName?: string;
  visitedAt?: string;
  skipped?: boolean;
  skipReason?: SegmentSkipReason;
  skippedByMemberId?: string;
  skippedByName?: string;
  skippedAt?: string;
  cleanReasonTag?: CleanReasonTagId;
  cleanNote?: string;
}

export interface TeamSurveyRoom {
  code: string;
  name: string;
  hostMemberId: string;
  divisionMode: TeamDivisionMode;
  plan: SurveyCoveragePlan;
  members: TeamMember[];
  segmentStates: Record<string, TeamSegmentState>;
  sharedReports: LitterReport[];
  createdAt: string;
  updatedAt: string;
}

export interface TeamMemberStats {
  memberId: string;
  displayName: string;
  color: string;
  online: boolean;
  isHost: boolean;
  assignedTotal: number;
  assignedRemaining: number;
  completedSegments: number;
  completedMeters: number;
  reportCount: number;
}

export type TeamSegmentAction =
  | {
      type: 'toggle_visited';
      segmentId: string;
      memberId: string;
      nowIso?: string;
    }
  | {
      type: 'complete';
      segmentId: string;
      memberId: string;
      cleanReasonTag?: CleanReasonTagId;
      cleanNote?: string;
      nowIso?: string;
    }
  | {
      type: 'skip';
      segmentId: string;
      memberId: string;
      reason: SegmentSkipReason;
      nowIso?: string;
    }
  | {
      type: 'unskip';
      segmentId: string;
      memberId: string;
      nowIso?: string;
    }
  | {
      type: 'claim';
      segmentId: string;
      memberId: string;
      nowIso?: string;
    }
  | {
      type: 'auto_split';
      nowIso?: string;
    }
  | {
      type: 'set_free_claim';
      nowIso?: string;
    }
  | {
      type: 'mark_near_point';
      segmentIds: string[];
      memberId: string;
      nowIso?: string;
    }
  | {
      type: 'expand_segments';
      incomingPlan: SurveyCoveragePlan;
      nowIso?: string;
    };

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const TEAM_MEMBER_COLORS = [
  '#0F766E',
  '#4F46E5',
  '#D97706',
  '#E11D48',
  '#0284C7',
  '#7C3AED',
] as const;

export function pickMemberColor(index: number): string {
  const safeIdx = Math.abs(Math.floor(index)) % TEAM_MEMBER_COLORS.length;
  return TEAM_MEMBER_COLORS[safeIdx];
}

export function generateRoomCode(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
    out += ROOM_CODE_ALPHABET[idx];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{6}$/.test(cleaned)) return null;
  return cleaned;
}

export function sanitizeDisplayName(raw: string | undefined, fallback = '調査メンバー'): string {
  const trimmed = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return fallback;
  return trimmed.slice(0, 32);
}

export function createInitialSegmentStates(
  plan: SurveyCoveragePlan,
  hostMemberId?: string,
  hostDisplayName?: string,
): Record<string, TeamSegmentState> {
  const states: Record<string, TeamSegmentState> = {};
  for (const seg of plan.segments) {
    states[seg.id] = {
      segmentId: seg.id,
      visited: Boolean(seg.visited && !seg.skipped),
      visitedByMemberId: seg.visited && !seg.skipped ? hostMemberId : undefined,
      visitedByName: seg.visited && !seg.skipped ? hostDisplayName : undefined,
      visitedAt: seg.visited && !seg.skipped ? seg.visitedAt : undefined,
      skipped: Boolean(seg.skipped),
      skipReason: seg.skipped ? seg.skipReason : undefined,
      skippedByMemberId: seg.skipped ? hostMemberId : undefined,
      skippedByName: seg.skipped ? hostDisplayName : undefined,
      skippedAt: seg.skipped ? seg.skippedAt : undefined,
      cleanReasonTag: seg.cleanReasonTag,
      cleanNote: seg.cleanNote,
    };
  }
  return states;
}

/**
 * Evenly partitions all currently unvisited and non-skipped road segments across members
 * into spatially contiguous slices so teammates walk non-overlapping zones of balanced length.
 */
export function autoSplitSegmentsAcrossMembers(
  plan: SurveyCoveragePlan,
  segmentStates: Record<string, TeamSegmentState>,
  members: readonly TeamMember[],
): Record<string, TeamSegmentState> {
  const nextStates: Record<string, TeamSegmentState> = {};
  for (const seg of plan.segments) {
    const existing = segmentStates[seg.id];
    nextStates[seg.id] = existing
      ? { ...existing }
      : {
          segmentId: seg.id,
          visited: Boolean(seg.visited),
          skipped: Boolean(seg.skipped),
        };
  }

  if (members.length === 0) return nextStates;

  const unvisited = [...plan.segments]
    .filter((s) => !nextStates[s.id]?.visited && !nextStates[s.id]?.skipped)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  if (unvisited.length === 0) return nextStates;

  const orderedMembers = [...members].sort((a, b) =>
    a.isHost === b.isHost ? a.joinedAt.localeCompare(b.joinedAt) : a.isHost ? -1 : 1,
  );

  const totalRemainingMeters = unvisited.reduce((sum, s) => sum + Math.max(10, s.lengthMeters), 0);
  const targetPerMember = totalRemainingMeters / orderedMembers.length;

  let memberIdx = 0;
  let accumulatedMeters = 0;

  for (let i = 0; i < unvisited.length; i++) {
    const seg = unvisited[i];
    const segLen = Math.max(10, seg.lengthMeters);
    const remainingSegments = unvisited.length - i;
    const remainingMembers = orderedMembers.length - memberIdx;

    if (
      memberIdx < orderedMembers.length - 1 &&
      accumulatedMeters > 0 &&
      (accumulatedMeters + segLen * 0.5 > targetPerMember ||
        remainingSegments <= remainingMembers - 1)
    ) {
      memberIdx += 1;
      accumulatedMeters = 0;
    }

    const assigned = orderedMembers[memberIdx];
    nextStates[seg.id] = {
      ...nextStates[seg.id],
      assignedMemberId: assigned.memberId,
    };
    accumulatedMeters += segLen;
  }

  return nextStates;
}

export function applyTeamSegmentAction(
  room: TeamSurveyRoom,
  action: TeamSegmentAction,
): TeamSurveyRoom {
  const nowIso = action.nowIso ?? new Date().toISOString();

  if (action.type === 'auto_split') {
    const nextStates = autoSplitSegmentsAcrossMembers(
      room.plan,
      room.segmentStates,
      room.members,
    );
    return {
      ...room,
      divisionMode: 'auto_split',
      segmentStates: nextStates,
      updatedAt: nowIso,
    };
  }

  if (action.type === 'expand_segments') {
    const merged = mergeCoveragePlanExpansion(room.plan, action.incomingPlan);
    if (merged.addedCount === 0) return room;
    const nextStates: Record<string, TeamSegmentState> = { ...room.segmentStates };
    for (const seg of merged.plan.segments) {
      if (!nextStates[seg.id]) {
        nextStates[seg.id] = {
          segmentId: seg.id,
          visited: false,
          skipped: false,
        };
      }
    }
    return {
      ...room,
      plan: mergeTeamPlanWithSegmentStates(merged.plan, nextStates),
      segmentStates: nextStates,
      updatedAt: nowIso,
    };
  }

  if (action.type === 'set_free_claim') {
    const nextStates: Record<string, TeamSegmentState> = {};
    for (const [id, st] of Object.entries(room.segmentStates)) {
      nextStates[id] = st.visited || st.skipped ? { ...st } : { ...st, assignedMemberId: undefined };
    }
    return {
      ...room,
      divisionMode: 'free_claim',
      segmentStates: nextStates,
      updatedAt: nowIso,
    };
  }

  if (action.type === 'mark_near_point') {
    const member = room.members.find((m) => m.memberId === action.memberId);
    if (!member || action.segmentIds.length === 0) return room;

    let changed = false;
    const nextStates: Record<string, TeamSegmentState> = { ...room.segmentStates };
    for (const segId of action.segmentIds) {
      const cur = nextStates[segId];
      if (!cur || cur.visited || cur.skipped) continue;
      nextStates[segId] = {
        ...cur,
        visited: true,
        visitedByMemberId: member.memberId,
        visitedByName: member.displayName,
        visitedAt: nowIso,
      };
      changed = true;
    }
    if (!changed) return room;
    return {
      ...room,
      segmentStates: nextStates,
      plan: mergeTeamPlanWithSegmentStates(room.plan, nextStates),
      updatedAt: nowIso,
    };
  }

  const targetState = room.segmentStates[action.segmentId];
  if (!targetState) return room;
  const member = room.members.find((m) => m.memberId === action.memberId);
  if (!member) return room;

  let updatedState: TeamSegmentState;
  if (action.type === 'complete') {
    updatedState = {
      ...targetState,
      visited: true,
      visitedByMemberId: member.memberId,
      visitedByName: member.displayName,
      visitedAt: nowIso,
      skipped: false,
      skipReason: undefined,
      skippedByMemberId: undefined,
      skippedByName: undefined,
      skippedAt: undefined,
      cleanReasonTag: action.cleanReasonTag ?? targetState.cleanReasonTag,
      cleanNote:
        typeof action.cleanNote === 'string'
          ? action.cleanNote.trim().slice(0, 140) || undefined
          : targetState.cleanNote,
    };
  } else if (action.type === 'skip') {
    updatedState = {
      ...targetState,
      visited: false,
      visitedByMemberId: undefined,
      visitedByName: undefined,
      visitedAt: undefined,
      assignedMemberId: undefined,
      skipped: true,
      skipReason: action.reason,
      skippedByMemberId: member.memberId,
      skippedByName: member.displayName,
      skippedAt: nowIso,
    };
  } else if (action.type === 'unskip') {
    updatedState = {
      ...targetState,
      skipped: false,
      skipReason: undefined,
      skippedByMemberId: undefined,
      skippedByName: undefined,
      skippedAt: undefined,
    };
  } else if (action.type === 'toggle_visited') {
    const nextVisited = !targetState.visited;
    updatedState = {
      ...targetState,
      visited: nextVisited,
      visitedByMemberId: nextVisited ? member.memberId : undefined,
      visitedByName: nextVisited ? member.displayName : undefined,
      visitedAt: nextVisited ? nowIso : undefined,
      skipped: false,
      skipReason: undefined,
      skippedByMemberId: undefined,
      skippedByName: undefined,
      skippedAt: undefined,
    };
  } else {
    const alreadyMine = targetState.assignedMemberId === member.memberId;
    updatedState = {
      ...targetState,
      assignedMemberId: alreadyMine ? undefined : member.memberId,
    };
  }

  const nextStates: Record<string, TeamSegmentState> = {
    ...room.segmentStates,
    [action.segmentId]: updatedState,
  };

  return {
    ...room,
    segmentStates: nextStates,
    plan: mergeTeamPlanWithSegmentStates(room.plan, nextStates),
    updatedAt: nowIso,
  };
}

export function mergeTeamPlanWithSegmentStates(
  plan: SurveyCoveragePlan,
  segmentStates: Record<string, TeamSegmentState>,
): SurveyCoveragePlan {
  return {
    ...plan,
    segments: plan.segments.map((seg) => {
      const st = segmentStates[seg.id];
      if (!st) return seg;
      return {
        ...seg,
        visited: Boolean(st.visited && !st.skipped),
        visitedAt: st.visitedAt,
        skipped: Boolean(st.skipped),
        skipReason: st.skipReason,
        skippedAt: st.skippedAt,
        cleanReasonTag: st.cleanReasonTag,
        cleanNote: st.cleanNote,
      };
    }),
  };
}

export function selectNextSegmentForMember(
  plan: SurveyCoveragePlan,
  segmentStates: Record<string, TeamSegmentState>,
  memberId: string,
): { segment: RoadSegment | null; isOwnAssignment: boolean; isHelpingTeammate: boolean } {
  const ordered = [...plan.segments].sort((a, b) => a.orderIndex - b.orderIndex);
  const isAvailable = (seg: RoadSegment) => {
    const st = segmentStates[seg.id];
    const visited = st?.visited ?? seg.visited;
    const skipped = st?.skipped ?? seg.skipped;
    return !visited && !skipped;
  };

  const ownNext = ordered.find((seg) => {
    const st = segmentStates[seg.id];
    return isAvailable(seg) && st?.assignedMemberId === memberId;
  });
  if (ownNext) {
    return { segment: ownNext, isOwnAssignment: true, isHelpingTeammate: false };
  }

  const unassignedNext = ordered.find((seg) => {
    const st = segmentStates[seg.id];
    return isAvailable(seg) && !st?.assignedMemberId;
  });
  if (unassignedNext) {
    return { segment: unassignedNext, isOwnAssignment: false, isHelpingTeammate: false };
  }

  const helpNext = ordered.find((seg) => isAvailable(seg));
  if (helpNext) {
    return { segment: helpNext, isOwnAssignment: false, isHelpingTeammate: true };
  }

  return { segment: null, isOwnAssignment: false, isHelpingTeammate: false };
}

export function computeTeamMemberStats(
  room: TeamSurveyRoom,
  allReports: readonly LitterReport[],
): TeamMemberStats[] {
  const mergedReports = mergeTeamReports(allReports, room.sharedReports);
  const segById = new Map(room.plan.segments.map((s) => [s.id, s]));

  return room.members.map((member) => {
    let assignedTotal = 0;
    let assignedRemaining = 0;
    let completedSegments = 0;
    let completedMeters = 0;

    for (const seg of room.plan.segments) {
      const st = room.segmentStates[seg.id];
      const visited = Boolean((st?.visited ?? seg.visited) && !(st?.skipped ?? seg.skipped));
      const skipped = Boolean(st?.skipped ?? seg.skipped);
      if (st?.assignedMemberId === member.memberId && !skipped) {
        assignedTotal += 1;
        if (!visited) assignedRemaining += 1;
      }
      if (visited && st?.visitedByMemberId === member.memberId) {
        completedSegments += 1;
        completedMeters += segById.get(seg.id)?.lengthMeters ?? seg.lengthMeters;
      }
    }

    const reportCount = mergedReports.filter(
      (r) =>
        r.status !== 'archived' &&
        (r.userId === member.memberId ||
          (member.userId && r.userId === member.userId) ||
          r.reporterDisplayName === member.displayName),
    ).length;

    return {
      memberId: member.memberId,
      displayName: member.displayName,
      color: member.color,
      online: member.online,
      isHost: member.isHost,
      assignedTotal,
      assignedRemaining,
      completedSegments,
      completedMeters,
      reportCount,
    };
  });
}

export function mergeTeamReports(
  baseReports: readonly LitterReport[],
  teamReports: readonly LitterReport[],
): LitterReport[] {
  if (teamReports.length === 0) return [...baseReports];
  const byId = new Map<string, LitterReport>();
  for (const r of baseReports) {
    byId.set(r.id, r);
  }
  for (const tr of teamReports) {
    if (!byId.has(tr.id)) {
      byId.set(tr.id, tr);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.observedAt.localeCompare(a.observedAt));
}
