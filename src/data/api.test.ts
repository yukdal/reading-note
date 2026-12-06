import { describe, expect, it } from 'vitest';
import { classifyError } from './api';

describe('classifyError', () => {
  it.each([undefined, 401, 503])('재시도 가능한 인증 통신 오류는 네트워크 안내를 준다 (status=%s)', (status) => {
    expect(classifyError({ name: 'AuthRetryableFetchError', status })).toEqual({
      kind: 'network', message: '인터넷 연결을 확인하고 다시 시도해 주세요.',
    });
  });

  it.each([
    [{ name: 'AuthSessionMissingError' }, 'auth', '로그인이 만료되었습니다. 다시 로그인해 주세요.'],
    [{ status: 401 }, 'auth', '로그인이 만료되었습니다. 다시 로그인해 주세요.'],
    [{ code: 'PGRST301' }, 'auth', '로그인이 만료되었습니다. 다시 로그인해 주세요.'],
    [{ code: '42501' }, 'forbidden', '이 작업을 수행할 권한이 없습니다.'],
    [{ code: '22023' }, 'validation', '입력값을 확인해 주세요.'],
    [{ code: '23514' }, 'validation', '입력값을 확인해 주세요.'],
    [{ code: 'P0002' }, 'not_found', '대상을 찾을 수 없습니다.'],
    [{ message: 'Failed to fetch' }, 'network', '인터넷 연결을 확인하고 다시 시도해 주세요.'],
  ])('분류와 안내 문구가 일치한다: %j', (error, kind, message) => {
    expect(classifyError(error)).toEqual({ kind, message });
  });
  it('TypeError(fetch 실패)는 network', () => {
    expect(classifyError(new TypeError('Failed to fetch')).kind).toBe('network');
  });

  it('AbortError는 network', () => {
    expect(classifyError(new DOMException('aborted', 'AbortError')).kind).toBe('network');
  });

  it('HTTP 401은 auth', () => {
    expect(classifyError({ status: 401, message: 'JWT expired' }).kind).toBe('auth');
  });

  it('PGRST301(JWT 만료)은 auth', () => {
    expect(classifyError({ code: 'PGRST301', message: 'JWT expired' }).kind).toBe('auth');
  });

  it('42501은 forbidden', () => {
    expect(classifyError({ code: '42501', message: '내 책이 아닙니다' }).kind).toBe('forbidden');
  });

  it('22023은 validation', () => {
    expect(classifyError({ code: '22023', message: '검증 실패' }).kind).toBe('validation');
  });

  it('23514(체크 제약 위반)은 validation', () => {
    expect(classifyError({ code: '23514', message: '제약 위반' }).kind).toBe('validation');
  });

  it('P0002는 not_found', () => {
    expect(classifyError({ code: 'P0002', message: '책을 찾을 수 없습니다' }).kind).toBe('not_found');
  });

  it('알 수 없는 코드는 unknown이지만 메시지는 보존', () => {
    const r = classifyError({ message: '이상한 오류' });
    expect(r.kind).toBe('unknown');
    expect(r.message).toBe('이상한 오류');
  });

  it('아무 정보 없는 값도 unknown으로 떨어짐(메시지는 한국어 기본값)', () => {
    expect(classifyError(null).kind).toBe('unknown');
    expect(classifyError(undefined).kind).toBe('unknown');
  });
});
