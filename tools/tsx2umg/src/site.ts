/**
 * Publishes the comparison site into `docs/`, which GitHub Pages serves (branch deploy, `main:/docs`).
 *
 * Three kinds of output, all plain committed files — no CI build, no CDN, no framework:
 *
 *   docs/previews/<engine>/<slug>/{web,umg}.png   the two renders, copied from build/shots
 *   docs/previews.json                            engine/page list + the acceptance metric per pair
 *   docs/index.html                               one self-contained viewer
 *   docs/pages/<doc>.html                         the repo's own Markdown docs, rendered in-site
 *
 * Screenshots are keyed by engine (`build/shots/4.27/…`, `build/shots/5.7/…`), so the same page can
 * be compared on more than one engine without one set overwriting the other. The baseline metric is
 * computed here (src/metrics.ts), so the number in the header and the number `accept` fails on are
 * the same number; the viewer recomputes it live only when the threshold is changed.
 */

import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { WidgetNode } from './jsx-runtime.ts';
import { decodePng } from './png.ts';
import { diffMetric, type Metric } from './metrics.ts';
import { renderMarkdown, docTitle } from './md.ts';

export const SITE_DIR = 'docs';
export const SITE_PREVIEW_DIR = path.join(SITE_DIR, 'previews');
export const SITE_PAGES_DIR = path.join(SITE_DIR, 'pages');

export interface SitePage {
	engine: string;
	slug: string;
	title: string;
	/** Relative to docs/. */
	web: string;
	umg: string;
	design?: [number, number];
	widgets?: number;
	component?: boolean;
	/** Baseline difference at threshold 8, computed at build time. */
	metric?: Metric;
	/** What is known to still differ on this page; keeps reviewers from re-investigating. */
	gaps: string[];
}

export interface SiteDoc {
	slug: string;
	title: string;
	href: string;
	note?: string;
}

export interface SiteResult {
	pages: SitePage[];
	docs: SiteDoc[];
	engines: string[];
}

const GAPS: Record<string, string[]> = {
	'main-menu': [
		'文字基线比 web 低 1–4px，差异图里能看到字形双影',
		'按钮与背景渐变已经对齐（同点位 ≤2/255），这里不必再查',
	],
	'controls-gallery': [
		'`checkbox` / `slider` / `spinbox` 现在两端都是 flat 皮肤（不是引擎皮肤）：checkbox 只换颜色没有勾形、slider 没有已填充段、spinbox 的箭头与内层可编辑文本框仍是引擎自己的',
		'`richtext` 行距比 web 略松，属 URichTextBlock 默认行高的差异',
		'9 张卡片的 grid 轨道与 swatch 尺寸已一致',
	],
	'component-host': [
		'整页存在约 4px 量级的整体漂移，差异模式的「整体最优位移」会给出具体 dx/dy',
		'四个子 WBP 实例的外框已精确：560×260 / 1140×260 / 520×240 / 480×220',
	],
	'stat-card': ['组件自渲染；进度条轨道色与文字度量与页面内实例一致'],
	'stat-pair': ['两个 StatCard 并排，右卡进度条填充比例不同（样例数据差异，不是渲染差异）'],
	'anchor-probe': [
		'这一页只放五个 20×20 实心块，两引擎两通道都是 0.00 / 0.00%：渲染目标、DPI、根内缩精确，1 设计像素 = 1 图像像素',
		'剖面空白与位移 (0,0) 是预期结果，不是漏测',
	],
	'text-probe': [
		'残差只剩字形栅格化：UMG 字形起点与浏览器差 0–1px，但字形框小 2–5%（Slate hinting vs 浏览器栅格）',
		'页面级「整体最优位移」是把文字边缘蹭齐的副产品，没有几何意义',
	],
	'nine-slice': [
		'`brush.margin` 是纹理比例（0–1）：0.25 在 64px 图上就是 16px 角，角尺寸不随控件缩放',
		'下方 PlainStretch 是故意不带 `drawAs` 的整图拉伸对照，四角糊掉是正确结果',
		'控件小于 2×角像素时两边行为一致：24×24 都成一个圆角团块、96×18 都是 pill（CSS `mask-box-image` 与 Slate 都按 `min(w,h)/2` 钳制角，残差只在下沿 1–2px 抗锯齿）',
		'预览用 `-webkit-mask-box-image` 切片：Chromium/WebKit 能上色，其它浏览器降级到 `border-image`，几何对但 tint 丢（本机只装了 Chromium 内核，Firefox/Safari 这一支没有实测，见 ROADMAP §4.5）',
	],
};

/** `build/components/<slug>.ir.json` wins for components; `build/<slug>.ir.json` for pages. */
async function readIrSummary(
	slug: string,
	repoRoot: string,
): Promise<{ design?: [number, number]; widgets?: number; name?: string; component?: boolean }> {
	const candidates = [`build/components/${slug}.ir.json`, `build/${slug}.ir.json`];
	for (const candidate of candidates) {
		const full = path.join(repoRoot, candidate);
		if (!existsSync(full)) continue;
		const ir = JSON.parse(await readFile(full, 'utf8')) as { name?: string; design?: [number, number]; root?: WidgetNode };
		let widgets = 0;
		const walk = (node: WidgetNode | undefined): void => {
			if (!node) return;
			widgets += 1;
			for (const child of node.children ?? []) walk(child.widget);
		};
		walk(ir.root);
		return { name: ir.name, design: ir.design, widgets, component: candidate.startsWith('build/components/') };
	}
	return {};
}

async function collectEngines(
	shotsRoot: string,
): Promise<Map<string, Array<{ slug: string; web: string; umg: string }>>> {
	const engines = new Map<string, Array<{ slug: string; web: string; umg: string }>>();
	if (!existsSync(shotsRoot)) return engines;

	const push = (engine: string, slug: string, web: string, umg: string): void => {
		const list = engines.get(engine) ?? [];
		list.push({ slug, web, umg });
		engines.set(engine, list);
	};

	for (const entry of await readdir(shotsRoot, { withFileTypes: true })) {
		if (entry.isDirectory() && /^[0-9]+(\.[0-9]+)+$/.test(entry.name)) {
			const dir = path.join(shotsRoot, entry.name);
			for (const file of await readdir(dir)) {
				if (!file.startsWith('web_') || !file.endsWith('.png')) continue;
				const slug = file.slice(4, -4);
				const umg = `umg_${slug}.png`;
				if (!existsSync(path.join(dir, umg))) continue;
				push(entry.name, slug, path.join(dir, file), path.join(dir, umg));
			}
		} else if (entry.isFile() && entry.name.startsWith('web_') && entry.name.endsWith('.png')) {
			// Legacy flat layout: everything directly in build/shots belonged to the pinned engine.
			const slug = entry.name.slice(4, -4);
			const umg = path.join(shotsRoot, `umg_${slug}.png`);
			if (!existsSync(umg)) continue;
			push('4.27', slug, path.join(shotsRoot, entry.name), umg);
		}
	}
	for (const list of engines.values()) list.sort((a, b) => a.slug.localeCompare(b.slug));
	return engines;
}

function escapeHtml(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const DOC_NOTES: Record<string, string> = {
	'web-to-umg-design': '设计契约：标签语义、slot 规则、布局与字体偏差的权威描述',
	HANDOFF: '交接文档：现状、命令、已知 gap 与复活步骤',
	PROVENANCE: '素材与来源说明',
	landscape: '竞品调研',
	'extraction-plan': '迁出独立仓库与软著登记计划',
};

/**
 * Builds the whole site. `shotsRoot` is `build/shots` (engine subdirectories inside).
 */
export async function buildSite(repoRoot: string, shotsRoot = 'build/shots'): Promise<SiteResult> {
	const shotsAbs = path.isAbsolute(shotsRoot) ? shotsRoot : path.join(repoRoot, shotsRoot);
	const engines = await collectEngines(shotsAbs);
	if (!engines.size) throw new Error(`no web_*/umg_* screenshot pairs under ${shotsAbs}; run verify first`);

	const pages: SitePage[] = [];
	for (const [engine, items] of engines) {
		for (const item of items) {
			const summary = await readIrSummary(item.slug, repoRoot);
			const targetDir = path.join(repoRoot, SITE_PREVIEW_DIR, engine, item.slug);
			await mkdir(targetDir, { recursive: true });
			await copyFile(item.web, path.join(targetDir, 'web.png'));
			await copyFile(item.umg, path.join(targetDir, 'umg.png'));

			let metric: Metric | undefined;
			try {
				metric = diffMetric(decodePng(await readFile(item.web)), decodePng(await readFile(item.umg)), 8);
			} catch (error) {
				console.warn(`site: ${engine}/${item.slug} metric skipped (${(error as Error).message})`);
				process.exitCode = 1;
			}

			pages.push({
				engine,
				slug: item.slug,
				title: summary.name ?? item.slug,
				web: `${engine}/${item.slug}/web.png`,
				umg: `${engine}/${item.slug}/umg.png`,
				...(summary.design ? { design: summary.design } : {}),
				...(summary.widgets !== undefined ? { widgets: summary.widgets } : {}),
				component: summary.component === true,
				...(metric ? { metric } : {}),
				gaps: GAPS[item.slug] ?? [],
			});
		}
	}
	pages.sort((a, b) => a.engine.localeCompare(b.engine) || a.slug.localeCompare(b.slug));

	const docs = await buildDocs(repoRoot);

	await writeFile(
		path.join(repoRoot, SITE_DIR, 'previews.json'),
		`${JSON.stringify({ engines: [...engines.keys()], pages, docs }, null, '\t')}\n`,
		'utf8',
	);
	await writeFile(
		path.join(repoRoot, SITE_DIR, 'index.html'),
		renderSite(pages, docs, [...engines.keys()]),
		'utf8',
	);
	// Pages is configured as "deploy from a branch /docs": Jekyll must stay out of the way.
	await writeFile(path.join(repoRoot, SITE_DIR, '.nojekyll'), '', 'utf8');

	await pruneNested(path.join(repoRoot, SITE_PREVIEW_DIR), pages.map((page) => `${page.engine}/${page.slug}`), []);
	await pruneNested(
		path.join(repoRoot, SITE_PAGES_DIR),
		docs.map((doc) => `${doc.slug}.html`),
		['.html'],
	);
	return { pages, docs, engines: [...engines.keys()] };
}

/** Renders `docs/*.md` into `docs/pages/*.html` so the site is readable without leaving it. */
async function buildDocs(repoRoot: string): Promise<SiteDoc[]> {
	const docsRoot = path.join(repoRoot, SITE_DIR);
	if (!existsSync(docsRoot)) return [];
	const files = (await readdir(docsRoot)).filter((name) => name.endsWith('.md'));
	const out: SiteDoc[] = [];
	await mkdir(path.join(repoRoot, SITE_PAGES_DIR), { recursive: true });

	for (const file of files.sort()) {
		const slug = file.slice(0, -3);
		const source = await readFile(path.join(docsRoot, file), 'utf8');
		const title = docTitle(source, slug);
		await writeFile(path.join(repoRoot, SITE_PAGES_DIR, `${slug}.html`), renderDoc(title, renderMarkdown(source)), 'utf8');
		const note = DOC_NOTES[slug];
		out.push({ slug, title, href: `pages/${slug}.html`, ...(note ? { note } : {}) });
	}
	return out;
}

function renderDoc(title: string, body: string): string {
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · TSX2UMG</title>
<style>
	:root { color-scheme: dark; }
	body { margin: 0; background: #0b0b0f; color: #e8e8ef; font: 15px/1.72 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
	.wrap { max-width: 80ch; margin: 0 auto; padding: 28px 20px 64px; }
	nav { margin-bottom: 22px; font-size: 13px; }
	nav a { color: #7aa7ff; text-decoration: none; }
	h1 { font-size: 24px; line-height: 1.35; margin: 0 0 18px; }
	h2 { font-size: 19px; margin: 34px 0 12px; border-top: 1px solid #23232c; padding-top: 22px; }
	h3 { font-size: 16px; margin: 24px 0 10px; color: #cdd6ff; }
	h4, h5, h6 { font-size: 14.5px; margin: 18px 0 8px; color: #cdd6ff; }
	p { margin: 10px 0; }
	code { background: #191922; border: 1px solid #26262f; border-radius: 5px; padding: 1px 5px; font-size: 12.5px; font-family: Consolas, "Cascadia Mono", monospace; }
	pre { background: #14141b; border: 1px solid #23232c; border-radius: 10px; padding: 12px 14px; overflow: auto; }
	pre code { background: none; border: 0; padding: 0; font-size: 12.5px; line-height: 1.6; }
	table { border-collapse: collapse; width: 100%; margin: 14px 0; font-size: 13px; display: block; overflow-x: auto; }
	th, td { border: 1px solid #23232c; padding: 7px 10px; text-align: left; vertical-align: top; }
	th { background: #191922; color: #cdd6ff; font-weight: 600; }
	blockquote { margin: 12px 0; padding: 2px 14px; border-left: 3px solid #2b4a86; color: #b9b9c6; background: #12121a; }
	ul, ol { margin: 10px 0; padding-left: 22px; }
	li { margin: 4px 0; }
	a { color: #7aa7ff; }
	hr { border: 0; border-top: 1px solid #23232c; margin: 26px 0; }
</style>
</head>
<body>
<div class="wrap">
<nav><a href="../index.html">← 返回对比站点</a></nav>
${body}
</div>
</body>
</html>
`;
}

/**
 * Removes directories/files left over from an earlier run.
 * `keep` entries are either `a/b` (nested dir path) or `name.ext` (file in the root of `dir`).
 */
async function pruneNested(dir: string, keep: string[], fileSuffixes: string[]): Promise<void> {
	if (!existsSync(dir)) return;
	const shouldKeep = (label: string, isFile: boolean): boolean => {
		if (keep.includes(label)) return true;
		if (isFile && !fileSuffixes.some((suffix) => label.endsWith(suffix))) return true;
		return keep.some((item) => item.startsWith(`${label}/`));
	};
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			const children = await readdir(path.join(dir, entry.name), { withFileTypes: true });
			for (const child of children) {
				const label = `${entry.name}/${child.name}`;
				if (shouldKeep(label, child.isFile())) continue;
				await rm(path.join(dir, entry.name, child.name), { recursive: true, force: true });
			}
			if (!keep.some((item) => item.startsWith(`${entry.name}/`))) {
				await rm(path.join(dir, entry.name), { recursive: true, force: true });
			}
			continue;
		}
		if (!shouldKeep(entry.name, true)) await rm(path.join(dir, entry.name), { force: true });
	}
}

function renderSite(pages: SitePage[], docs: SiteDoc[], engines: string[]): string {
	const data = JSON.stringify({ engines, pages, docs });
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
	.sub { margin: 0 0 14px; max-width: 82ch; color: #9a9aa8; font-size: 13px; }
	.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
	select, button, input[type="number"] { font: inherit; color: #e8e8ef; background: #191922; border: 1px solid #2e2e3a; border-radius: 8px; padding: 6px 10px; }
	button { cursor: pointer; }
	button[aria-pressed="true"] { background: #2b4a86; border-color: #3d63aa; }
	.modes { display: flex; gap: 6px; }
	.switch { display: inline-flex; align-items: center; gap: 6px; color: #9a9aa8; user-select: none; }
	.meta { color: #7d7d8c; font-size: 12.5px; }
	.metric { margin-left: auto; color: #9a9aa8; font-size: 12.5px; font-variant-numeric: tabular-nums; }
	.metric b { color: #e8e8ef; font-weight: 600; }
	.enginebar { display: flex; align-items: center; gap: 8px; color: #7d7d8c; font-size: 12.5px; }
	main { padding: 18px clamp(16px, 4vw, 44px) 26px; }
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
	.split { padding-bottom: 22px; }
	.split .top { clip-path: inset(0 calc(100% - var(--split, 50%)) 0 0); }
	.split .handle { position: absolute; top: 0; bottom: 0; left: var(--split, 50%); width: 2px; background: #7aa7ff; pointer-events: none; }
	.split .handle::after { content: ""; position: absolute; top: 50%; left: 50%; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%; background: #7aa7ff; box-shadow: 0 0 0 3px #0b0b0f; }
	.split input[type="range"] { position: absolute; inset: auto 0 0 0; width: 100%; margin: 0; opacity: .85; }
	.diffwrap canvas { display: block; width: 100%; height: auto; border: 1px solid #23232c; border-radius: 10px; background: #000; }
	.profiles { display: grid; grid-template-columns: 1fr; gap: 8px; margin-top: 10px; }
	.profile { display: grid; grid-template-columns: 60px 1fr; gap: 10px; align-items: center; }
	.profile span { color: #7d7d8c; font-size: 12px; }
	.profile canvas { display: block; width: 100%; height: 46px; background: #101016; border: 1px solid #23232c; border-radius: 8px; }
	.tag { display: inline-block; margin-left: 8px; padding: 1px 7px; border-radius: 999px; background: #23232c; color: #9a9aa8; font-size: 11px; vertical-align: 2px; }
	.note { margin: 10px 0 0; color: #7d7d8c; font-size: 12.5px; }
	.note b { color: #cdd6ff; font-weight: 600; font-variant-numeric: tabular-nums; }
	.gaps { margin: 16px clamp(16px, 4vw, 44px) 0; padding: 12px 14px; border: 1px solid #23232c; border-radius: 10px; background: #12121a; }
	.gaps h3 { margin: 0 0 8px; font-size: 12px; letter-spacing: .4px; text-transform: uppercase; color: #9a9aa8; }
	.gaps ul { margin: 0; padding-left: 18px; }
	.gaps li { margin: 4px 0; color: #b9b9c6; font-size: 13px; }
	.docs { margin: 22px clamp(16px, 4vw, 44px) 0; padding: 16px 0 0; border-top: 1px solid #23232c; }
	.docs h2 { margin: 0 0 10px; font-size: 13px; letter-spacing: .4px; text-transform: uppercase; color: #9a9aa8; }
	.docs ul { margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 8px 18px; }
	.docs li { font-size: 13px; color: #b9b9c6; }
	.docs a { color: #7aa7ff; text-decoration: none; }
	.docs em { color: #7d7d8c; font-style: normal; font-size: 12px; }
	footer { padding: 22px clamp(16px, 4vw, 44px) 44px; color: #7d7d8c; font-size: 12.5px; }
	footer a { color: #7aa7ff; text-decoration: none; }
	[hidden] { display: none !important; }
	@media (max-width: 900px) { .side { grid-template-columns: 1fr; } .metric { margin-left: 0; } }
</style>
</head>
<body>
<header>
	<h1>Web 预览 <span>vs</span> UMG 烘焙<span class="tag" id="engineTag">UE</span></h1>
	<p class="sub">同一份 <code>.umg.tsx</code>。左边是 Web（DOM 预览，设计像素），右边是该引擎里烘出来的 WBP 截图（<code>FWidgetRenderer</code> 原尺寸）。滑块模式拖分割线；差异模式按阈值剔除噪声、放大剩余差异，并给出逐列/逐行剖面和「整体最优位移」——先判断是整页平移还是某个控件没对齐。</p>
	<div class="bar">
		<span class="enginebar" id="engineBar"><label for="engine">引擎</label><select id="engine" aria-label="引擎"></select></span>
		<select id="page" aria-label="页面"></select>
		<div class="modes" role="group" aria-label="对比模式">
			<button data-mode="side" aria-pressed="true">并排</button>
			<button data-mode="slider" aria-pressed="false">滑块</button>
			<button data-mode="diff" aria-pressed="false">差异</button>
		</div>
		<span class="enginebar" id="thresholdBar" hidden><label for="threshold">阈值</label><input type="number" id="threshold" min="0" max="64" step="1" value="8" style="width:66px"></span>
		<label class="switch"><input type="checkbox" id="actual"> 1:1</label>
		<span class="meta" id="meta"></span>
		<span class="metric" id="metric"></span>
	</div>
</header>

<main>
	<section class="stage" id="stageSide">
		<div class="side">
			<figure><figcaption>Web 预览</figcaption><div class="pan"><img class="shot" id="sideWeb" alt="Web 预览"></div></figure>
			<figure><figcaption>UMG</figcaption><div class="pan"><img class="shot" id="sideUmg" alt="UMG 烘焙"></div></figure>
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
		<div class="profiles">
			<div class="profile"><span>逐列</span><canvas id="colProfile"></canvas></div>
			<div class="profile"><span>逐行</span><canvas id="rowProfile"></canvas></div>
		</div>
		<p class="note" id="diffNote">差异按 |Δ| 放大后输出，低于阈值的通道置黑：黑色 = 一致。</p>
	</section>
</main>

<section class="gaps" id="gapsBox" hidden><h3>已知差异</h3><ul id="gapsList"></ul></section>

<section class="docs">
	<h2>文档</h2>
	<ul id="docList"></ul>
</section>

<footer>
	每张图来自 <code>bun src/cli.ts verify examples/&lt;page&gt;.umg.tsx</code>（bake → 两张图），由 <code>bun run site</code> 发布到 <code>docs/</code>；<code>bun run accept</code> 逐页重跑并断言差异阈值。
</footer>

<script>
const DATA = ${data};
const PAGES = DATA.pages, DOCS = DATA.docs, ENGINES = DATA.engines;
const el = (id) => document.getElementById(id);
const pageSel = el('page'), engineSel = el('engine'), meta = el('meta'), metric = el('metric');
const thresholdInput = el('threshold');
let engine = ENGINES[0] || '';
let mode = 'side';
let current = null;
let threshold = 8;
const cache = new Map();

const pagesForEngine = (name) => PAGES.filter((page) => page.engine === name);

function describe(page) {
	const parts = [];
	if (page.design) parts.push(page.design[0] + '×' + page.design[1]);
	if (page.widgets !== undefined) parts.push(page.widgets + ' widgets');
	if (page.component) parts.push('组件页');
	return parts.join(' · ');
}

function showBaseline(page) {
	metric.innerHTML = '';
	if (!page.metric) return;
	const strong = document.createElement('b');
	strong.textContent = page.metric.mean.toFixed(2);
	metric.append('基线 t=' + page.metric.threshold + '：每通道平均差 ', strong, ' /255 · >' + page.metric.threshold + ' 的像素 ' + page.metric.over.toFixed(2) + '%');
}

function fillPages() {
	pageSel.innerHTML = '';
	for (const page of pagesForEngine(engine)) {
		const option = document.createElement('option');
		option.value = page.slug;
		option.textContent = page.title + (page.component ? '（组件）' : '');
		pageSel.appendChild(option);
	}
}

function load(slug) {
	const list = pagesForEngine(engine);
	current = list.find((item) => item.slug === slug) || list[0] || null;
	if (!current) return;
	const web = 'previews/' + current.web;
	const umg = 'previews/' + current.umg;
	for (const img of [el('sideWeb'), el('sideUmg'), el('sliderWeb'), el('sliderUmg')]) {
		img.src = img.id.includes('Web') ? web : umg;
	}
	meta.textContent = describe(current);
	el('engineTag').textContent = 'UE ' + current.engine;
	showBaseline(current);
	const gaps = el('gapsBox');
	gaps.hidden = !current.gaps.length;
	el('gapsList').innerHTML = '';
	for (const gap of current.gaps) {
		const li = document.createElement('li');
		li.textContent = gap;
		el('gapsList').appendChild(li);
	}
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
	el('thresholdBar').hidden = next !== 'diff';
	if (next === 'diff') drawDiff();
	else if (current) showBaseline(current);
}

async function drawDiff() {
	if (!current) return;
	const page = current;
	const key = page.engine + '/' + page.slug + '@' + threshold;
	if (cache.has(key)) { paintDiff(cache.get(key), page); return; }
	metric.textContent = '计算中…';
	try {
		await computeDiff(page, key);
	} catch (error) {
		// Opening index.html straight from disk (file://) taints the canvas: the browser refuses
		// getImageData() on an image loaded from a different file origin. Pages serves it over
		// https, so this only hits someone double-clicking the file locally — tell them how to fix.
		const message = String((error && error.message) || error);
		metric.textContent = message.includes('tainted') || message.includes('security')
			? '差异视图需要 http(s)：file:// 下 canvas 被跨源污染，浏览器拒绝读像素'
			: '差异计算失败：' + message;
		const note = el('diffNote');
		note.textContent = '本地查看请起一个静态服务（例如站点目录下 bunx serve 或 python -m http.server），或给 Edge 加 --allow-file-access-from-files。线上 Pages 不受影响。';
	}
}

async function computeDiff(page, key) {
	const [a, b] = await Promise.all([loadImage('previews/' + page.web), loadImage('previews/' + page.umg)]);
	const width = a.naturalWidth || 1920, height = a.naturalHeight || 1080;
	const canvas = el('diffCanvas');
	canvas.width = width; canvas.height = height;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(a, 0, 0, width, height);
	const da = ctx.getImageData(0, 0, width, height).data;
	ctx.clearRect(0, 0, width, height);
	ctx.drawImage(b, 0, 0, width, height);
	const db = ctx.getImageData(0, 0, width, height).data;

	const out = ctx.createImageData(width, height);
	const gain = 6;
	let sum = 0, over = 0;
	const columns = new Int32Array(width);
	const rows = new Int32Array(height);
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const i = (y * width + x) * 4;
			const dr = Math.abs(da[i] - db[i]), dg = Math.abs(da[i + 1] - db[i + 1]), dd = Math.abs(da[i + 2] - db[i + 2]);
			sum += dr + dg + dd;
			const hit = dr > threshold || dg > threshold || dd > threshold;
			if (hit) { over += 1; columns[x] += 1; rows[y] += 1; }
			out.data[i] = hit ? Math.min(255, dr * gain) : 0;
			out.data[i + 1] = hit ? Math.min(255, dg * gain) : 0;
			out.data[i + 2] = hit ? Math.min(255, dd * gain) : 0;
			out.data[i + 3] = hit ? 255 : 0;
		}
	}
	ctx.putImageData(out, 0, 0);

	const pixels = width * height;
	const result = {
		width, height,
		mean: sum / (pixels * 3),
		overPct: (100 * over) / pixels,
		columns, rows,
		shift: await searchShift(a, b),
	};
	cache.set(key, result);
	paintDiff(result, page);
}

function paintDiff(result, page) {
	metric.innerHTML = '';
	const strong = document.createElement('b');
	strong.textContent = result.mean.toFixed(2);
	metric.append('当前 t=' + threshold + '：每通道平均差 ', strong, ' /255 · 超阈像素 ' + result.overPct.toFixed(2) + '%');
	drawProfile(el('colProfile'), result.columns, result.width);
	drawProfile(el('rowProfile'), result.rows, result.height);
	const note = el('diffNote');
	note.innerHTML = '';
	const b1 = document.createElement('b');
	b1.textContent = '（' + result.shift.dx + ', ' + result.shift.dy + '）';
	const b2 = document.createElement('b');
	b2.textContent = result.shift.meanBefore.toFixed(2) + ' → ' + result.shift.meanAfter.toFixed(2);
	note.append('差异按 |Δ| 放大后输出，低于阈值的通道置黑：黑色 = 一致。剖面条 = 每列/每行超阈值的像素数，峰值处就是没对齐的那一条。整体最优位移 ', b1, '（灰度下采样，', b2, '）：跌幅大说明整页平移，跌幅小说明差异仍在局部。');
	el('engineTag').textContent = 'UE ' + page.engine;
}

function drawProfile(canvas, counts, length) {
	canvas.width = Math.max(320, Math.min(1600, length));
	canvas.height = 46;
	const ctx = canvas.getContext('2d');
	const w = canvas.width, h = canvas.height;
	ctx.clearRect(0, 0, w, h);
	const max = Math.max(1, ...counts);
	const buckets = new Int32Array(w);
	let peak = 0;
	for (let i = 0; i < w; i += 1) {
		const from = Math.floor((i * length) / w);
		const to = Math.max(from + 1, Math.floor(((i + 1) * length) / w));
		let value = 0;
		for (let j = from; j < to; j += 1) value = Math.max(value, counts[j] || 0);
		buckets[i] = value;
		peak = Math.max(peak, value);
	}
	for (let i = 0; i < w; i += 1) {
		if (!buckets[i]) continue;
		const bar = Math.max(1, (buckets[i] / peak) * (h - 6));
		ctx.fillStyle = buckets[i] > peak * 0.5 ? '#7aa7ff' : '#3a4a6a';
		ctx.fillRect(i, h - bar, 1, bar);
	}
}

/** Downsamples both renders and searches ±4 samples for the translation with the lowest mean difference. */
async function searchShift(a, b) {
	// Same constants as src/metrics.ts bestShift(), so the browser and the acceptance gate report
	// the same offset for the same pair.
	const maxWidth = 480;
	const fullWidth = a.naturalWidth || 1920;
	const scale = Math.max(1, Math.floor(fullWidth / maxWidth));
	const w = Math.floor(fullWidth / scale), h = Math.floor((a.naturalHeight || 1080) / scale);
	const grab = (img) => {
		const canvas = document.createElement('canvas');
		canvas.width = w; canvas.height = h;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(img, 0, 0, w, h);
		return ctx.getImageData(0, 0, w, h).data;
	};
	const ga = grab(a), gb = grab(b);
	const lum = (data, x, y) => (data[(y * w + x) * 4] + data[(y * w + x) * 4 + 1] + data[(y * w + x) * 4 + 2]) / 3;
	const meanAt = (dx, dy) => {
		let sum = 0, count = 0;
		for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += 1) {
			for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x += 1) {
				sum += Math.abs(lum(ga, x, y) - lum(gb, x + dx, y + dy));
				count += 1;
			}
		}
		return count ? sum / count : Infinity;
	};
	const radius = 4;
	let best = { dx: 0, dy: 0, mean: meanAt(0, 0) };
	for (let dy = -radius; dy <= radius; dy += 1) {
		for (let dx = -radius; dx <= radius; dx += 1) {
			if (!dx && !dy) continue;
			const mean = meanAt(dx, dy);
			if (mean < best.mean) best = { dx, dy, mean };
		}
	}
	return { dx: best.dx * scale, dy: best.dy * scale, meanBefore: meanAt(0, 0), meanAfter: best.mean };
}

function loadImage(src) {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error('cannot load ' + src));
		img.src = src;
	});
}

for (const name of ENGINES) {
	const option = document.createElement('option');
	option.value = name;
	option.textContent = 'UE ' + name;
	engineSel.appendChild(option);
}
if (ENGINES.length <= 1) el('engineBar').hidden = true;

for (const doc of DOCS) {
	const li = document.createElement('li');
	const a = document.createElement('a');
	a.href = doc.href;
	a.textContent = doc.title;
	li.appendChild(a);
	if (doc.note) {
		const note = document.createElement('em');
		note.textContent = ' — ' + doc.note;
		li.appendChild(note);
	}
	el('docList').appendChild(li);
}

engineSel.addEventListener('change', () => { engine = engineSel.value; fillPages(); load(pageSel.value); });
pageSel.addEventListener('change', () => load(pageSel.value));
for (const button of document.querySelectorAll('[data-mode]')) button.addEventListener('click', () => setMode(button.dataset.mode));
thresholdInput.addEventListener('change', () => {
	threshold = Math.max(0, Math.min(64, Number(thresholdInput.value) || 0));
	if (mode === 'diff') drawDiff();
});
el('actual').addEventListener('change', (event) => document.body.classList.toggle('actual', event.target.checked));
const split = el('split');
const sliderStage = el('stageSlider');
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

fillPages();
if (PAGES.length) load(pageSel.value);

// Deep links: ?engine=5.7&page=<slug>&mode=side|slider|diff&split=<0-100>&t=<threshold>
const params = new URLSearchParams(location.search);
const wantedEngine = params.get('engine');
if (wantedEngine && ENGINES.includes(wantedEngine)) { engine = wantedEngine; engineSel.value = engine; fillPages(); load(pageSel.value); }
const wantedPage = params.get('page');
if (wantedPage && pagesForEngine(engine).some((page) => page.slug === wantedPage)) { pageSel.value = wantedPage; load(wantedPage); }
const startMode = params.get('mode');
if (startMode === 'side' || startMode === 'slider' || startMode === 'diff') setMode(startMode);
const startSplit = Number(params.get('split'));
if (Number.isFinite(startSplit) && startSplit > 0) setSplit(startSplit);
const startThreshold = Number(params.get('t'));
if (Number.isFinite(startThreshold) && startThreshold > 0) { threshold = startThreshold; thresholdInput.value = String(startThreshold); }
</script>
</body>
</html>
`;
}
