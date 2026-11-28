import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { loadPage } from '../src/load.ts';
import { toIr } from '../src/page.ts';
import { renderHtml } from '../src/preview.ts';

const EXAMPLE = path.join(import.meta.dirname, '..', 'examples', 'main-menu.umg.tsx');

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
