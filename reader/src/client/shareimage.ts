// Result share image: client-side canvas, 1200x630 PNG (design §2.9.2, Ren #4: includes 薪KUMA).
// Contains: wordmark, qualification + set name, score, accuracy, KUMA (small), date, site URL.
// NEVER contains question text or answers.
import { SITE_HOST } from '../lib/ids';

const FONT = '"Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", "Noto Sans JP", sans-serif';
// design v4 colours — mirror src/styles/tokens.css (--bg / --ink / --ink-sub / --accent / --flame)
const C = { bg: '#EEF1F4', card: '#F8F9FB', ink: '#1C2128', sub: '#48505B', accent: '#2E7CD6', flame: '#E86A2C', hair: 'rgba(28,33,40,0.10)' };

function loadImg(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => resolve(null);
    i.src = src;
  });
}

export interface ShareImageInput { qualName: string; setName: string; correct: number; graded: number; excluded: number; date: string }

export async function drawResultImage(p: ShareImageInput): Promise<Blob> {
  const W = 1200, H = 630;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  // one glass-like card with a hairline edge (static: no gradients needed for a share image)
  g.fillStyle = C.card; g.strokeStyle = C.hair; g.lineWidth = 1.5;
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(32, 32, W - 64, H - 64, 36); else g.rect(32, 32, W - 64, H - 64);
  g.fill(); g.stroke();
  g.fillStyle = C.accent; g.fillRect(72, 132, 96, 5); g.fillStyle = C.flame; g.fillRect(168, 132, 14, 5);
  g.fillStyle = C.ink;
  g.textBaseline = 'alphabetic';
  g.font = `600 44px ${FONT}`;
  g.fillText('臥薪嘗胆', 72, 110);
  g.fillStyle = C.sub;
  g.font = `400 34px ${FONT}`;
  g.fillText((p.setName.startsWith(p.qualName) ? p.setName : `${p.qualName}　${p.setName}`).slice(0, 34), 72, 180);
  // score: keep "N/M 問正解" as ONE unbroken line (Ren 2026-12-10: the phrase must not
  // fragment across lines); shrink the font until it fits the text column.
  g.fillStyle = C.ink;
  const score = `${p.correct}/${p.graded} 問正解`;
  let px = 120;
  g.font = `600 ${px}px ${FONT}`;
  while (px > 40 && g.measureText(score).width > 860) { px -= 6; g.font = `600 ${px}px ${FONT}`; }
  g.fillText(score, 72, 340);
  const acc = p.graded ? Math.round((p.correct / p.graded) * 100) : 0;
  g.fillStyle = C.ink;
  g.font = `400 40px ${FONT}`;
  g.fillText(`正答率 ${acc}%`, 72, 430);
  if (p.excluded) {
    g.fillStyle = C.sub; g.font = `400 28px ${FONT}`;
    g.fillText(`採点対象外 ${p.excluded}問（集計から除外）`, 72, 490);
  }
  g.fillStyle = C.sub;
  g.font = `400 28px ${FONT}`;
  g.fillText(`${p.date}　${SITE_HOST}`, 72, 572);
  const kuma = await loadImg('/brand/kuma-256.png?v=glass-b2');
  if (kuma) {
    const s = 240;
    const h = s * (kuma.naturalHeight / kuma.naturalWidth || 1);
    const x = W - s - 64, y = H - s - 48, rad = Math.round(s * 0.1);
    // rounded corners (UI round 2): clip to a rounded rect, radius ≈ 10% of the size
    g.save();
    g.beginPath();
    if (typeof g.roundRect === 'function') g.roundRect(x, y, s, h, rad);
    else {
      g.moveTo(x + rad, y); g.arcTo(x + s, y, x + s, y + h, rad); g.arcTo(x + s, y + h, x, y + h, rad);
      g.arcTo(x, y + h, x, y, rad); g.arcTo(x, y, x + s, y, rad); g.closePath();
    }
    g.clip();
    g.drawImage(kuma, x, y, s, h);
    g.restore();
  }
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'));
}

export async function shareOrDownload(blob: Blob, filename: string, text: string) {
  const file = new File([blob], filename, { type: 'image/png' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare && nav.canShare({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file], text }); return 'shared'; } catch { /* fall back */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return 'downloaded';
}
