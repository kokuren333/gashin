// SLOPHILIA 4-button share group (X / LINE / Facebook / share-copy). Isomorphic HTML.
import { esc } from './render';

/** Fixed 3-line share text: title / hashtags / URL. Never contains answers. */
export function shareText(title: string, hashtags: string[], url: string) {
  return `${title}\n${hashtags.map((h) => '#' + h).join(' ')}\n${url}`;
}

export function shareGroupHtml(opts: { title: string; hashtags: string[]; url: string; text?: string; label?: string }) {
  const text = opts.text ?? shareText(opts.title, opts.hashtags, opts.url);
  const x = `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
  const line = `https://line.me/R/share?text=${encodeURIComponent(text)}`;
  const fb = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(opts.url)}`;
  return `<div class="share-group" role="group" aria-label="${esc(opts.label || '共有')}" data-share-text="${esc(text)}" data-share-url="${esc(opts.url)}">
<a class="share-btn share-x" href="${esc(x)}" target="_blank" rel="noopener noreferrer">X</a>
<a class="share-btn share-line" href="${esc(line)}" target="_blank" rel="noopener noreferrer">LINE</a>
<a class="share-btn share-fb" href="${esc(fb)}" target="_blank" rel="noopener noreferrer">Facebook</a>
<button type="button" class="share-btn share-copy" data-share-copy>共有・コピー</button>
</div>`;
}

/** Wire the copy/native-share button inside any share group (client). */
export function wireShareCopy(root: ParentNode = document) {
  root.querySelectorAll<HTMLButtonElement>('[data-share-copy]').forEach((b) => {
    if (b.dataset.wired) return;
    b.dataset.wired = '1';
    b.addEventListener('click', async () => {
      const g = b.closest<HTMLElement>('.share-group')!;
      const text = g.dataset.shareText || '';
      const url = g.dataset.shareUrl || '';
      try {
        if (navigator.share) { await navigator.share({ text, url }); return; }
      } catch { /* cancelled -> fall through to copy */ }
      try {
        await navigator.clipboard.writeText(text);
        const old = b.textContent; b.textContent = 'コピーしました'; setTimeout(() => (b.textContent = old), 1800);
      } catch { prompt('共有テキスト', text); }
    });
  });
}
