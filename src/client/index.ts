import { leftLabel, leftPercent } from '../week/rules.ts';
export interface Net { post(url: string, body: FormData): Promise<Response>; get(url: string): Promise<Response>; go(url: string): void }
/** 返事を待つ長さ。文は30秒。画像は、1秒に8KBしか送れない回線でも送り終わるまで延ばす */
export const waitMs = (body: FormData) => 30_000 + [...body.values()].reduce((n, v) => n + (typeof v === 'string' ? 0 : v.size), 0) / 8;
const jpeg = (c: HTMLCanvasElement, q: number) => new Promise<Blob>((ok, ng) => c.toBlob((b) => (b ? ok(b) : ng(new Error('画像を作れませんでした'))), 'image/jpeg', q));
async function jpegUnder(c: HTMLCanvasElement, max: number): Promise<Blob> { for (let q = 0.86; q > 0.2; q -= 0.12) { const b = await jpeg(c, q); if (b.size <= max) return b; } throw new Error('画像を小さくできませんでした'); }
const load = async (f: File) => { try { return await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { throw new Error('この画像は開けませんでした。JPEGかPNGの画像でお試しください。'); } };

/** 画面の動き。戻り値を呼ぶと止まる */
export function start(root: Document | ShadowRoot, net: Net): () => void {
  const stops: (() => void)[] = [], $$ = <T extends HTMLElement>(q: string) => [...root.querySelectorAll<T>(q)];
  // 元に戻せない操作の前に、もう一度聞く
  for (const f of $$<HTMLFormElement>('form[data-confirm]')) f.addEventListener('submit', (e) => {
    if (f.dataset.ok) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const d = document.createElement('dialog'), p = document.createElement('p'), row = document.createElement('div'); p.textContent = f.dataset.confirm!;
    const b = (t: string, cls: string, fn: () => void) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.className = cls; x.onclick = fn; row.appendChild(x); };
    b('やめる', 'btn line', () => d.close()); b('進む', 'btn', () => { f.dataset.ok = '1'; d.close(); f.requestSubmit(); delete f.dataset.ok; });
    d.appendChild(p); d.appendChild(row); f.parentElement!.insertBefore(d, f.nextSibling); d.onclose = () => d.remove(); d.showModal();
  }, true);
  /** 画面を変えずに送る。送れなければ理由を出し、入れたものを残して、もう一度送れるようにする */
  const upload = (f: HTMLFormElement, url: string, make: () => Promise<FormData>) => {
    const btn = f.querySelector<HTMLButtonElement>('button:not([type=button])')!, err = f.querySelector<HTMLElement>('[data-error]')!, box = f.querySelector('textarea'), fail = (t: string) => { err.textContent = t; err.hidden = false; };
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); e.stopImmediatePropagation(); if (btn.disabled) return; btn.disabled = true; err.hidden = true; if (box) box.readOnly = true;
      try { const j = (await (await net.post(url, await make())).json().catch(() => ({}))) as { to?: string; error?: string }; if (j.to) return net.go(j.to); fail(j.error ?? '送れませんでした。少し待って、もう一度送ってください。'); }
      catch (x) { fail(x instanceof Error && /[ぁ-ん]/.test(x.message) ? x.message : '通信が切れました。もう一度送ってください。'); }
      btn.disabled = false; if (box) box.readOnly = false;
    }, true);
    return { btn, fail };
  };
  // 書類の画像。塗りつぶした画像だけを送る
  for (const f of $$<HTMLFormElement>('form[data-mask]')) {
    const cv = f.querySelector('canvas')!, box = f.querySelector<HTMLElement>('.maskbox')!, g = cv.getContext('2d')!; type R = [number, number, number, number];
    let img: ImageBitmap | null = null, rects: R[] = [], cur: R | null = null;
    const draw = () => { if (!img) return; g.drawImage(img, 0, 0, cv.width, cv.height); g.fillStyle = '#000'; for (const r of cur ? [...rects, cur] : rects) g.fillRect(...r); };
    const { btn, fail } = upload(f, f.dataset.mask!, async () => { if (!rects.length) throw new Error('氏名、住所、顔、番号を隠してから送ってください。'); const d = new FormData(f); d.delete('doc_file'); d.set('image', await jpegUnder(cv, 600_000), 'a.jpg'); return d; });
    f.querySelector('input[type=file]')!.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return;
      try { img = await load(file); } catch (x) { return fail((x as Error).message); }
      const s = Math.min(1, 1400 / Math.max(img.width, img.height)); cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s); rects = []; box.hidden = false; btn.disabled = false; draw();
    });
    const at = (e: PointerEvent): [number, number] => { const r = cv.getBoundingClientRect(); return [((e.clientX - r.left) * cv.width) / r.width, ((e.clientY - r.top) * cv.height) / r.height]; };
    cv.addEventListener('pointerdown', (e) => { cur = [...at(e), 0, 0]; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => { if (!cur) return; const [x, y] = at(e); cur[2] = x - cur[0]; cur[3] = y - cur[1]; draw(); });
    const up = () => { if (cur && Math.abs(cur[2]) > 6 && Math.abs(cur[3]) > 6) rects.push(cur); cur = null; draw(); }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    f.querySelector('[data-undo]')!.addEventListener('click', () => { rects.pop(); draw(); });
  }
  for (const f of $$<HTMLFormElement>('form[data-photo]')) {
    const cv = f.querySelector('canvas')!, box = f.querySelector<HTMLElement>('.maskbox')!;
    const { btn, fail } = upload(f, f.dataset.photo!, async () => { const d = new FormData(); d.set('image', await jpegUnder(cv, 300_000), 'p.jpg'); return d; });
    f.querySelector('input[type=file]')!.addEventListener('change', async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return;
      try { const i = await load(file), s = Math.min(i.width, i.height); cv.width = cv.height = Math.min(1000, s); cv.getContext('2d')!.drawImage(i, (i.width - s) / 2, (i.height - s) / 2, s, s, 0, 0, cv.width, cv.height); } catch (x) { return fail((x as Error).message); }
      box.hidden = false; btn.disabled = false;
    });
  }
  // 残り時間。サーバーが渡した残りから数えるので、端末の時計がずれていても変わらない
  for (const box of $$('[data-left]')) {
    const left = Number(box.dataset.left), from = performance.now(), label = box.querySelector('[data-label]')!, bar = box.querySelector<HTMLElement>('s')!;
    const t = setInterval(() => { const n = left - (performance.now() - from); if (n <= 0) { clearInterval(t); return net.go('/talk'); } label.textContent = leftLabel(n); bar.style.width = `${leftPercent(n)}%`; }, 1000);
    stops.push(() => clearInterval(t));
  }
  // 会話を開いて見ている間だけ、新着を確かめる
  for (const list of $$('[data-chat]')) {
    const down = () => { list.lastElementChild?.scrollIntoView({ block: 'end' }); }; let busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== 'visible' || !list.isConnected) return; busy = true;
      try {
        const seq = [...list.querySelectorAll<HTMLElement>('[data-seq]')].at(-1)?.dataset.seq ?? '0', day = [...list.querySelectorAll<HTMLElement>('[data-day]')].at(-1)?.dataset.day ?? '', r = await net.get(`${list.dataset.chat}?after=${seq}&day=${day}&state=${list.dataset.state ?? ''}`);
        if (r.status === 410 || r.redirected) return net.go('/talk');
        // 相手が「会った」を押した。書きかけの文があるときは、消さずに次の回まで待つ
        if (r.status === 205) { if (!root.querySelector<HTMLTextAreaElement>('.composer textarea')?.value) net.go(list.dataset.chat!.replace(/\/new$/, '')); return; }
        if (r.status === 200) { list.insertAdjacentHTML('beforeend', await r.text()); down(); }
      } catch { /* 次の回で確かめる */ } finally { busy = false; }
    };
    const t = setInterval(() => void check(), 20_000); document.addEventListener('visibilitychange', check);
    stops.push(() => { clearInterval(t); document.removeEventListener('visibilitychange', check); }); requestAnimationFrame(down);
  }
  for (const f of $$<HTMLFormElement>('.composer')) upload(f, f.getAttribute('action')!, async () => new FormData(f)); // 番号も一緒に送るので、もう一度送っても1通だけ届く
  for (const t of $$<HTMLTextAreaElement>('.composer textarea')) t.addEventListener('input', () => { t.style.height = 'auto'; t.style.height = `${Math.min(140, t.scrollHeight + 2)}px`; });
  return () => stops.forEach((s) => s());
}
