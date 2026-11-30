export class ApiError extends Error {
  code: string
  status: number

  constructor(message: string, code: string, status: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const resp = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  })
  return parse<T>(resp)
}

// send posts a raw body: FormData sets its own content type, a string or Blob takes the one given.
export async function send<T>(path: string, body: FormData | Blob | string, contentType?: string): Promise<T> {
  const resp = await fetch(path, { method: 'POST', headers: contentType ? { 'Content-Type': contentType } : undefined, body, credentials: 'same-origin' })
  return parse<T>(resp)
}

async function parse<T>(resp: Response): Promise<T> {
  const text = await resp.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  if (!resp.ok) {
    const err = (data as { error?: { message?: string; code?: string } } | null)?.error
    throw new ApiError(err?.message ?? `HTTP ${resp.status}`, err?.code ?? 'http_error', resp.status)
  }
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}

export type Level = 'deny' | 'read' | 'comment' | 'write' | 'full'

export const levelRank: Record<Level, number> = { deny: 0, read: 1, comment: 2, write: 3, full: 4 }

export const atLeast = (l: Level | undefined, need: Level) => !!l && levelRank[l] >= levelRank[need]

export interface AiPreset {
  id: string
  label: string
  instruction: string
  output: 'replace' | 'below' | 'diagram'
}

export interface Me {
  authenticated: boolean
  local_mode: boolean
  ai_enabled: boolean
  // ai_actions are the server's AI presets, set with GREYDOC_AI_ACTIONS.
  ai_actions?: AiPreset[] | null
  login_url: string
  id?: string
  username?: string
  display_name?: string
  groups?: string[]
  admin?: boolean
  prefs?: Prefs
}

// Prefs are the editor preferences stored on the account.
export interface Prefs {
  default_mode?: 'live' | 'editor' | 'split' | 'preview'
  live_style?: 'document' | 'obsidian'
  paper_size?: 'a4' | 'letter'
  // list_view is how the home page shows documents and folders.
  list_view?: 'list' | 'grid'
  // doc_tree and grid_view turn on the document tree and the grid view. Both are off without a value.
  doc_tree?: 'on' | 'off'
  grid_view?: 'on' | 'off'
}

export const treeOn = (me: Me | null) => me?.prefs?.doc_tree === 'on'
export const gridOn = (me: Me | null) => me?.prefs?.grid_view === 'on'

// setPrefs merges the given preferences. An empty string removes one.
export const setPrefs = (p: { [K in keyof Prefs]: Prefs[K] | '' }) => api.patch<{ prefs: Prefs }>('/api/me/prefs', p)

export interface User {
  id: string
  username: string
  display_name: string
}

export interface Group {
  id: string
  name: string
  description: string
  // oidc_group is empty when admins manage the members in greydoc.
  oidc_group: string
  created_at: string
  member_count: number
  note_count: number
  // members holds the first few members, in the group list only.
  members?: User[]
}

export interface GroupRef {
  id: string
  name: string
}

export interface NoteSummary {
  id: string
  alias: string
  title: string
  description: string
  tags: string[]
  owner: string
  owner_id: string
  updated_at: string
  visited_at?: string
  pinned: boolean
  snippet?: string
  view_count: number
  slides: boolean
  folder_id?: string
  folder_name?: string
  // preview is the start of the text, sent when the list asks with preview=1.
  preview?: string
}

export interface Folder {
  id: string
  parent_id?: string
  owner_id?: string
  name: string
  created_at: string
  updated_at: string
}

export interface FolderSummary {
  id: string
  parent_id?: string
  name: string
  owner: string
  owner_id?: string
  updated_at: string
  has_children: boolean
  items: number
}

export interface FolderRef {
  id: string
  name: string
}

export interface FolderView {
  folder: Folder
  level: Level
  path: FolderRef[]
  children: FolderSummary[]
  owner?: User
  // root_owner_id owns the top folder of the path. The breadcrumb starts at My documents when it is the viewer.
  root_owner_id?: string
}

export interface Note {
  id: string
  alias: string
  title: string
  description: string
  tags: string[]
  agent_policy: AgentPolicy
  view_count: number
  slides: boolean
  created_at: string
  updated_at: string
  level: Level
  content?: string
  aliases?: { name: string; primary: boolean }[]
  owner?: User
  folder_id?: string
  // folder is set when the viewer can open the document's folder.
  folder?: FolderRef
}

export type AgentPolicy = 'none' | 'read' | 'suggest' | 'edit'

export interface TagCount {
  tag: string
  count: number
}

export const setSlug = (alias: string, slug: string) =>
  api.put<{ alias: string; aliases: { name: string; primary: boolean }[] }>('/api/notes/' + encodeURIComponent(alias) + '/slug', { slug })

export const duplicateNote = (alias: string) => api.post<Note>('/api/notes/' + encodeURIComponent(alias) + '/duplicate')

export const noteTitle = (n: { title: string; alias: string }) => n.title || 'Untitled'

// shareParam is the view-only token: from a short /v/<token> address, or from ?share= in older links.
export function shareParam(): string | null {
  const short = /^\/v\/([^/]+)/.exec(location.pathname)
  return short ? decodeURIComponent(short[1]) : new URLSearchParams(location.search).get('share')
}

export function withShare(path: string): string {
  const share = shareParam()
  if (!share) return path
  return path + (path.includes('?') ? '&' : '?') + 'share=' + encodeURIComponent(share)
}
