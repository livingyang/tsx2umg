import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { checkIr } from '../src/check.ts';
import { loadPage } from '../src/load.ts';
import { toIr } from '../src/page.ts';
import { TAG_TO_TYPE, type WidgetNode } from '../src/jsx-runtime.ts';

const GALLERY = path.join(import.meta.dirname, '..', 'examples', 'controls-gallery.umg.tsx');

function collectTypes(node: WidgetNode, into: Set<string>): void {
	into.add(node.type);
	for (const entry of node.children ?? []) collectTypes(entry.widget, into);
}

function walk(node: WidgetNode, visit: (node: WidgetNode) => void): void {
	visit(node);
	for (const entry of node.children ?? []) walk(entry.widget, visit);
}

describe('controls gallery', () => {
	test('is a clean IR', async () => {
		const { page } = await loadPage(GALLERY);
		const ir = toIr(page);
		expect(checkIr(ir)).toEqual([]);
	});

	test('instantiates every whitelisted widget type', async () => {
		const { page } = await loadPage(GALLERY);
		const ir = toIr(page);
		const types = new Set<string>();
		collectTypes(ir.root, types);
		// UserWidgetRef is excluded on purpose: it needs a baked component page behind it, so it has
		// its own acceptance page (component-host.umg.tsx) instead of a card in the gallery.
		const expected = new Set([...Object.values(TAG_TO_TYPE)].filter((type) => type !== 'UserWidgetRef'));
		expect([...expected].filter((type) => !types.has(type))).toEqual([]);
	});

	test('carries control blocks only on the widgets that declare them', async () => {
		const { page } = await loadPage(GALLERY);
		const ir = toIr(page);
		walk(ir.root, (node) => {
				if (node.type === 'ProgressBar') expect(node.control?.percent).toBeNumber();
		if (node.type === 'WidgetSwitcher') expect(node.control?.index).toBe(0);
			if (node.type === 'UniformGridPanel') expect(node.control?.slotPadding).toBeNumber();
		});
	});

	test('rejects a control key the widget does not declare', async () => {
		const { page } = await loadPage(GALLERY);
		const ir = toIr(page);
		const broken = structuredClone(ir);
		walk(broken.root, (node) => {
			if (node.type === 'WidgetSwitcher') node.control = { index: 0, percent: 0.5 };
		});
		const issues = checkIr(broken);
		expect(issues.some((issue) => issue.message.includes("'percent' is not a WidgetSwitcher control property"))).toBe(true);
	});

	test('rejects a slot field the parent does not support', async () => {
		const { page } = await loadPage(GALLERY);
		const ir = toIr(page);
		const broken = structuredClone(ir);
		walk(broken.root, (node) => {
			if (node.type === 'GridPanel') node.children![0].slot = { ...node.children![0].slot, anchors: [0, 0, 1, 1] };
		});
		const issues = checkIr(broken);
		expect(issues.some((issue) => issue.message.includes("'anchors' is not a slot field of GridPanel"))).toBe(true);
	});
});
