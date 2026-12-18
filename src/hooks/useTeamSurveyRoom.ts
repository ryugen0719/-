import { useCallback, useEffect, useRef, useState } from 'react';
import type { LitterReport } from '../types/litter';
import type { LatLngPoint, SurveyCoveragePlan } from '../utils/surveyCoveragePlanner';
import {
  normalizeRoomCode,
  sanitizeDisplayName,
  type TeamSegmentAction,
  type TeamSurveyRoom,
} from '../utils/teamSurvey';
import { saveCloudTeamSurvey } from '../lib/firebase';

const MEMBER_ID_STORAGE_KEY = 'machitrace_team_member_id_v1';
const DISPLAY_NAME_STORAGE_KEY = 'machitrace_team_display_name_v1';
const ACTIVE_ROOM_STORAGE_KEY = 'machitrace_active_team_room_v1';

function getOrCreateMemberId(): string {
  try {
    const existing = window.localStorage.getItem(MEMBER_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{3,80}$/.test(existing)) return existing;
    const created = `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    window.localStorage.setItem(MEMBER_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function loadSavedDisplayName(): string {
  try {
    return window.localStorage.getItem(DISPLAY_NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function loadSavedRoomCode(): string | null {
  try {
    const saved = window.localStorage.getItem(ACTIVE_ROOM_STORAGE_KEY);
    return saved ? normalizeRoomCode(saved) : null;
  } catch {
    return null;
  }
}

function readUrlRoomCode(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('room');
    return raw ? normalizeRoomCode(raw) : null;
  } catch {
    return null;
  }
}

function updateUrlRoomParam(code: string | null) {
  try {
    const url = new URL(window.location.href);
    if (code) {
      url.searchParams.set('room', code);
    } else {
      url.searchParams.delete('room');
    }
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore history API errors in sandboxed frames
  }
}

export interface UseTeamSurveyRoomOptions {
  signedInUserId?: string;
  signedInDisplayName?: string;
  onRoomJoined?: (room: TeamSurveyRoom) => void;
  onToast?: (msg: string) => void;
}

export function useTeamSurveyRoom({
  signedInUserId,
  signedInDisplayName,
  onRoomJoined,
  onToast,
}: UseTeamSurveyRoomOptions) {
  const [memberId] = useState<string>(() => getOrCreateMemberId());
  const [preferredName, setPreferredName] = useState<string>(
    () => loadSavedDisplayName() || signedInDisplayName || '',
  );
  const [room, setRoom] = useState<TeamSurveyRoom | null>(null);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => readUrlRoomCode());
  const [connectionState, setConnectionState] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const activeCodeRef = useRef<string | null>(null);
  const onRoomJoinedRef = useRef(onRoomJoined);
  const onToastRef = useRef(onToast);

  useEffect(() => {
    onRoomJoinedRef.current = onRoomJoined;
    onToastRef.current = onToast;
  }, [onRoomJoined, onToast]);

  // Sync preferred name when user signs in and hasn't customized a team nickname
  useEffect(() => {
    if (signedInDisplayName && !preferredName) {
      setPreferredName(signedInDisplayName);
    }
  }, [signedInDisplayName, preferredName]);

  const persistDisplayName = useCallback((name: string) => {
    const clean = sanitizeDisplayName(name, '');
    setPreferredName(clean);
    try {
      if (clean) window.localStorage.setItem(DISPLAY_NAME_STORAGE_KEY, clean);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const syncCloudSummaryIfHost = useCallback(
    (updatedRoom: TeamSurveyRoom) => {
      if (!signedInUserId) return;
      const host = updatedRoom.members.find((m) => m.memberId === updatedRoom.hostMemberId);
      if (!host || host.userId !== signedInUserId) return;
      const visitedSegments = Object.values(updatedRoom.segmentStates).filter((s) => s.visited).length;
      void saveCloudTeamSurvey({
        roomCode: updatedRoom.code,
        name: updatedRoom.name,
        hostUserId: signedInUserId,
        hostDisplayName: host.displayName,
        divisionMode: updatedRoom.divisionMode,
        memberCount: updatedRoom.members.length,
        totalSegments: updatedRoom.plan.segments.length,
        visitedSegments,
        totalLengthMeters: updatedRoom.plan.totalLengthMeters,
      }).catch(() => {
        // Non-blocking cloud history sync
      });
    },
    [signedInUserId],
  );

  // Connect / maintain WebSocket for the active room
  useEffect(() => {
    const code = room?.code ?? null;
    activeCodeRef.current = code;

    if (!code) {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setConnectionState('idle');
      return;
    }

    let cancelled = false;

    const connect = () => {
      if (cancelled || activeCodeRef.current !== code) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/team-survey?code=${encodeURIComponent(code)}&memberId=${encodeURIComponent(memberId)}`;
      setConnectionState(reconnectAttemptsRef.current > 0 ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled) return;
        reconnectAttemptsRef.current = 0;
        setConnectionState('connected');
      };

      ws.onmessage = (event) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            room?: TeamSurveyRoom;
            error?: string;
          };
          if ((msg.type === 'room:init' || msg.type === 'room:state') && msg.room) {
            setRoom(msg.room);
          } else if (msg.type === 'room:error' && msg.error) {
            setError(msg.error);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (cancelled || activeCodeRef.current !== code) return;
        wsRef.current = null;
        reconnectAttemptsRef.current += 1;
        const delayMs = Math.min(8000, 800 * Math.pow(1.6, reconnectAttemptsRef.current - 1));
        setConnectionState('reconnecting');
        reconnectTimerRef.current = window.setTimeout(() => {
          // Re-sync full state via REST on reconnect, then re-open WebSocket
          fetch(`/api/team-surveys/${encodeURIComponent(code)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((json: { room?: TeamSurveyRoom } | null) => {
              if (!cancelled && json?.room) {
                setRoom(json.room);
              }
            })
            .catch(() => {})
            .finally(() => {
              if (!cancelled) connect();
            });
        }, delayMs);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [room?.code, memberId]);

  // Auto-rejoin previously active room on reload (or if URL ?room= matches saved membership)
  useEffect(() => {
    const urlCode = readUrlRoomCode();
    const savedCode = loadSavedRoomCode();
    const targetCode = urlCode ?? savedCode;
    if (!targetCode) return;

    let cancelled = false;
    fetch(`/api/team-surveys/${encodeURIComponent(targetCode)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { room?: TeamSurveyRoom } | null) => {
        if (cancelled) return;
        if (!json?.room) {
          if (savedCode === targetCode) {
            try {
              window.localStorage.removeItem(ACTIVE_ROOM_STORAGE_KEY);
            } catch {
              // Ignore
            }
          }
          return;
        }
        const alreadyMember = json.room.members.some((m) => m.memberId === memberId);
        if (alreadyMember) {
          setRoom(json.room);
          setPendingInviteCode(null);
          onRoomJoinedRef.current?.(json.room);
        } else if (urlCode) {
          // Opened via ?room=CODE invite link as a new teammate -> prompt for nickname
          setPendingInviteCode(urlCode);
        }
      })
      .catch(() => {
        // Offline or unreachable
      });

    return () => {
      cancelled = true;
    };
  }, [memberId]);

  const createRoom = useCallback(
    async (
      plan: SurveyCoveragePlan,
      displayName: string,
      initialReports?: LitterReport[],
    ): Promise<TeamSurveyRoom | null> => {
      setBusy(true);
      setError(null);
      try {
        const cleanName = sanitizeDisplayName(displayName || preferredName, '調査リーダー');
        persistDisplayName(cleanName);
        const resp = await fetch('/api/team-surveys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            plan,
            memberId,
            displayName: cleanName,
            userId: signedInUserId,
            initialReports,
          }),
        });
        const json = (await resp.json()) as { room?: TeamSurveyRoom; error?: string };
        if (!resp.ok || !json.room) {
          throw new Error(json.error || '調査ルームの作成に失敗しました。');
        }
        setRoom(json.room);
        setPendingInviteCode(null);
        try {
          window.localStorage.setItem(ACTIVE_ROOM_STORAGE_KEY, json.room.code);
        } catch {
          // Ignore
        }
        updateUrlRoomParam(json.room.code);
        syncCloudSummaryIfHost(json.room);
        onRoomJoinedRef.current?.(json.room);
        onToastRef.current?.(`複数人調査ルーム（${json.room.code}）を作成しました。`);
        return json.room;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '調査ルームの作成に失敗しました。';
        setError(msg);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [memberId, preferredName, persistDisplayName, signedInUserId, syncCloudSummaryIfHost],
  );

  const joinRoom = useCallback(
    async (rawCode: string, displayName: string): Promise<TeamSurveyRoom | null> => {
      const code = normalizeRoomCode(rawCode);
      if (!code) {
        setError('招待コードは6文字の英数字で入力してください。');
        return null;
      }
      setBusy(true);
      setError(null);
      try {
        const cleanName = sanitizeDisplayName(displayName || preferredName, '調査メンバー');
        persistDisplayName(cleanName);
        const resp = await fetch(`/api/team-surveys/${encodeURIComponent(code)}/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            memberId,
            displayName: cleanName,
            userId: signedInUserId,
          }),
        });
        const json = (await resp.json()) as { room?: TeamSurveyRoom; error?: string };
        if (!resp.ok || !json.room) {
          throw new Error(json.error || '調査ルームに参加できませんでした。');
        }
        setRoom(json.room);
        setPendingInviteCode(null);
        try {
          window.localStorage.setItem(ACTIVE_ROOM_STORAGE_KEY, json.room.code);
        } catch {
          // Ignore
        }
        updateUrlRoomParam(json.room.code);
        onRoomJoinedRef.current?.(json.room);
        onToastRef.current?.(`「${json.room.name}」の複数人調査に参加しました。`);
        return json.room;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '調査ルームに参加できませんでした。';
        setError(msg);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [memberId, preferredName, persistDisplayName, signedInUserId],
  );

  const leaveRoom = useCallback(() => {
    setRoom(null);
    setPendingInviteCode(null);
    setError(null);
    try {
      window.localStorage.removeItem(ACTIVE_ROOM_STORAGE_KEY);
    } catch {
      // Ignore
    }
    updateUrlRoomParam(null);
    onToastRef.current?.('複数人調査ルームから退出しました。');
  }, []);

  const sendSegmentAction = useCallback(
    async (action: TeamSegmentAction) => {
      const code = activeCodeRef.current;
      if (!code) return;

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'segment:action', action }));
      } else {
        try {
          const resp = await fetch(`/api/team-surveys/${encodeURIComponent(code)}/action`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind: 'segment_action', action }),
          });
          const json = (await resp.json()) as { room?: TeamSurveyRoom };
          if (resp.ok && json.room) {
            setRoom(json.room);
            syncCloudSummaryIfHost(json.room);
          }
        } catch {
          // Retry on next reconnect
        }
      }
    },
    [syncCloudSummaryIfHost],
  );

  const broadcastReport = useCallback(async (report: LitterReport) => {
    const code = activeCodeRef.current;
    if (!code) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'report:add', report }));
    } else {
      try {
        const resp = await fetch(`/api/team-surveys/${encodeURIComponent(code)}/action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'report_add', report }),
        });
        const json = (await resp.json()) as { room?: TeamSurveyRoom };
        if (resp.ok && json.room) setRoom(json.room);
      } catch {
        // Non-fatal
      }
    }
  }, []);

  const broadcastLocation = useCallback(
    (position: LatLngPoint) => {
      const code = activeCodeRef.current;
      if (!code) return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'member:location', position }));
      }
    },
    [],
  );

  // Sync cloud host summary cleanly when visited segment count or member count changes
  const visitedCount = room
    ? Object.values(room.segmentStates).filter((s) => s.visited).length
    : 0;
  const memberCount = room?.members.length ?? 0;
  const divisionMode = room?.divisionMode;

  useEffect(() => {
    if (!room) return;
    syncCloudSummaryIfHost(room);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.code, visitedCount, memberCount, divisionMode]);

  const currentMember = room?.members.find((m) => m.memberId === memberId) ?? null;

  return {
    memberId,
    preferredName,
    setPreferredName: persistDisplayName,
    room,
    currentMember,
    pendingInviteCode,
    clearPendingInviteCode: () => setPendingInviteCode(null),
    connectionState,
    busy,
    error,
    clearError: () => setError(null),
    createRoom,
    joinRoom,
    leaveRoom,
    sendSegmentAction,
    broadcastReport,
    broadcastLocation,
  };
}
