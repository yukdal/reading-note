/** 중심 노드의 글을 확장자를 제외하고 최대 80자인 PNG 파일명으로 만든다. */
export function getImageFilename(title: string): string {
  const sanitized = title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]/g, '').trim();
  // 코드 포인트 단위로 잘라 이모지의 서로게이트 쌍이 쪼개지지 않게 한다.
  const stem = Array.from(sanitized).slice(0, 80).join('').replace(/[\s.]+$/u, '');
  return `${stem || '독서노트-맵'}.png`;
}

export function downloadImageBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  let link: HTMLAnchorElement | undefined;
  try {
    link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
  } finally {
    link?.remove();
    // 브라우저가 다운로드를 시작한 다음 작업에서 URL을 해제한다.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
