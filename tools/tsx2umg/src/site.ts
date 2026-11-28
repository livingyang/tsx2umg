/**
 * Static comparison site: `docs/` is published by GitHub Pages, so everything the site needs has
 * to be committed as plain files under `docs/`. This module turns the two screenshots `verify`
 * leaves in `build/shots/` into that site:
 *
 *   verify → build/shots/{web,umg}_<slug>.png
 *   site   → docs/previews/<slug>/{web,umg}.png + docs/previews.json + docs/index.html
 *
 * The page itself is a single self-contained HTML file (data inlined, no fonts/CDN/JS libs) so it
 * also works from `file://` and survives being copied around. The diff view and the numbers next to
 * it are computed in the browser from the two PNGs — no build-time pixel work, and no third-party
 * dependency to keep in sync.
 */

import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { WidgetNode } from './jsx-runtime.ts';

/** Where the site lives: `docs/` is what Pages serves. */
export const SITE_DIR = 'docs';
export const SITE_PREVIEW_DIR = path.join(SITE_DIR, 'previews');

export interface SitePage {
	/** File slug, doubles as the id and the directory name. */
	slug: string;
	/** Display name, taken from the IR (WBP_<Name> drops its prefix). */
	title: string;
	/** Relative to docs/, written into the HTML so the site stays portable. */
	web: string;
	umg: string;
	design?: [number, number];
	widgets?: number;
	/** Component pages are baked on their own and are flagged so the list can say so. */
	component?: boolean;
}

interface IrSummary {
	design?: [number, number];
	widgets?: number;
	name?: string;
	component?: boolean;
}

function countWidgets(node: WidgetNode | undefined): number {
	if (!node) return 0;
	// Children are `{slot, widget}` pairs: the slot belongs to the parent, the widget is the tree.
	return 1 + (node.children ?? []).reduce((total, child) => total + countWidgets(child.widget), 0);
}

/**
 * Reads `build/<slug>.ir.json` (pages) or `build/components/<slug>.ir.json` (components). The
 * design size and widget count shown in the site header come from here, so the numbers on the page
 * are the ones the baker actually used rather than a second source of truth.
 */
async function readIrSummary(slug: string, repoRoot: string): Promise<IrSummary> {
	const candidates = [`build/${slug}.ir.json`, `build/components/${slug}.ir.json`];
	for (const candidate of candidates) {
		const full = path.join(repoRoot, candidate);
		if (!existsSync(full)) continue;
		const ir = JSON.parse(await readFile(full, 'utf8')) as {
			name?: string;
			design?: [number, number];
			root?: WidgetNode;
			component?: boolean;
		};
		return {
			name: ir.name,
			design: ir.design,
			widgets: countWidgets(ir.root),
			component: candidate.startsWith('build/components/') || ir.component === true,
		};
	}
	return {};
}

/**
 * Collects every `<slug>` that has both screenshots. A page that was only shot on one side is
 * skipped rather than published as a broken comparison.
 */
async function collectPages(shotsDir: string): Promise<Array<{ slug: string; web: string; umg: string }>> {
	if (!existsSync(shotsDir)) return [];
	const files = await readdir(shotsDir);
	const out: Array<{ slug: string; web: string; umg: string }> = [];
	for (const file of files) {
		if (!file.startsWith('web_') || !file.endsWith('.png')) continue;
		const slug = file.slice('web_'.length, -'.png'.length);
		const umg = `umg_${slug}.png`;
		const webPath = path.join(shotsDir, file);
		const umgPath = path.join(shotsDir, umg);
		if (!existsSync(umgPath)) continue;
		out.push({ slug, web: webPath, umg: umgPath });
	}
	return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

function escapeHtml(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Builds `docs/index.html` + `docs/previews/` from whatever `verify` produced.
 *
 * @param repoRoot absolute repository root (the CLI's REPO_ROOT)
 * @param shotsDir absolute `build/shots`
 */
export async function buildSite(repoRoot: string, shotsDir: string): Promise<SitePage[]> {
	const collected = await collectPages(shotsDir);
	if (!collected.length) {
		throw new Error(`no web_*/umg_* screenshot pairs in ${shotsDir}; run verify first`);
	}

	const pages: SitePage[] = [];
	for (const item of collected) {
		const summary = await readIrSummary(item.slug, repoRoot);
		const targetDir = path.join(repoRoot, SITE_PREVIEW_DIR, item.slug);
		await mkdir(targetDir, { recursive: true });
		await copyFile(item.web, path.join(targetDir, 'web.png'));
		await copyFile(item.umg, path.join(targetDir, 'umg.png'));

		pages.push({
			slug: item.slug,
			title: summary.name ?? item.slug,
			web: `${item.slug}/web.png`,
			umg: `${item.slug}/umg.png`,
			design: summary.design,
			widgets: summary.widgets,
			component: summary.component,
		});
	}

	await writeFile(path.join(repoRoot, SITE_DIR, 'previews.json'), `${JSON.stringify({ pages }, null, '\t')}\n`, 'utf8');
	await writeFile(path.join(repoRoot, SITE_DIR, 'index.html'), renderSite(pages), 'utf8');
	// Pages is configured as "deploy from a branch /docs", so Jekyll would otherwise run over the
// tree on every push. Nothing here needs a build step — `.nojekyll` publishes the bytes as-is.
	await writeFile(path.join(repoRoot, SITE_DIR, '.nojekyll'), '', 'utf8');
	await prunePreviews(path.join(repoRoot, SITE_PREVIEW_DIR), pages.map((page) => page.slug));
	return pages;
}

/** Removes preview directories left over from an earlier run, so `docs/` never carries dead images. */
async function prunePreviews(previewDir: string, keep: string[]): Promise<void> {
	if (!existsSync(previewDir)) return;
	const entries = await readdir(previewDir, { withFileTypes: true });
	for (const entry of entries) {
		if (!entry.isDirectory() || keep.includes(entry.name)) continue;
		await rm(path.join(previewDir, entry.name), { recursive: true, force: true });
	}
}

/** The whole site: one file, no network, dark theme matched to the screenshots themselves. */
function renderSite(pages: SitePage[]): string {
	const data = JSON.stringify(pages);
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TSX2UMG · Web 预览 vs UMG 烘焙</title>
<style>
	:root { color-scheme: dark; }
	* { box-sizing: border-box; }
	body { margin: 0; background: #0b0b0f; color: #e8e8ef; font: 14px/1.55 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
	header { padding: 22px clamp(16px, 4vw, 44px) 14px; border-bottom: 1px solid #23232c; }
	h1 { margin: 0 0 6px; font-size: 20px; letter-spacing: .2px; }
	h1 span { color: #7aa7ff; }
	.sub { margin: 0 0 14px; max-width: 78ch; color: #9a9aa8; font-size: 13px; }
	.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
	select, button { font: inherit; color: #e8e8ef; background: #191922; border: 1px solid #2e2e3a; border-radius: 8px; padding: 6px 10px; }
	button { cursor: pointer; }
	button[aria-pressed="true"] { background: #2b4a86; border-color: #3d63aa; }
	.modes { display: flex; gap: 6px; }
	.switch { display: inline-flex; align-items: center; gap: 6px; color: #9a9aa8; user-select: none; }
	.meta { color: #7d7d8c; font-size: 12.5px; }
	.metric { margin-left: auto; color: #9a9aa8; font-size: 12.5px; font-variant-numeric: tabular-nums; }
	.metric b { color: #e8e8ef; font-weight: 600; }
	main { padding: 18px clamp(16px, 4vw, 44px) 44px; }
	.stage { position: relative; }
	.side { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
	figure { margin: 0; }
	figcaption { margin: 0 0 6px; color: #9a9aa8; font-size: 12px; letter-spacing: .3px; text-transform: uppercase; }
	.shot { display: block; width: 100%; height: auto; background: #16161c; border: 1px solid #23232c; border-radius: 10px; }
	.actual .shot { width: auto; max-width: none; }
	.actual .pan { overflow: auto; }
	.pan { border-radius: 10px; }
	.overlay { position: relative; overflow: hidden; border-radius: 10px; border: 1px solid #23232c; background: #16161c; }
	.overlay img.base { display: block; width: 100%; height: auto; }
	.overlay img.top { position: absolute; inset: 0; width: 100%; height: 100%; }
	.split { padding-bottom: 20px; }
	.split .top { clip-path: inset(0 calc(100% - var(--split, 50%)) 0 0); }
	.split .handle { position: absolute; top: 0; bottom: 0; left: var(--split, 50%); width: 2px; background: #7aa7ff; pointer-events: none; }
	.split .handle::after { content: ""; position: absolute; top: 50%; left: 50%; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%; background: #7aa7ff; box-shadow: 0 0 0 3px #0b0b0f; }
	.split input[type="range"] { position: absolute; inset: auto 0 -2px 0; width: 100%; margin: 0; opacity: .85; }
	.diffwrap canvas { display: block; width: 100%; height: auto; border: 1px solid #23232c; border-radius: 10px; background: #000; }
	.tag { display: inline-block; margin-left: 8px; padding: 1px 7px; border-radius: 999px; background: #23232c; color: #9a9aa8; font-size: 11px; vertical-align: 2px; }
	.note { margin: 10px 0 0; color: #7d7d8c; font-size: 12.5px; }
	footer { padding: 0 clamp(16px, 4vw, 44px) 40px; color: #7d7d8c; font-size: 12.5px; }
	footer a { color: #7aa7ff; text-decoration: none; }
	[hidden] { display: none !important; }
	@media (max-width: 900px) { .side { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<header>
	<h1>Web 预览 <span>vs</span> UMG 烘焙<span class="tag">UE 4.27</span></h1>
	<p class="sub">同一份 <code>.umg.tsx</code>。左边是 Web（DOM 预览，设计像素），右边是 4.27 里烘出来的 WBP 截图（<code>FWidgetRenderer</code> 原尺寸）。滑块模式拖分割线，差异模式把两张图逐像素相减并放大，亮的地方就是没对齐的地方。</p>
	<div class="bar">
		<select id="page" aria-label="页面"></select>
		<div class="modes" role="group" aria-label="对比模式">
			<button data-mode="side" aria-pressed="true">并排</button>
			<button data-mode="slider" aria-pressed="false">滑块</button>
			<button data-mode="diff" aria-pressed="false">差异</button>
		</div>
		<label class="switch"><input type="checkbox" id="actual"> 1:1</label>
		<span class="meta" id="meta"></span>
		<span class="metric" id="metric"></span>
	</div>
</header>

<main>
	<section class="stage" id="stageSide">
		<div class="side">
			<figure><figcaption>Web 预览</figcaption><div class="pan"><img class="shot" id="sideWeb" alt="Web 预览"></div></figure>
			<figure><figcaption>UMG 4.27</figcaption><div class="pan"><img class="shot" id="sideUmg" alt="UMG 烘焙"></div></figure>
		</div>
	</section>

	<section class="stage overlay split" id="stageSlider" hidden>
		<img class="shot base" id="sliderWeb" alt="Web 预览">
		<img class="shot top" id="sliderUmg" alt="UMG 烘焙">
		<div class="handle"></div>
		<input type="range" id="split" min="0" max="100" value="50" step="0.5" aria-label="分割位置">
		<p class="note">左边 = Web 预览，右边 = UMG 烘焙。← → 可微调。</p>
	</section>

	<section class="stage" id="stageDiff" hidden>
		<div class="diffwrap"><canvas id="diffCanvas"></canvas></div>
		<p class="note" id="diffNote">差异按 |Δ| × 4 放大后输出：黑色=完全一致，彩色的地方就是没对齐或抗锯齿不同。</p>
	</section>
</main>

<footer>
	每张图都来自 <code>bun run src/cli.ts verify examples/&lt;page&gt;.umg.tsx</code>（bake → shot）与 <code>shot-web</code>，由 <code>bun run site</code> 发布到 <code>docs/</code>。
	文档：<a href="https://github.com/livingyang/tsx2umg/blob/main/docs/web-to-umg-design.md">设计契约</a> ·
	<a href="https://github.com/livingyang/tsx2umg/blob/main/docs/HANDOFF.md">交接文档</a>
</footer>

<script>
const PAGES = ${data};
const el = (id) => document.getElementById(id);
const pageSel = el('page'), meta = el('meta'), metric = el('metric');
let mode = 'side';
let current = 0;
let metricsDone = {};

function describe(page) {
	const parts = [];
	if (page.design) parts.push(page.design[0] + '×' + page.design[1]);
	if (page.widgets !== undefined) parts.push(page.widgets + ' widgets');
	if (page.component) parts.push('组件页');
	return parts.join(' · ');
}

for (const [index, page] of PAGES.entries()) {
	const option = document.createElement('option');
	option.value = String(index);
	option.textContent = page.title + (page.component ? '（组件）' : '');
	pageSel.appendChild(option);
}

function load(index) {
	current = index;
	const page = PAGES[index];
	const web = 'previews/' + page.web;
	const umg = 'previews/' + page.umg;
	for (const img of [el('sideWeb'), el('sideUmg'), el('sliderWeb'), el('sliderUmg')]) {
		img.src = img.id.includes('Web') ? web : umg;
	}
	meta.textContent = describe(page);
	metric.textContent = '';
	metricsDone = {};
	if (mode === 'diff') drawDiff();
}

function setMode(next) {
	mode = next;
	for (const button of document.querySelectorAll('[data-mode]')) {
		button.setAttribute('aria-pressed', String(button.dataset.mode === next));
	}
	el('stageSide').hidden = next !== 'side';
	el('stageSlider').hidden = next !== 'slider';
	el('stageDiff').hidden = next !== 'diff';
	if (next === 'diff') drawDiff();
}

/**
 * Draws the amplified difference and, in the same pass, the numbers: mean |Δ| per channel and the
 * share of pixels whose largest channel delta is over 8. Same definition as the numbers quoted in
 * the docs, so the site and the handoff never disagree.
 */
async function drawDiff() {
	const page = PAGES[current];
	const canvas = el('diffCanvas');
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	const [a, b] = await Promise.all([loadImage('previews/' + page.web), loadImage('previews/' + page.umg)]);
	const width = a.naturalWidth || 1920, height = a.naturalHeight || 1080;
	canvas.width = width; canvas.height = height;
	ctx.drawImage(a, 0, 0, width, height);
	const da = ctx.getImageData(0, 0, width, height).data;
	ctx.clearRect(0, 0, width, height);
	ctx.drawImage(b, 0, 0, width, height);
	const db = ctx.getImageData(0, 0, width, height).data;
	const out = ctx.createImageData(width, height);
	const gain = 4, threshold = 8;
	let sum = 0, over = 0;
	for (let i = 0; i < da.length; i += 4) {
		const dr = Math.abs(da[i] - db[i]), dg = Math.abs(da[i + 1] - db[i + 1]), dd = Math.abs(da[i + 2] - db[i + 2]);
		sum += dr + dg + dd;
		if (Math.max(dr, dg, dd) > threshold) over += 1;
		out.data[i] = Math.min(255, dr * gain);
		out.data[i + 1] = Math.min(255, dg * gain);
		out.data[i + 2] = Math.min(255, dd * gain);
		out.data[i + 3] = 255;
	}
	ctx.putImageData(out, 0, 0);
	const pixels = da.length / 4;
	const mean = sum / (pixels * 3);
	const pct = (100 * over) / pixels;
	metric.textContent = '';
	const strong = document.createElement('b');
	strong.textContent = mean.toFixed(2);
	metric.append('每通道平均差 ', strong, ' /255 · >' + threshold + ' 的像素 ' + pct.toFixed(2) + '%');
}

function loadImage(src) {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error('cannot load ' + src));
		img.src = src;
	});
}

pageSel.addEventListener('change', () => load(Number(pageSel.value)));
for (const button of document.querySelectorAll('[data-mode]')) {
	button.addEventListener('click', () => setMode(button.dataset.mode));
}
el('actual').addEventListener('change', (event) => document.body.classList.toggle('actual', event.target.checked));
const sliderStage = el('stageSlider');
const split = el('split');
function setSplit(value) {
	const clamped = Math.max(0, Math.min(100, value));
	split.value = String(clamped);
	sliderStage.style.setProperty('--split', clamped + '%');
}
split.addEventListener('input', () => setSplit(Number(split.value)));
window.addEventListener('keydown', (event) => {
	if (mode !== 'slider') return;
	if (event.key === 'ArrowLeft') setSplit(Number(split.value) - 2);
	if (event.key === 'ArrowRight') setSplit(Number(split.value) + 2);
});

if (PAGES.length) load(0);

// Deep links: ?page=<slug>&mode=side|slider|diff&split=<0-100>. Handy for reviews and for
// scripting a screenshot of a single mode without clicking.
const params = new URLSearchParams(location.search);
const wanted = params.get('page');
const startIndex = wanted ? PAGES.findIndex((page) => page.slug === wanted) : 0;
if (startIndex > 0) {
	pageSel.value = String(startIndex);
	load(startIndex);
}
const startMode = params.get('mode');
if (startMode === 'side' || startMode === 'slider' || startMode === 'diff') setMode(startMode);
const startSplit = Number(params.get('split'));
if (Number.isFinite(startSplit) && startSplit > 0) setSplit(startSplit);
</script>
</body>
</html>
`;
}
