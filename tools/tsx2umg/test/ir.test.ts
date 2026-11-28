import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { checkIr } from '../src/check.ts';
import { loadPage } from '../src/load.ts';
import { toIr } from '../src/page.ts';

const EXAMPLE = path.join(import.meta.dirname, '..', 'examples', 'main-menu.umg.tsx');

describe('umg-ir/1', () => {
	test('the example page becomes a clean IR', async () => {
		const { page } = await loadPage(EXAMPLE);
		const ir = toIr(page);

		expect(ir.schema).toBe('umg-ir/1');
		expect(ir.name).toBe('MainMenu');
		expect(ir.design).toEqual([1920, 1080]);
		expect(ir.texts).toHaveLength(3);
		expect(checkIr(ir)).toEqual([]);
	});

	test('is deterministic: same page, byte-identical IR', async () => {
		const { page } = await loadPage(EXAMPLE);
		const first = JSON.stringify(toIr(page));
		const second = JSON.stringify(toIr(page));
		expect(first).toBe(second);
	});

	test('keeps localizable keys out of the JSX reserved word', async () => {
		const { page } = await loadPage(EXAMPLE);
		const ir = toIr(page);
		expect(ir.texts.map((entry) => entry.key)).toEqual(['mainmenu.title', 'mainmenu.start', 'mainmenu.quit']);
	});
});
