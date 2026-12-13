/** iPhone and iPad (iPadOS reports itself as a Mac with a touch screen). */
function isAppleMobile(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * Web: on iPhone opens the share sheet ("Save to Files"), which also works in the Home Screen app;
 * elsewhere downloads the file. Must run straight from a tap, before any other await.
 */
export async function saveCsvFile(fileName: string, content: string): Promise<void> {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });

  if (isAppleMobile()) {
    const file = new File([blob], fileName, { type: 'text/csv' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // closed the share sheet
        // Otherwise fall back to a normal download.
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
