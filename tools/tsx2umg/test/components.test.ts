import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { checkIr } from '../src/check.ts';
import { collectRefs, expandVariants, loadComponentDir, planComponents, COMPONENT_ASSET_ROOT } from '../src/components.ts';
import { loadPage } from '../src/load.ts';
import { toIr, type UmgIr } from '../src/page.ts';
import type { WidgetNode } from '../src/jsx-runtime.ts';

const EXAMPLES = path.join(import.meta.dirname, '..', 'examples');
const COMPONENT_DIR = path.join(EXAMPLES, 'components');
const HOST = path.join(EXAMPLES, 'component-host.umg.tsx');

/** A canvas root holding exactly the given children. */
function canvasIr(name: string, children: Array<{ widget: WidgetNode; slot?: Record<string, unknown> }>): UmgIr {
	return {
		schema: 'umg-ir/1',
		name,
		design: [1920, 1080],
		root: { type: 'CanvasPanel', name: 'Root', children },
		texts: [],
	};
}

function wbp(name: string, ref: string): WidgetNode {
	return { type: 'UserWidgetRef', name, ref };
}

describe('component pages', () => {
	test('every page in components/ declares component: true and loads', async () => {
		const registry = await loadComponentDir(COMPONENT_DIR);
		expect(registry.issues).toEqual([]);
		expect([...registry.byName.keys()].sort()).toEqual(['StatCard', 'StatPair']);
		expect(COMPONENT_ASSET_ROOT).toBe('/Game/Generated/UI/Components');
	});

	test('component-host is a clean IR and its refs resolve dependency-first', async () => {
		const { page } = await loadPage(HOST);
		const ir = toIr(page);
		expect(checkIr(ir)).toEqual([]);
		const registry = await loadComponentDir(COMPONENT_DIR);
		const plan = planComponents(ir, registry);
		expect(plan.issues).toEqual([]);
		// StatPair itself uses StatCard, so StatCard must come first or the parent would store a
		// class that was never saved.
		expect(plan.order.map((entry) => entry.name)).toEqual(['StatCard', 'StatPair']);
		expect([...collectRefs(ir.root)].sort()).toEqual(['StatCard', 'StatPair']);
	});

	test('a missing ref is an E_IR_REF, not a late bake failure', async () => {
		const registry = await loadComponentDir(COMPONENT_DIR);
		const ir = canvasIr('Host', [{ widget: wbp('A', 'NoSuchComponent') }]);
		const plan = planComponents(ir, registry);
		expect(plan.order).toEqual([]);
		expect(plan.issues.map((issue) => issue.code)).toEqual(['E_IR_REF']);
	});

	test('a ref cycle is reported once and terminates', async () => {
		const registry = {
			dir: 'components',
			issues: [],
			byName: new Map([
				['A', { name: 'A', file: 'A.umg.tsx', ir: canvasIr('A', [{ widget: wbp('InA', 'B') }]) }],
				['B', { name: 'B', file: 'B.umg.tsx', ir: canvasIr('B', [{ widget: wbp('InB', 'A') }]) }],
			]),
		};
		const ir = canvasIr('Host', [{ widget: wbp('UseA', 'A') }]);
		const plan = planComponents(ir, registry);
		expect(plan.issues.some((issue) => issue.message.includes('component cycle'))).toBe(true);
	});

	test('an instance carries no children and no asset path', () => {
		const withChildren: WidgetNode = {
			type: 'UserWidgetRef',
			name: 'Inst',
			ref: 'StatCard',
			children: [{ widget: { type: 'TextBlock', name: 'T', text: { default: 'x' } } }],
		};
		const withPath: WidgetNode = { type: 'UserWidgetRef', name: 'Inst2', ref: '/Game/Generated/UI/Components/WBP_StatCard' };
		const codes = checkIr(canvasIr('Host', [{ widget: withChildren }, { widget: withPath }])).map((issue) => issue.code);
		expect(codes).toContain('E_IR_SCHEMA');
		expect(codes).toContain('E_IR_REF');
	});
});

/** A two-text component so a variant has something to override. */
function textComponent(name: string): UmgIr {
	const slot = (top: number) => ({ anchors: [0, 0, 0, 0] as [number, number, number, number], offsets: [0, top, 100, top + 30] as [number, number, number, number] });
	return canvasIr(name, [
		{ widget: { type: 'TextBlock', name: 'Title', text: { default: 'base' }, style: { color: '#FFFFFFFF' } }, slot: slot(0) },
		{ widget: { type: 'TextBlock', name: 'Value', text: { default: '0' } }, slot: slot(40) },
	]);
}

describe('sub-widget props (instance variants)', () => {
	async function registryWith(ir: UmgIr) {
		const registry = { dir: 'components', issues: [], byName: new Map([[ir.name, { name: ir.name, file: `${ir.name}.umg.tsx`, ir }]]) };
		return registry;
	}

	test('props bake into one shared variant and leave no props in the IR', async () => {
		const registry = await registryWith(textComponent('Card'));
		const ir = canvasIr('Host', [
			{ widget: { type: 'UserWidgetRef', name: 'A', ref: 'Card', props: { Value: { text: '12.4k' } } } },
			{ widget: { type: 'UserWidgetRef', name: 'B', ref: 'Card', props: { Value: { text: '12.4k' } } } },
			{ widget: { type: 'UserWidgetRef', name: 'C', ref: 'Card', props: { Value: { text: '9.9k' } } } },
			{ widget: { type: 'UserWidgetRef', name: 'D', ref: 'Card' } },
		]);
		const result = expandVariants(ir, registry);
		expect(result.issues).toEqual([]);
		const refs = result.ir.root.children!.map((entry) => entry.widget.ref);
		expect(refs[0]).toBe(refs[1]);
		expect(refs[0]).toMatch(/^Card__[0-9a-f]{6}$/);
		expect(refs[2]).not.toBe(refs[0]);
		expect(refs[3]).toBe('Card');
		expect(result.ir.root.children!.some((entry) => entry.widget.props)).toBe(false);
		// The input is untouched: the page module's JSX nodes are shared across prepare passes.
		expect(ir.root.children![0]!.widget.ref).toBe('Card');
		expect(ir.root.children![0]!.widget.props).toBeDefined();
		// Deduplicated: two variants on top of the base page.
		expect([...registry.byName.keys()].sort()).toEqual(['Card', 'Card__' + refs[0]!.split('__')[1], refs[2]!].sort());

		const variant = registry.byName.get(refs[0]!)!;
		expect(variant.ir.name).toBe(refs[0]!);
		const value = variant.ir.root.children!.find((entry) => entry.widget.name === 'Value')!.widget;
		expect(value.text!.default).toBe('12.4k');
		// The base page is untouched: variants never mutate the authored component.
		const base = registry.byName.get('Card')!.ir.root.children!.find((entry) => entry.widget.name === 'Value')!.widget;
		expect(base.text!.default).toBe('0');
	});

	test('a variant joins the DAG so the baker saves it before the page', async () => {
		const registry = await registryWith(textComponent('Card'));
		const ir = canvasIr('Host', [
			{ widget: { type: 'UserWidgetRef', name: 'A', ref: 'Card', props: { Title: { text: 'hi', color: '#FF0000FF' } } } },
		]);
		const expanded = expandVariants(ir, registry);
		expect(expanded.issues).toEqual([]);
		const plan = planComponents(expanded.ir, registry);
		expect(plan.issues).toEqual([]);
		expect(plan.order.map((entry) => entry.name)).toEqual([expect.stringMatching(/^Card__[0-9a-f]{6}$/)]);
	});

	test('props on an unknown widget, or text on a non-text widget, are reported', async () => {
		const registry = await registryWith(textComponent('Card'));
		const ir = canvasIr('Host', [
			{ widget: { type: 'UserWidgetRef', name: 'A', ref: 'Card', props: { Nope: { text: 'x' } } } },
		]);
		expect(expandVariants(ir, registry).issues.map((issue) => issue.code)).toEqual(['E_IR_REF']);

		const ir2 = canvasIr('Host', [{ widget: { type: 'UserWidgetRef', name: 'A', ref: 'Card', props: { Value: { color: '#00FF00FF' } } } }]);
		expect(expandVariants(ir2, await registryWith(textComponent('Card'))).issues).toEqual([]);
	});

	test('check.ts rejects a malformed props object before any baking', () => {
		const bad = canvasIr('Host', [
			{ widget: { type: 'UserWidgetRef', name: 'A', ref: 'Card', props: { Value: { size: 20 } } } },
			{ widget: { type: 'UserWidgetRef', name: 'B', ref: 'Card', props: { Value: { color: 'red' } } } },
		]);
		const codes = checkIr(bad).map((issue) => issue.code);
		expect(codes.filter((code) => code === 'E_IR_SCHEMA').length).toBe(2);
	});
});
