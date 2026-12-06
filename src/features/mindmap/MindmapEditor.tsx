import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import MindElixir from 'mind-elixir';
import { ko } from 'mind-elixir/i18n';
import 'mind-elixir/style.css';
import type { MindmapNode } from '../../types';
import { fromMindElixir, toMindElixir } from './mindElixirAdapter';
import { NoteEditor, TextColorPicker } from './NodeExtras';
import { getZoomCenter } from './zoom';
import { downloadImageBlob, getImageFilename } from './exportImage';
import {
  addChild as addChildNode,
  addSibling as addSiblingNode,
  deleteBranch,
  deleteConfirmMessage,
  needsDeleteConfirm,
  setColor as setColorNode,
  setNote,
  setTextColor,
  toggleCollapsed,
  validateNodes,
} from './model';

interface MindmapEditorProps {
  nodes: MindmapNode[];
  onChange: (nodes: MindmapNode[]) => void;
  readOnly?: boolean;
}

const ZOOM_STEP = 0.1;

export default function MindmapEditor({ nodes, onChange, readOnly = false }: MindmapEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mindRef = useRef<MindElixir | null>(null);
  const initializedMindRef = useRef<MindElixir | null>(null);
  // MindmapEditor가 마지막으로 화면에 반영한 nodes. 내가 onChange로 올려보낸 참조가
  // 그대로 props.nodes로 돌아오면 이미 화면이 그 상태이므로 다시 그리지 않는다
  // (무한 루프 방지 + 드래그/편집 중 선택이 리셋되는 것을 막는다).
  const lastSyncedRef = useRef<MindmapNode[]>(nodes);
  const [ready, setReady] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportingMindRef = useRef<MindElixir | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [noteOpenId, setNoteOpenId] = useState<string | null>(null);
  // 휴대폰 도구막대의 팝오버(글씨색/보기)는 한 번에 하나만 연다.
  const [openPopover, setOpenPopover] = useState<'color' | 'view' | null>(null);
  const viewOptionsId = useId();
  // 다시 그리기 직전의 선택을 기억하기 위한 최신값(렌더 사이 클로저가 오래된 값을 보지 않게).
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const rootId = nodes.find((n) => n.parentId === null)?.id;

    const mind = new MindElixir({
      el,
      direction: MindElixir.SIDE,
      // scaleFit도 같은 원점을 사용해야 다음 scale에서 비대칭 맵이 튀지 않는다.
      alignment: 'nodes',
      theme: {
        ...MindElixir.THEME,
        name: 'Reading Note',
        cssVar: {
          ...MindElixir.THEME.cssVar,
          '--bgcolor': '#fafbfd',
          '--root-radius': '18px',
          '--main-radius': '12px',
          '--node-gap-x': '40px',
          '--node-gap-y': '16px',
          '--main-gap-x': '70px',
          '--main-gap-y': '24px',
          '--selected': '#2563eb',
        },
      },
      editable: !readOnly,
      toolBar: false, // 자체 버튼 툴바를 따로 둔다
      // 빈 곳을 왼쪽 버튼으로 끌면 맵이 움직이게 한다. 여러 항목 고르기 상자는 오른쪽 버튼 끌기로 넘긴다.
      mouseSelectionButton: 2,
      newTopicName: '', // 라이브러리가 만드는 새 노드도 빈 글로 시작(모델 규칙과 통일)
      contextMenu: { locale: ko },
      before: {
        // 중심 노드는 책 제목과 같아야 하므로 inline 편집기를 열지 않는다.
        beginEdit: (target) => target?.nodeObj.id !== rootId,
      },
    });

    mind.bus.addListener('operation', () => {
      let converted: MindmapNode[] | null = null;
      try {
        converted = fromMindElixir(mind.getData(), lastSyncedRef.current);
      } catch {
        converted = null;
      }
      if (converted && validateNodes(converted).ok) {
        lastSyncedRef.current = converted;
        onChange(converted);
      } else {
        // 검증 실패(예: 중심 노드 삭제 시도) → 마지막 정상 상태로 화면을 되돌림
        mind.diffRefresh(toMindElixir(lastSyncedRef.current));
      }
    });
    mind.bus.addListener('selectNodes', (selected) => setSelectedId(selected[0]?.id ?? null));
    mind.bus.addListener('unselectNodes', () => setSelectedId(null));
    mind.bus.addListener('selectNewNode', (newNode) => setSelectedId(newNode.id));

    mindRef.current = mind;
    lastSyncedRef.current = nodes;
    // 초기화가 끝나기 전에 화면을 벗어나면(언마운트) 이미 destroy된 맵을 건드리지 않게 한다.
    let alive = true;
    mind.init(toMindElixir(nodes)).then(() => {
      if (!alive) return;
      initializedMindRef.current = mind;
      setReady(true);
      // 레이아웃이 끝난 뒤 한 박자 늦춰 전체 가지가 보이게 화면 맞춤(기존 "화면 맞춤" 버튼과 동일한 함수).
      requestAnimationFrame(() => {
        if (alive) mind.scaleFit();
      });
    });

    return () => {
      alive = false;
      initializedMindRef.current = null;
      mind.destroy();
      mindRef.current = null;
      setReady(false);
    };
    // 마운트당 한 번만 초기화한다. nodes의 이후 변화는 아래 별도 effect가 diffRefresh로 반영한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    const mind = mindRef.current;
    if (!ready || !mind || initializedMindRef.current !== mind) return;

    if (!readOnly) {
      mind.enableEdit();
      return;
    }

    // disableEdit는 editable만 바꾼다. 열린 입력창은 blur로 정상 종료한다.
    const input = mind.container.querySelector<HTMLElement>('#input-box');
    input?.blur();
    // 포커스를 이미 잃은 입력창도 라이브러리의 blur 정리 코드를 거치게 한다.
    if (input?.isConnected) input.dispatchEvent(new FocusEvent('blur'));
    mind.disableEdit();
    mind.container.querySelectorAll<HTMLElement>('.context-menu').forEach((menu) => {
      menu.hidden = true;
    });

    // 예약된 메뉴 표시(200ms 지연), 진행 중인 단축키, 메뉴 클릭, cut/paste도 차단한다.
    const blockEdit = (event: Event) => {
      const target = event.target;
      if (event.type === 'click' && !(target instanceof Element && target.closest('.context-menu'))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const hideMenu = () => {
      mind.container.querySelectorAll<HTMLElement>('.context-menu').forEach((menu) => {
        menu.hidden = true;
      });
    };
    mind.bus.addListener('showContextMenu', hideMenu);
    const container = mind.container;
    const bus = mind.bus;
    const events = ['click', 'contextmenu', 'keydown', 'cut', 'paste'] as const;
    events.forEach((event) => container.addEventListener(event, blockEdit, true));
    return () => {
      events.forEach((event) => container.removeEventListener(event, blockEdit, true));
      bus.removeListener('showContextMenu', hideMenu);
    };
  }, [readOnly, ready]);

  // diffRefresh는 refresh와 똑같이 선택을 지운다(라이브러리 설계). 그래서 색 변경 등으로 다시 그린 뒤
  // 같은 항목을 다시 선택한다. 삭제됐거나 접혀서 화면에 없으면 findEle가 오류를 내므로 선택 해제로 둔다.
  function redraw(newNodes: MindmapNode[]) {
    const mind = mindRef.current;
    if (!mind) return;
    const keepId = selectedIdRef.current;
    mind.diffRefresh(toMindElixir(newNodes));
    if (!keepId) return;
    try {
      mind.selectNode(mind.findEle(keepId));
    } catch {
      // 화면에 없는 항목 — 선택 해제 그대로
    }
  }

  useEffect(() => {
    if (!mindRef.current || nodes === lastSyncedRef.current) return;
    lastSyncedRef.current = nodes;
    redraw(nodes);
    // redraw는 ref만 읽으므로 nodes 변화에만 반응하면 된다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  function applyNodes(newNodes: MindmapNode[]) {
    if (!ready || readOnly) return;
    lastSyncedRef.current = newNodes;
    redraw(newNodes);
    onChange(newNodes);
  }

  const selected = nodes.find((n) => n.id === selectedId) ?? null;
  const isRoot = selected !== null && selected.parentId === null;
  const hasChildren = selected !== null && nodes.some((n) => n.parentId === selected.id);
  const disabled = !ready || readOnly;
  const noteNode = nodes.find((n) => n.id === noteOpenId) ?? null;

  function handleAddChild() {
    if (!selected) return;
    applyNodes(addChildNode(nodes, selected.id));
  }
  function handleAddSibling() {
    if (!selected || isRoot) return;
    applyNodes(addSiblingNode(nodes, selected.id));
  }
  function handleEditText() {
    const mind = mindRef.current;
    if (disabled || !selected || isRoot || !mind) return;
    const topic = mind.findEle(selected.id);
    if (topic) mind.beginEdit(topic);
  }
  function handleToggleCollapsed() {
    if (!selected) return;
    applyNodes(toggleCollapsed(nodes, selected.id));
  }
  function handleColorChange(color: string) {
    if (!selected) return;
    applyNodes(setColorNode(nodes, selected.id, color));
  }
  function handleDeleteClick() {
    if (!selected || isRoot) return;
    if (needsDeleteConfirm(nodes, selected.id)) {
      setPendingDeleteId(selected.id);
    } else {
      applyNodes(deleteBranch(nodes, selected.id));
    }
  }
  function confirmDelete() {
    if (!pendingDeleteId) return;
    applyNodes(deleteBranch(nodes, pendingDeleteId));
    setPendingDeleteId(null);
    setSelectedId(null);
  }
  function handleTextColor(color: string | null) {
    if (!selected) return;
    applyNodes(setTextColor(nodes, selected.id, color));
  }
  function handleSaveNote(note: string) {
    if (!noteNode) return;
    applyNodes(setNote(nodes, noteNode.id, note));
    setNoteOpenId(null);
  }
  // 맵의 📝(Mind Elixir icons)을 누르면 그 항목 메모를 연다. 키보드 사용자는 도구막대 "메모" 버튼을 쓴다.
  // Mind Elixir 6의 항목은 class="me-tpc"인 div이고, 📝 위를 눌러도 이벤트 대상은 항목 div가 된다.
  // 그래서 누른 좌표가 .icons 영역 안인지로 판단한다.
  function handleCanvasClick(e: MouseEvent<HTMLDivElement>) {
    const topic = (e.target as HTMLElement).closest('.me-tpc') as (HTMLElement & { nodeObj?: { id: string } }) | null;
    const icon = topic?.querySelector('.icons');
    if (!topic?.nodeObj || !icon) return;
    const r = icon.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      setNoteOpenId(topic.nodeObj.id);
    }
  }
  function handleZoomIn() {
    const mind = mindRef.current;
    const container = containerRef.current;
    if (!ready || !mind || !container) return;
    mind.scale(Math.min(mind.scaleMax, mind.scaleVal + ZOOM_STEP), getZoomCenter(container.getBoundingClientRect()));
  }
  function handleZoomOut() {
    const mind = mindRef.current;
    const container = containerRef.current;
    if (!ready || !mind || !container) return;
    mind.scale(Math.max(mind.scaleMin, mind.scaleVal - ZOOM_STEP), getZoomCenter(container.getBoundingClientRect()));
  }
  function handleFit() {
    mindRef.current?.scaleFit();
  }
  async function handleExportImage() {
    const mind = mindRef.current;
    if (!ready || !mind || initializedMindRef.current !== mind || exportingMindRef.current) return;
    exportingMindRef.current = mind;
    setExporting(true);
    setExportError(null);
    const filename = getImageFilename(lastSyncedRef.current.find((node) => node.parentId === null)?.text ?? '');
    const isCurrentMind = () => initializedMindRef.current === mind;
    try {
      const { exportImageBlob } = await import('@mind-elixir/export-mindmap');
      if (!isCurrentMind()) return;
      // 0.1.11은 mind.nodes 전체를 offsetWidth/offsetHeight로 복제하고 변환을 제거한다.
      // 확대·이동은 부모 mind.map에만 적용되므로 화면 밖 가지도 보기 변경 없이 포함된다.
      const blob = await exportImageBlob(mind, 'png', { watermarkEnabled: false });
      if (!isCurrentMind()) return;
      downloadImageBlob(blob, filename);
    } catch {
      if (isCurrentMind()) setExportError('이미지를 만들지 못했습니다. 다시 시도해 주세요.');
    } finally {
      if (exportingMindRef.current === mind) exportingMindRef.current = null;
      if (isCurrentMind()) setExporting(false);
    }
  }
  function handleToggleView() {
    setOpenPopover((p) => (p === 'view' ? null : 'view'));
  }
  function handleColorOpenChange(next: boolean | ((prev: boolean) => boolean)) {
    setOpenPopover((p) => {
      const value = typeof next === 'function' ? next(p === 'color') : next;
      return value ? 'color' : null;
    });
  }

  return (
    <div className="mindmap-editor">
      <p className="mindmap-hint">빈 곳을 끌면 맵이 움직입니다. 두 손가락으로 확대·축소할 수 없습니다 — 아래 버튼을 사용하세요.</p>
      <div className="mindmap-toolbar" role="toolbar" aria-label="마인드맵 편집 도구">
        <button
          type="button"
          className="btn"
          onClick={handleAddChild}
          disabled={disabled || !selected}
          aria-label="자식 추가"
        >
          <span className="label-full">자식 추가</span>
          <span className="label-short" aria-hidden="true">
            +자식
          </span>
        </button>
        <button
          type="button"
          className="btn"
          onClick={handleAddSibling}
          disabled={disabled || !selected || isRoot}
          aria-label="형제 추가"
        >
          <span className="label-full">형제 추가</span>
          <span className="label-short" aria-hidden="true">
            +형제
          </span>
        </button>
        <button
          type="button"
          className="btn"
          onClick={handleEditText}
          disabled={disabled || !selected || isRoot}
          aria-label="글 수정"
        >
          <span className="label-full">글 수정</span>
          <span className="label-short" aria-hidden="true">
            수정
          </span>
        </button>
        <button
          type="button"
          className="btn btn-danger"
          onClick={handleDeleteClick}
          disabled={disabled || !selected || isRoot}
        >
          삭제
        </button>
        <button
          type="button"
          className="btn"
          onClick={handleToggleCollapsed}
          disabled={disabled || !selected || !hasChildren}
        >
          {selected?.collapsed ? '펼치기' : '접기'}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => selected && setNoteOpenId(selected.id)}
          disabled={!ready || !selected}
        >
          {selected?.note ? '메모 📝' : '메모'}
        </button>
        <TextColorPicker
          value={selected?.textColor}
          onChange={handleTextColor}
          disabled={disabled || !selected}
          open={openPopover === 'color'}
          onOpenChange={handleColorOpenChange}
        />
        <label className="color-field">
          색상
          <input
            type="color"
            value={selected?.color ?? '#000000'}
            onChange={(e) => handleColorChange(e.target.value)}
            disabled={disabled || !selected}
            aria-label="선택한 노드 색상"
          />
        </label>
        <button
          type="button"
          className="btn view-toggle"
          aria-expanded={openPopover === 'view'}
          aria-controls={viewOptionsId}
          onClick={handleToggleView}
          disabled={!ready}
        >
          보기{' '}
          <span aria-hidden="true">▾</span>
        </button>
        <div id={viewOptionsId} className={`view-options${openPopover === 'view' ? ' open' : ''}`} role="group" aria-label="화면 보기">
          <button type="button" className="btn" onClick={handleZoomIn} disabled={!ready} aria-label="확대">
            확대
          </button>
          <button type="button" className="btn" onClick={handleZoomOut} disabled={!ready} aria-label="축소">
            축소
          </button>
          <button type="button" className="btn" onClick={handleFit} disabled={!ready} aria-label="화면 맞춤">
            <span className="label-full">화면 맞춤</span>
            <span className="label-short" aria-hidden="true">
              맞춤
            </span>
          </button>
          <button
            type="button"
            className="btn"
            onClick={handleExportImage}
            disabled={!ready || exporting}
            aria-label={exporting ? '저장 중…' : '이미지 저장'}
            aria-busy={exporting}
          >
            <span className="label-full">{exporting ? '저장 중…' : '이미지 저장'}</span>
            <span className="label-short" aria-hidden="true">
              {exporting ? '저장 중…' : '저장'}
            </span>
          </button>
        </div>
      </div>

      {exportError && <p className="field-error" role="alert">{exportError}</p>}

      {noteNode && (
        <NoteEditor
          key={noteNode.id}
          label={noteNode.text}
          note={noteNode.note ?? ''}
          readOnly={readOnly}
          onSave={handleSaveNote}
          onClose={() => setNoteOpenId(null)}
        />
      )}

      {pendingDeleteId && !readOnly && (
        <div className="confirm-delete">
          <p>{deleteConfirmMessage(nodes, pendingDeleteId)}</p>
          <button type="button" className="btn btn-danger" onClick={confirmDelete}>
            삭제 확정
          </button>
          <button type="button" className="btn" onClick={() => setPendingDeleteId(null)}>
            취소
          </button>
        </div>
      )}

      {/* 두 손가락 확대/이동(핀치 줌) 제스처: 설치된 mind-elixir-core 6.0.1 번들에는 터치 이벤트
          처리가 없어 미지원으로 확인됨. 위 확대/축소/화면 맞춤 버튼으로 대체 제공.
          ponytail: 터치 핀치가 꼭 필요해지면 별도 제스처 라이브러리 없이 pointer 이벤트 2개를
          직접 추적해 scale()을 호출하는 방식으로 추가. */}
      <div ref={containerRef} className="mindmap-canvas" aria-label="마인드맵" onClick={handleCanvasClick} />
    </div>
  );
}
