import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadImageBlob, getImageFilename } from './exportImage';

describe('getImageFilename', () => {
  it('책 제목과 한글·이모지를 보존한다', () => {
    expect(getImageFilename('어린 왕자 🌟')).toBe('어린 왕자 🌟.png');
  });

  it('Windows·macOS에서 사용할 수 없는 문자를 제거한다', () => {
    expect(getImageFilename('책\\/제:*?"<>|목')).toBe('책제목.png');
  });

  it('모든 제어 문자를 제거한다', () => {
    const controls = Array.from({ length: 160 }, (_, code) => code)
      .filter((code) => code < 32 || code >= 127)
      .map((code) => String.fromCharCode(code)).join('');
    expect(getImageFilename(`책${controls}제목`)).toBe('책제목.png');
  });

  it.each(['  책 제목...  ', '\t책 제목. . \n', '책 제목'])('앞뒤 공백·끝의 점을 없앤다: %j', (title) => {
    expect(getImageFilename(title)).toBe('책 제목.png');
  });

  it.each(['', ' \t\n ', '...', '\\/:*?"<>|', ' . . '])('이름이 비면 기본 이름을 쓴다: %j', (title) => {
    expect(getImageFilename(title)).toBe('독서노트-맵.png');
  });

  it('확장자를 제외한 제목을 80자로 제한한다', () => {
    expect(getImageFilename('가'.repeat(81))).toBe(`${'가'.repeat(80)}.png`);
    expect(getImageFilename('나'.repeat(80))).toBe(`${'나'.repeat(80)}.png`);
  });

  it('잘린 위치에 생기는 공백·점도 제거한다', () => {
    expect(getImageFilename(`${'가'.repeat(78)} .뒤`)).toBe(`${'가'.repeat(78)}.png`);
  });

  it('80자 경계의 이모지도 온전하게 보존한다', () => {
    expect(getImageFilename(`${'가'.repeat(79)}📚끝`)).toBe(`${'가'.repeat(79)}📚.png`);
  });
});

describe('downloadImageBlob', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function setup(fail = false) {
    vi.useFakeTimers();
    const link = {
      href: '', download: '', remove: vi.fn(),
      click: vi.fn(() => { if (fail) throw new Error('다운로드 실패'); }),
    };
    const createElement = vi.fn(() => link);
    const appendChild = vi.fn();
    vi.stubGlobal('document', { createElement, body: { appendChild } });
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mindmap');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    return { link, createElement, appendChild, create, revoke };
  }

  it('Blob URL과 지정한 파일명으로 내려받고 URL과 링크를 정리한다', () => {
    const { link, createElement, appendChild, create, revoke } = setup();
    const blob = new Blob(['png'], { type: 'image/png' });
    downloadImageBlob(blob, '책 제목.png');
    expect(create).toHaveBeenCalledWith(blob);
    expect(createElement).toHaveBeenCalledWith('a');
    expect(link.href).toBe('blob:mindmap');
    expect(link.download).toBe('책 제목.png');
    expect(appendChild).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledOnce();
    expect(link.remove).toHaveBeenCalledOnce();
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:mindmap');
  });

  it('다운로드에 실패해도 링크와 URL을 정리한다', () => {
    const { link, revoke } = setup(true);
    expect(() => downloadImageBlob(new Blob(), '제목.png')).toThrow('다운로드 실패');
    expect(link.remove).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:mindmap');
  });
});
