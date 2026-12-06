import { describe, expect, it } from 'vitest';
import MindElixir from 'mind-elixir';
import { getZoomCenter } from './zoom';

describe('getZoomCenter', () => {
  it('캔버스 위치를 포함한 client 좌표를 반환한다', () => {
    expect(getZoomCenter({ left: 120, top: 240, width: 800, height: 400 })).toEqual({ x: 520, y: 440 });
  });

  it('이동하거나 크기가 바뀐 캔버스의 최신 사각형을 사용한다', () => {
    const rect = { left: 120, top: 240, width: 800, height: 400 };
    getZoomCenter(rect);
    Object.assign(rect, { left: 40, top: 80, width: 420, height: 300 });
    expect(getZoomCenter(rect)).toEqual({ x: 250, y: 230 });
  });

  it('스크롤로 음수가 된 위치와 소수점 크기를 유지한다', () => {
    expect(getZoomCenter({ left: -300.5, top: -200.25, width: 401.5, height: 201.5 })).toEqual({
      x: -99.75,
      y: -99.5,
    });
  });

  it('중앙 좌표가 0이어도 별도의 보정을 하지 않는다', () => {
    expect(getZoomCenter({ left: -400, top: -200, width: 800, height: 400 })).toEqual({ x: 0, y: 0 });
  });
});

// DOM 배치에 필요한 치수만 제공하고 실제 설치된 6.0.1의 scale/scaleFit을 실행한다.
function createMap(alignment: 'nodes' | 'root' = 'nodes') {
  const rect = { left: 120, top: 240, width: 800, height: 400 };
  const style = { transform: 'translate3d(0px, 0px, 0) scale(1)', transformOrigin: '50% 50%' };
  const mind = Object.assign(Object.create(MindElixir.prototype), {
    alignment,
    direction: MindElixir.SIDE,
    scaleVal: 1,
    scaleMin: 0.2,
    scaleMax: 1.4,
    container: {
      getBoundingClientRect: () => rect,
      get offsetWidth() { return rect.width; },
      get offsetHeight() { return rect.height; },
    },
    nodes: { offsetWidth: 1000, offsetHeight: 600 },
    map: {
      style,
      // 루트가 전체 맵의 중앙에서 벗어난 비대칭 가지 배치.
      querySelector: () => ({ offsetLeft: 180, offsetTop: 270, offsetWidth: 80, offsetHeight: 60 }),
    },
    bus: { fire: () => {} },
  }) as MindElixir;

  function transform() {
    const match = /translate3d\(([-\d.e+]+)px, ([-\d.e+]+)px, 0\)/.exec(style.transform);
    if (!match) throw new Error(`Unexpected transform: ${style.transform}`);
    const origin = style.transformOrigin.split(' ');
    return {
      x: Number(match[1]), y: Number(match[2]),
      ox: origin[0] === '50%' ? 500 : parseFloat(origin[0]),
      oy: origin[1] === '50%' ? 300 : parseFloat(origin[1]),
    };
  }

  function pointUnder(client: { x: number; y: number }) {
    const t = transform();
    return {
      x: t.ox + (client.x - rect.left - t.x - t.ox) / mind.scaleVal,
      y: t.oy + (client.y - rect.top - t.y - t.oy) / mind.scaleVal,
    };
  }

  function clientPoint(point: { x: number; y: number }) {
    const t = transform();
    return {
      x: rect.left + t.x + t.ox + (point.x - t.ox) * mind.scaleVal,
      y: rect.top + t.y + t.oy + (point.y - t.oy) * mind.scaleVal,
    };
  }

  function pan(dx: number, dy: number) {
    const t = transform();
    style.transform = `translate3d(${t.x + dx}px, ${t.y + dy}px, 0) scale(${mind.scaleVal})`;
  }

  mind.scaleFit();
  return { mind, rect, pointUnder, clientPoint, pan };
}

function expectPoint(actual: { x: number; y: number }, expected: { x: number; y: number }) {
  expect(actual.x).toBeCloseTo(expected.x, 8);
  expect(actual.y).toBeCloseTo(expected.y, 8);
}

describe('Mind Elixir 확대 기준점 회귀', () => {
  it('기본 root 정렬에서 scaleFit 뒤 원점이 바뀌던 현상을 재현한다', () => {
    const map = createMap('root');
    const center = getZoomCenter(map.rect);
    const point = map.pointUnder(center);
    map.mind.scale(map.mind.scaleVal + 0.1);
    expect(map.clientPoint(point).x).not.toBeCloseTo(center.x, 8);
  });

  it.each([0.1, -0.1])('비대칭 맵을 화면 맞춤한 뒤 %s 확대해도 중앙을 유지한다', (step) => {
    const map = createMap();
    const center = getZoomCenter(map.rect);
    const point = map.pointUnder(center);
    map.mind.scale(map.mind.scaleVal + step, getZoomCenter(map.rect));
    expectPoint(map.clientPoint(point), center);
  });

  it('끌어서 이동한 뒤 반복 확대·축소해도 중앙의 같은 지점을 유지한다', () => {
    const map = createMap();
    map.pan(173, -92);
    const center = getZoomCenter(map.rect);
    const point = map.pointUnder(center);
    for (const scale of [0.9, 1.2, 0.4, 0.2, 1.4, 0.7]) {
      map.mind.scale(scale, getZoomCenter(map.rect));
      expectPoint(map.clientPoint(point), center);
    }
  });

  it('맵 이동과 창 크기·캔버스 위치 변경 후에도 현재 중앙을 유지한다', () => {
    const map = createMap();
    map.pan(-151, 85);
    Object.assign(map.rect, { left: 35, top: 90, width: 530, height: 270 });
    const center = getZoomCenter(map.rect);
    const point = map.pointUnder(center);
    map.mind.scale(1.1, getZoomCenter(map.rect));
    expectPoint(map.clientPoint(point), center);
  });

  it('offset 생략도 내부 컨테이너 중앙 기준임을 확인한다', () => {
    const map = createMap();
    map.pan(173, -92);
    const center = getZoomCenter(map.rect);
    const point = map.pointUnder(center);
    map.mind.scale(1.1);
    expectPoint(map.clientPoint(point), center);
  });

  it('휠에서 전달하는 client 좌표 아래의 지점도 이동·리사이즈 후 고정된다', () => {
    const map = createMap();
    map.pan(120, -60);
    Object.assign(map.rect, { left: 40, top: 110, width: 640, height: 480 });
    const pointer = { x: 180, y: 250 };
    const point = map.pointUnder(pointer);
    for (const scale of [1.1, 0.5]) {
      map.mind.scale(scale, pointer);
      expectPoint(map.clientPoint(point), pointer);
    }
  });
});
