import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { Session } from '@supabase/supabase-js';

// DOM 패키지 없이 App의 실제 핸들러를 실행하는 훅 호스트. 자식 화면은 렌더하지 않는다.
const host = vi.hoisted(() => ({
  slots: [] as any[], cursor: 0, effects: [] as (() => void)[],
  auth: null as null | ((event: string, session: Session | null) => void),
}));
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState(initial: any) {
    const i = host.cursor++;
    if (!(i in host.slots)) host.slots[i] = typeof initial === 'function' ? initial() : initial;
    return [host.slots[i], (next: any) => {
      host.slots[i] = typeof next === 'function' ? next(host.slots[i]) : next;
    }];
  },
  useRef(initial: any) {
    const i = host.cursor++;
    return host.slots[i] ??= { current: initial };
  },
  useCallback(callback: any, deps: any[]) {
    const i = host.cursor++;
    const old = host.slots[i];
    if (!old || deps.some((dep, j) => !Object.is(dep, old.deps[j]))) host.slots[i] = { deps, callback };
    return host.slots[i].callback;
  },
  useEffect(effect: () => void | (() => void), deps: any[]) {
    const i = host.cursor++;
    const old = host.slots[i];
    if (!old || deps.some((dep, j) => !Object.is(dep, old.deps[j]))) {
      host.slots[i] = { deps, cleanup: old?.cleanup };
      host.effects.push(() => {
        host.slots[i].cleanup?.();
        host.slots[i].cleanup = effect();
      });
    }
  },
}));
vi.mock('./features/mindmap/MindmapEditor', () => ({ default: () => null }));
vi.mock('./lib/supabase', () => ({ supabase: { auth: {
  getSession: vi.fn(), signOut: vi.fn(),
  onAuthStateChange: vi.fn((callback) => {
    host.auth = callback;
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  }),
} } }));
vi.mock('./data/api', async (original) => ({
  ...await original<typeof import('./data/api')>(),
  listBooks: vi.fn(), createBook: vi.fn(), updateBook: vi.fn(), deleteBook: vi.fn(), getMindmap: vi.fn(),
}));
vi.mock('./lib/localCache', () => ({
  clearUser: vi.fn(), getCachedMap: vi.fn(), listDraftBookIds: vi.fn(), getBooksCache: vi.fn(),
  putBooksCache: vi.fn(), putDraft: vi.fn(), putSaved: vi.fn(),
}));
import App, { nextAccountScope, shouldResetScreen } from './App';
import { supabase } from './lib/supabase';
import * as api from './data/api';
import * as cache from './lib/localCache';
import { demoBooks } from './data/demo';
import Bookshelf from './features/books/Bookshelf';
import BookForm from './features/books/BookForm';
import BookDialog from './features/books/BookDialog';
import BackupPanel from './features/backup/BackupPanel';
import RealMapEditorScreen from './features/mindmap/RealMapEditorScreen';
import AuthScreen from './features/auth/AuthScreen';

const book = { ...demoBooks[0], id: 'a-book', user_id: 'a' };
const input = { title: book.title, author: book.author, spine_color: book.spine_color };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function render() {
  host.cursor = 0;
  const tree = App();
  host.effects.splice(0).forEach((effect) => effect());
  return tree;
}
async function settle() {
  let tree = render();
  for (let i = 0; i < 8; i++) { await Promise.resolve(); tree = render(); }
  return tree;
}
function props(tree: unknown, type: unknown): any {
  if (!tree || typeof tree !== 'object') return null;
  if (Array.isArray(tree)) return tree.map((child) => props(child, type)).find(Boolean) ?? null;
  const element = tree as ReactElement<{ children?: unknown }>;
  if (element.type === type) return element.props;
  return props(element.props?.children, type);
}
function auth(id: string | null, event = 'SIGNED_IN') {
  host.auth!(event, id ? { user: { id } } as Session : null);
}
async function login() {
  render(); auth('a'); return settle();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(supabase!.auth.onAuthStateChange).mockImplementation((callback) => {
    host.auth = callback as typeof host.auth;
    return { data: { subscription: { id: 'test', callback, unsubscribe: vi.fn() } } };
  });
  host.slots = []; host.effects = []; host.cursor = 0; host.auth = null;
  vi.stubGlobal('window', { location: { hash: '#/' }, addEventListener: vi.fn(), removeEventListener: vi.fn(), confirm: vi.fn(() => true) });
  vi.mocked(supabase!.auth.getSession).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.listBooks).mockResolvedValue([book]);
  vi.mocked(cache.getCachedMap).mockResolvedValue({ saved: null, draft: null });
  vi.mocked(cache.getBooksCache).mockResolvedValue(null);
  vi.mocked(cache.listDraftBookIds).mockResolvedValue([]);
  vi.mocked(cache.clearUser).mockResolvedValue();
  vi.mocked(cache.putSaved).mockResolvedValue();
  vi.mocked(cache.putDraft).mockResolvedValue();
  vi.mocked(cache.putBooksCache).mockResolvedValue();
});

describe('화면 초기화 판단', () => {
  it.each([
    [null, 'a', false],
    ['a', null, true],
    ['a', 'b', true],
    ['a', 'a', false],
  ] as const)('%s → %s 초기화: %s', (prevUserId, nextUserId, reset) => {
    expect(shouldResetScreen(prevUserId, nextUserId)).toBe(reset);
    const previous = { userId: prevUserId, generation: 4 };
    const next = nextAccountScope(previous, nextUserId);
    if (prevUserId === nextUserId) expect(next).toBe(previous);
    else expect(next).toEqual({ userId: nextUserId, generation: 5 });
  });

  it.each(['getSession', 'SIGNED_IN', 'PASSWORD_RECOVERY'])('%s 최초 세션은 맵 주소를 유지한다', async (event) => {
    window.location.hash = '#/books/a-book/map';
    if (event === 'getSession') {
      vi.mocked(supabase!.auth.getSession).mockResolvedValueOnce({
        data: { session: { user: { id: 'a' } } as Session }, error: null,
      });
    }
    render();
    if (event !== 'getSession') auth('a', event);
    let tree = await settle();
    expect(window.location.hash).toBe('#/books/a-book/map');
    if (event === 'PASSWORD_RECOVERY') {
      expect(props(tree, AuthScreen).recoveryMode).toBe(true);
      props(tree, AuthScreen).onRecoveryDone();
      tree = await settle();
    }
    expect(props(tree, RealMapEditorScreen).book).toEqual(book);
    auth('a', 'TOKEN_REFRESHED');
    tree = await settle();
    expect(window.location.hash).toBe('#/books/a-book/map');
    expect(props(tree, RealMapEditorScreen).book).toEqual(book);
    expect(api.listBooks).toHaveBeenCalledTimes(1);
    auth(null, 'SIGNED_OUT');
    tree = await settle();
    expect(window.location.hash).toBe('#/');
    expect(props(tree, RealMapEditorScreen)).toBeNull();
    expect(props(tree, AuthScreen)).not.toBeNull();
  });
});

describe('계정 세대', () => {
  it('토큰 갱신은 유지하고 A→B→A 및 로그아웃은 이전 세대를 재사용하지 않는다', () => {
    const a = { userId: 'a', generation: 0 };
    expect(nextAccountScope(a, 'a')).toBe(a);
    const b = nextAccountScope(a, 'b');
    const again = nextAccountScope(b, 'a');
    expect(again).toEqual({ userId: 'a', generation: 2 });
    expect(again).not.toBe(a);
    expect(nextAccountScope(again, null).generation).toBe(3);
  });
  it('토큰 갱신은 편집을 유지하고 계정 전환은 선택·폼·책 목록을 초기화한다', async () => {
    let tree = await login();
    props(tree, Bookshelf).onOpenBook(book, null);
    tree = render();
    props(tree, BookDialog).onEdit(book);
    auth('a', 'TOKEN_REFRESHED');
    tree = await settle();
    expect(props(tree, BookForm).book).toEqual(book);
    expect(api.listBooks).toHaveBeenCalledTimes(1);
    vi.mocked(api.listBooks).mockReturnValue(new Promise(() => {}));
    window.location.hash = '#/books/a-book/map';
    auth('b'); tree = await settle();
    expect(props(tree, BookForm)).toBeNull();
    expect(props(tree, BookDialog)).toBeNull();
    expect(props(tree, Bookshelf)).toBeNull(); // 새 계정 목록 로딩 중
    expect(window.location.hash).toBe('#/');
  });
  it.each(['resolve', 'reject'] as const)('이전 목록의 늦은 %s가 새 계정 목록/오류를 덮어쓰지 않는다', async (outcome) => {
    const pending = deferred<typeof book[]>();
    vi.mocked(api.listBooks).mockReturnValueOnce(pending.promise);
    await login();
    vi.mocked(api.listBooks).mockResolvedValue([]);
    auth('b'); await settle();
    if (outcome === 'resolve') pending.resolve([book]); else pending.reject(new TypeError('offline'));
    const tree = await settle();
    expect(props(tree, Bookshelf).books).toEqual([]);
    expect(props(tree, Bookshelf).addDisabled).toBe(false);
    expect(cache.getBooksCache).not.toHaveBeenCalled();
  });
  it('오프라인 캐시를 기다리는 동안 계정이 바뀌어도 이전 책장을 복원하지 않는다', async () => {
    const pending = deferred<Awaited<ReturnType<typeof cache.getBooksCache>>>();
    vi.mocked(api.listBooks).mockRejectedValueOnce(new TypeError('offline'));
    vi.mocked(cache.getBooksCache).mockReturnValueOnce(pending.promise);
    await login();
    vi.mocked(api.listBooks).mockResolvedValue([]);
    auth('b'); await settle();
    pending.resolve({ books: [book], cachedAt: 'old' });
    expect(props(await settle(), Bookshelf).books).toEqual([]);
  });
  it.each(['resolve', 'reject'] as const)('이전 책 추가의 %s/finally가 새 계정의 진행 중 폼에 영향을 주지 않는다', async (outcome) => {
    const pending = deferred<Awaited<ReturnType<typeof api.createBook>>>();
    vi.mocked(api.createBook).mockReturnValueOnce(pending.promise).mockReturnValue(new Promise(() => {}));
    let tree = await login();
    props(tree, Bookshelf).onAdd(); tree = render();
    props(tree, BookForm).onSubmit(input); await settle();
    vi.mocked(api.listBooks).mockResolvedValue([]);
    auth('b'); tree = await settle();
    props(tree, Bookshelf).onAdd(); tree = render();
    props(tree, BookForm).onSubmit(input); await settle();
    if (outcome === 'resolve') pending.resolve({ book, map_version: 1 }); else pending.reject(new Error('old failure'));
    tree = await settle();
    expect(props(tree, BookForm).busy).toBe(true);
    expect(props(tree, BookForm).errorMessage).toBeNull();
    expect(props(tree, Bookshelf).books).toEqual([]);
  });
  it('수정 전 캐시 조회 중 전환되면 다음 서버 쓰기를 시작하지 않는다', async () => {
    const pending = deferred<Awaited<ReturnType<typeof cache.getCachedMap>>>();
    vi.mocked(cache.getCachedMap).mockReturnValueOnce(pending.promise);
    let tree = await login();
    props(tree, Bookshelf).onOpenBook(book, null); tree = render();
    props(tree, BookDialog).onEdit(book); tree = render();
    props(tree, BookForm).onSubmit({ ...input, title: 'changed' });
    auth('b'); await settle(); pending.resolve({ saved: null, draft: null }); await settle();
    expect(api.getMindmap).not.toHaveBeenCalled();
    expect(api.updateBook).not.toHaveBeenCalled();
  });
  it('삭제 전 맵 조회 중 전환되면 삭제 RPC를 시작하지 않는다', async () => {
    const pending = deferred<Awaited<ReturnType<typeof api.getMindmap>>>();
    vi.mocked(api.getMindmap).mockReturnValueOnce(pending.promise);
    let tree = await login();
    props(tree, Bookshelf).onOpenBook(book, null); tree = render();
    props(tree, BookDialog).onDelete(book.id); await settle();
    auth('b'); await settle(); pending.resolve({ nodes: [], version: 1, updated_at: '' }); await settle();
    expect(api.deleteBook).not.toHaveBeenCalled();
  });
  it('이전 백업 완료 콜백과 초안 확인은 새 계정 작업을 시작하지 않는다', async () => {
    const tree = await login();
    const oldBackup = props(tree, BackupPanel);
    auth('b'); await settle();
    const count = vi.mocked(api.listBooks).mock.calls.length;
    oldBackup.onImported();
    expect(await oldBackup.checkUnsavedChanges()).toBe(true);
    await expect(oldBackup.loadSnapshot()).rejects.toThrow('계정이 변경');
    await expect(oldBackup.importData({})).rejects.toThrow('계정이 변경');
    expect(api.listBooks).toHaveBeenCalledTimes(count);
  });
  it.each(['resolve', 'reject'] as const)('맵 캐시 갱신의 늦은 %s는 이전 캐시도 쓰거나 비우지 않는다', async (outcome) => {
    const pending = deferred<Awaited<ReturnType<typeof api.getMindmap>>>();
    vi.mocked(api.getMindmap).mockReturnValueOnce(pending.promise);
    vi.mocked(api.updateBook).mockResolvedValueOnce({ status: 'conflict', book, map_version: 2 });
    let tree = await login();
    props(tree, Bookshelf).onOpenBook(book, null); tree = render();
    props(tree, BookDialog).onEdit(book); tree = render();
    props(tree, BookForm).onSubmit(input); await settle();
    expect(api.getMindmap).toHaveBeenCalledTimes(1);
    auth('b'); await settle();
    if (outcome === 'resolve') pending.resolve({ nodes: [], version: 2, updated_at: '' });
    else pending.reject(new Error('old failure'));
    await settle();
    expect(cache.putSaved).not.toHaveBeenCalled();
  });
  it.each(['update', 'delete'] as const)('%s의 늦은 충돌 응답은 새 계정의 목록·선택·오류를 변경하지 않는다', async (operation) => {
    const pending = deferred<{ status: 'conflict'; book: typeof book; map_version: number }>();
    vi.mocked(api.getMindmap).mockResolvedValue({ nodes: [], version: 1, updated_at: '' });
    vi.mocked(api.updateBook).mockReturnValueOnce(pending.promise);
    vi.mocked(api.deleteBook).mockReturnValueOnce(pending.promise);
    let tree = await login();
    props(tree, Bookshelf).onOpenBook(book, null); tree = render();
    if (operation === 'update') {
      props(tree, BookDialog).onEdit(book); tree = render();
      props(tree, BookForm).onSubmit(input);
    } else props(tree, BookDialog).onDelete(book.id);
    await settle();
    vi.mocked(api.listBooks).mockResolvedValue([]);
    auth('b'); await settle();
    pending.resolve({ status: 'conflict', book, map_version: 2 }); tree = await settle();
    expect(props(tree, Bookshelf).books).toEqual([]);
    expect(props(tree, BookDialog)).toBeNull();
    expect(props(tree, BookForm)).toBeNull();
    expect(cache.putSaved).not.toHaveBeenCalled();
  });
  it('늦은 초기 세션 응답은 더 최근 인증 알림을 덮어쓰지 않는다', async () => {
    const pending = deferred<Awaited<ReturnType<NonNullable<typeof supabase>['auth']['getSession']>>>();
    vi.mocked(supabase!.auth.getSession).mockReturnValueOnce(pending.promise);
    await login();
    auth(null, 'SIGNED_OUT'); await settle();
    pending.resolve({ data: { session: { user: { id: 'a' } } as Session }, error: null });
    const tree = await settle();
    expect(props(tree, Bookshelf)).toBeNull();
    expect(api.listBooks).toHaveBeenCalledTimes(1);
  });
  it('A→B→A로 돌아와도 첫 A의 응답과 finally는 새 로딩을 끝내지 않는다', async () => {
    const pending = deferred<typeof book[]>();
    vi.mocked(api.listBooks).mockReturnValueOnce(pending.promise).mockReturnValue(new Promise(() => {}));
    await login(); auth('b'); await settle(); auth('a'); await settle();
    pending.resolve([book]);
    expect(props(await settle(), Bookshelf)).toBeNull();
  });
  it('정상 로그아웃은 미저장 초안 경고와 clearUser를 유지한다', async () => {
    vi.mocked(cache.listDraftBookIds).mockResolvedValue(['draft']);
    vi.mocked(supabase!.auth.signOut).mockImplementation(async () => {
      auth(null, 'SIGNED_OUT');
      return { error: null };
    });
    const tree = await login();
    props(props(tree, 'header').children, 'button').onClick();
    const loggedOut = await settle();
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('초안 1권'));
    expect(cache.clearUser).toHaveBeenCalledWith('a');
    expect(props(loggedOut, Bookshelf)).toBeNull();
  });
  it('로그아웃 초안 조회 중 전환되면 새 계정을 로그아웃시키지 않는다', async () => {
    const pending = deferred<string[]>();
    vi.mocked(cache.listDraftBookIds).mockReturnValueOnce(pending.promise);
    const tree = await login();
    // 책장 헤더의 로그아웃 버튼
    const header = props(tree, 'header');
    props(header.children, 'button').onClick();
    auth('b'); await settle(); pending.resolve(['draft']); await settle();
    expect(supabase!.auth.signOut).not.toHaveBeenCalled();
    expect(cache.clearUser).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
  });
});
