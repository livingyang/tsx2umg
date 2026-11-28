import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPage } from '../src/load.ts';
import { toIr } from '../src/page.ts';
import { renderHtml } from '../src/preview.ts';

const EXAMPLE = path.join(import.meta.dirname, '..', 'examples', 'main-menu.umg.tsx');
const NINE_SLICE_EXAMPLE = path.join(import.meta.dirname, '..', 'examples', 'nine-slice.umg.tsx');
// 64x64 white rounded rectangle, 16px corners — the shape the nine-slice fixtures use.
const CARD_PNG = pathToFileURL(path.join(import.meta.dirname, 'fixtures', 'nine-slice.png')).href;

describe('preview/assets', () => {
	test('a font asset becomes @font-face and the TextBlock names the family', async () => {
		const { page } = await loadPage(EXAMPLE);
		const html = renderHtml(toIr(page), { F_Title: 'file:///tmp/title.ttf', T_Bg: 'file:///tmp/bg.png' });

		expect(html).toContain('@font-face{font-family:"asset-F_Title"');
		expect(html).toContain('font-family:"asset-F_Title"');
		// Textures stay background images; fonts must not be painted as one.
		expect(html).toContain('data-asset="T_Bg"]{background-image:url("file:///tmp/bg.png")');
		expect(html).not.toContain('data-asset="F_Title"]{background-image');
	});
});

describe('preview/nine-slice', () => {
	test('drawAs="box" turns the brush margin into texture pixels for the CSS mask', async () => {
		const { page } = await loadPage(NINE_SLICE_EXAMPLE);
		const html = renderHtml(toIr(page), { T_Card: CARD_PNG });

		// 0.25 of a 64px texture is 16px, which is what CSS border-image-slice numbers mean.
		expect(html).toContain('class="nslice"');
		expect(html).toContain('--ns:16 16 16 16');
		expect(html).toContain('--nw:16px 16px 16px 16px');
		// The tint is a background colour under a mask, so the texture must not paint itself.
		expect(html).toContain('-webkit-mask-box-image-slice: var(--ns) fill');
		expect(html).toContain('background-color:rgba(45, 108, 223, 1)');
		// The control keeps the plain stretch path.
		expect(html).toContain('background-size:100% 100%');
	});

	test('an unreadable texture falls back to percentages instead of guessing pixels', async () => {
		const { page } = await loadPage(NINE_SLICE_EXAMPLE);
		const html = renderHtml(toIr(page), { T_Card: 'file:///tmp/missing.png' });

		expect(html).toContain('--ns:25% 25% 25% 25%');
	});
});
