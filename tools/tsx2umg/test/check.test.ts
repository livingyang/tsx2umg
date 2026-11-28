import { describe, expect, test } from 'bun:test';
import { checkIr, type Issue } from '../src/check.ts';
import type { UmgIr } from '../src/page.ts';

function codes(issues: Issue[]): string[] {
	return issues.map((issue) => issue.code);
}

/** A minimal legal page: one CanvasPanel root, one child with a fill slot. */
function base(): UmgIr {
	return {
		schema: 'umg-ir/1',
		name: 'T',
		design: [100, 100],
		root: {
			type: 'CanvasPanel',
			name: 'Root',
			children: [{ slot: { anchors: [0, 0, 1, 1] }, widget: { type: 'TextBlock', name: 'A', text: { default: 'x' } } }],
		},
		texts: [{ key: 'a.x', default: 'x' }],
	};
}

describe('check mirrors the baker', () => {
	test('accepts a legal page', () => {
		expect(checkIr(base())).toEqual([]);
	});

	test('rejects a duplicate widget name under one parent', () => {
		const ir = base();
		ir.root.children!.push({ slot: { anchors: [0, 0, 1, 1] }, widget: { type: 'TextBlock', name: 'A', text: { default: 'y' } } });
		expect(codes(checkIr(ir))).toContain('E_IR_NAME');
	});

	test('rejects a canvas child with no anchors and no offsets', () => {
		const ir = base();
		ir.root.children![0].slot = {};
		expect(codes(checkIr(ir))).toContain('E_IR_SLOT');
	});

	test('rejects a box slot field on a canvas child', () => {
		const ir = base();
		ir.root.children![0].slot = { anchors: [0, 0, 1, 1], padding: [0, 0, 0, 0] };
		expect(codes(checkIr(ir)).join(' ')).toContain('E_IR_SLOT');
	});

	test('rejects text on a non-TextBlock widget', () => {
		const ir = base();
		ir.root.children![0].widget = { type: 'Image', name: 'Img', brush: { image: 'T_Bg' }, text: { default: 'x' } };
		expect(codes(checkIr(ir))).toContain('E_IR_SCHEMA');
	});

	test('rejects a bad colour literal', () => {
		const ir = base();
		ir.root.children![0].widget.style = { color: '#FFF' };
		expect(codes(checkIr(ir))).toContain('E_IR_SCHEMA');
	});

	test('rejects a non-container root', () => {
		const ir = base();
		ir.root = { type: 'TextBlock', name: 'Txt', text: { default: 'x' } };
		expect(codes(checkIr(ir))).toContain('E_IR_SCHEMA');
	});

	test('rejects duplicate localizable keys', () => {
		const ir = base();
		ir.texts.push({ key: 'a.x', default: 'dupe' });
		expect(codes(checkIr(ir))).toContain('E_IR_SCHEMA');
	});
});

describe('check/brush nine-slice', () => {
	/** Replace the base page child with an Image that carries the given brush. */
	function imagePage(brush: Record<string, unknown>): UmgIr {
		const ir = base();
		ir.root.children = [
			{ slot: { anchors: [0, 0, 1, 1] }, widget: { type: "Image", name: "A", brush: brush as never } },
		];
		return ir;
	}

	test("accepts a box brush with fractional margins", () => {
		expect(checkIr(imagePage({ image: "T_Card", drawAs: "box", margin: [0.25, 0.25, 0.25, 0.25] }))).toEqual([]);
	});

	test("rejects pixel-looking margins, which saturate Slate's UV math", () => {
		expect(codes(checkIr(imagePage({ image: "T_Card", drawAs: "box", margin: [16, 16, 16, 16] })))).toContain("E_IR_SCHEMA");
	});

	test("requires a margin when drawAs slices", () => {
		expect(codes(checkIr(imagePage({ image: "T_Card", drawAs: "box" })))).toContain("E_IR_SCHEMA");
	});

	test("rejects a slice sheet that leaves no middle", () => {
		expect(codes(checkIr(imagePage({ image: "T_Card", drawAs: "box", margin: [0.6, 0.25, 0.5, 0.25] })))).toContain("E_IR_SCHEMA");
	});

	test("only warns about drawAs=border, which the web preview cannot tint", () => {
		const issues = checkIr(imagePage({ image: "T_Card", drawAs: "border", margin: [0.25, 0.25, 0.25, 0.25] }));
		expect(codes(issues)).toEqual(["W_IR_SCHEMA"]);
	});

	test("rejects drawAs/margin on a <border>, which the baker would silently stretch", () => {
		const ir = base();
		ir.root.children = [
			{
				slot: { anchors: [0, 0, 1, 1] },
				widget: { type: "Border", name: "B", brush: { image: "T_Card", drawAs: "box", margin: [0.25, 0.25, 0.25, 0.25] } as never },
			},
		];
		const issues = checkIr(ir);
		expect(codes(issues).filter((code) => code === "E_IR_SCHEMA").length).toBeGreaterThanOrEqual(2);
	});
});
