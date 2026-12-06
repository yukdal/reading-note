import { describe, expect, it, vi } from 'vitest';
vi.mock('./MindmapEditor', () => ({ default: () => null }));
import { confirmEditorNavigation } from './RealMapEditorScreen';

describe('편집 화면 이동 확인 (책장 복귀와 보기 전환 공통)', () => {
  it('저장 완료 상태는 확인 없이 이동한다', () => {
    const confirm = vi.fn();
    expect(confirmEditorNavigation('saved', null, confirm)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
  it.each(['pending', 'saving', 'error', 'conflict'] as const)('%s 상태는 확인을 취소하면 이동하지 않는다', (state) => {
    const confirm = vi.fn(() => false);
    expect(confirmEditorNavigation(state, null, confirm)).toBe(false);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('아직 저장되지 않은 편집'));
    confirm.mockReturnValue(true);
    expect(confirmEditorNavigation(state, null, confirm)).toBe(true);
  });
  it('초안 저장도 실패했으면 보존을 약속하지 않고 유실 가능성을 알린다', () => {
    const confirm = vi.fn(() => false);
    expect(confirmEditorNavigation('error', 'disk full', confirm)).toBe(false);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('편집 내용이 사라질 수 있습니다'));
  });
});
