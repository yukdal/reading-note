type ViewportRect = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;

/** Mind Elixir scale()의 offset은 컨테이너 내부 좌표가 아닌 client 좌표다. */
export function getZoomCenter(rect: ViewportRect): { x: number; y: number } {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}
