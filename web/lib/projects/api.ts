'use client';

import { useMeetingStore } from '@/lib/store/useMeetingStore';

export interface ProjectSummary {
  id: string;
  name: string;
  description: string | null;
  colorIndex: number;
  role?: 'owner' | 'member';
  accessCode?: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  meetingCount: number;
  lastMeetingAt: string | null;
  openActionItemCount: number;
}

export interface UnassignedSummary {
  meetingCount: number;
  lastMeetingAt: string | null;
  openActionItemCount: number;
}

export interface ProjectMeetingItem {
  id: string;
  title: string;
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number;
  status: string;
  source?: 'browser' | 'bot';
  speakers: string[];
  trustSummary: { verifiedCount: number; totalCount: number };
  shareStatus: 'active' | 'expired' | 'revoked' | 'none';
  shareToken: string | null;
  decisionsCount: number;
  actionsCount: number;
}

export function getGatewayUrl(): string {
  return process.env.NEXT_PUBLIC_GATEWAY_URL || 'http://localhost:8080';
}

export function getClientAuthHeaders(): Record<string, string> {
  const token = useMeetingStore.getState().ownerToken;
  if (token) return { 'x-owner-token': token };
  if (typeof document !== 'undefined') {
    for (const part of document.cookie.split(';')) {
      const [k, ...rest] = part.trim().split('=');
      if (k === 'wrapup_owner_token' && rest.length > 0) {
        return { 'x-owner-token': decodeURIComponent(rest.join('=')) };
      }
    }
  }
  return {};
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getGatewayUrl()}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...getClientAuthHeaders(),
      ...(init?.headers ?? {})
    }
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    const err = new Error(body.message || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = body.code;
    throw err;
  }
  return (await res.json()) as T;
}

export function fetchProjects(includeArchived = false) {
  return apiFetch<{ projects: ProjectSummary[]; unassigned: UnassignedSummary }>(
    `/projects${includeArchived ? '?includeArchived=true' : ''}`
  );
}

export function fetchProject(id: string) {
  return apiFetch<ProjectSummary>(`/projects/${encodeURIComponent(id)}`);
}

export function createProjectApi(body: {
  name: string;
  description?: string | null;
  colorIndex?: number;
}) {
  return apiFetch<ProjectSummary>('/projects', {
    method: 'POST',
    body: JSON.stringify(body)
  });
}

export function updateProjectApi(
  id: string,
  body: { name?: string; description?: string | null; colorIndex?: number; archived?: boolean }
) {
  return apiFetch<ProjectSummary>(`/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body)
  });
}

export function deleteProjectApi(id: string, mode: 'unassign' | 'deleteMeetings') {
  return apiFetch<{ deleted: boolean; mode: string }>(
    `/projects/${encodeURIComponent(id)}?mode=${mode}`,
    { method: 'DELETE' }
  );
}

export function fetchProjectMeetings(
  id: string,
  params?: { sort?: 'recent' | 'oldest' | 'title'; q?: string; limit?: number; offset?: number }
) {
  const sp = new URLSearchParams();
  if (params?.sort) sp.set('sort', params.sort);
  if (params?.q) sp.set('q', params.q);
  if (params?.limit) sp.set('limit', String(params.limit));
  if (params?.offset) sp.set('offset', String(params.offset));
  const qs = sp.toString();
  return apiFetch<{ items: ProjectMeetingItem[]; total: number }>(
    `/projects/${encodeURIComponent(id)}/meetings${qs ? `?${qs}` : ''}`
  );
}

export function bulkMoveMeetingsApi(meetingIds: string[], projectId: string | null) {
  return apiFetch<{ movedCount: number; previousProjectIds: Record<string, string | null> }>(
    '/projects/move',
    {
      method: 'POST',
      body: JSON.stringify({ meetingIds, projectId })
    }
  );
}

export function deleteMeetingApi(meetingId: string) {
  return apiFetch<{ deleted: boolean; meetingId: string }>(
    `/meetings/${encodeURIComponent(meetingId)}`,
    { method: 'DELETE' }
  );
}

export function fetchWorkspaceKeyApi() {
  return apiFetch<{ key: string }>('/workspace/key');
}

export function restoreWorkspaceKeyApi(key: string) {
  return apiFetch<{ restored: boolean }>('/workspace/restore', {
    method: 'POST',
    body: JSON.stringify({ key })
  });
}

export function joinProjectByCodeApi(code: string) {
  return apiFetch<{
    joined: boolean;
    role: 'owner' | 'member';
    project: { id: string; name: string; description: string | null; colorIndex: number };
  }>('/projects/join', {
    method: 'POST',
    body: JSON.stringify({ code })
  });
}

export function regenerateAccessCodeApi(projectId: string) {
  return apiFetch<{ accessCode: string }>(
    `/projects/${encodeURIComponent(projectId)}/access-code/regenerate`,
    { method: 'POST' }
  );
}

export interface BotSessionView {
  id: string;
  meetingId: string;
  meetUrl: string;
  botName: string;
  status: 'joining' | 'waiting_admission' | 'joined' | 'reconnecting' | 'ended' | 'failed';
  audioConfirmed: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  participantsMeta: Array<{ name: string; role?: string }>;
  joinedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export function joinBotApi(body: {
  meetUrl: string;
  title?: string;
  projectId?: string | null;
}) {
  return apiFetch<{ bot: BotSessionView; meetingId: string; deduplicated: boolean }>(
    '/bots/join',
    {
      method: 'POST',
      body: JSON.stringify(body)
    }
  );
}

export function fetchBotsApi(projectId?: string) {
  return apiFetch<{ bots: BotSessionView[] }>(
    `/bots${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ''}`
  );
}

export function fetchBotStatusApi(botId: string) {
  return apiFetch<BotSessionView>(`/bots/${encodeURIComponent(botId)}`);
}

export interface BotTranscriptSegment {
  id: string;
  speaker: string;
  speakerId: string;
  channel: 'mic' | 'tab';
  startMs: number;
  endMs: number | null;
  text: string;
  isFinal?: boolean;
}

export function fetchBotTranscriptApi(botId: string) {
  return apiFetch<{ bot: BotSessionView; segments: BotTranscriptSegment[]; streamToken?: string }>(
    `/bots/${encodeURIComponent(botId)}/transcript`
  );
}

export function leaveBotApi(botId: string) {
  return apiFetch<{ left: boolean; bot: BotSessionView | null }>(
    `/bots/${encodeURIComponent(botId)}/leave`,
    { method: 'POST' }
  );
}
