/**
 * Static checks that mirror what TSX2UMGBuilder.cpp enforces at bake time, so an author (human
 * or Agent) gets the same answer in milliseconds instead of after a UE launch. Anything reported
 * here would be an `E_IR_*` error in the bake report.
 */

import type { ChildEntry, WidgetNode } from './jsx-runtime.ts';
import type { UmgIr } from './page.ts';

export interface Issue {
	code: string;
	path: string;
	message: string;
}

const CONTAINERS = new Set(['CanvasPanel', 'VerticalBox', 'HorizontalBox', 'Overlay', 'SizeBox', 'Button']);
const LEAVES = new Set(['Image', 'TextBlock', 'Spacer']);
const ALL = new Set([...CONTAINERS, ...LEAVES]);

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const COLOR_RE = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;

const CANVAS_SLOT_KEYS = new Set(['anchors', 'offsets', 'alignment', 'autoSize', 'z']);
const BOX_SLOT_KEYS = new Set(['padding', 'hAlign', 'vAlign', 'size', 'fillWeight']);

function isNumberArray(value: unknown, length: number): boolean {
	return Array.isArray(value) && value.length === length && value.every((v) => typeof v === 'number' && Number.isFinite(v));
}

function checkSlot(entry: ChildEntry, path: string, parentType: string, issues: Issue[]): void {
	const slot = entry.slot;
	if (parentType === 'CanvasPanel') {
		if (!slot || (slot.anchors === undefined && slot.offsets === undefined)) {
			issues.push({ code: 'E_IR_SLOT', path, message: 'child of CanvasPanel needs slot.anchors or slot.offsets' });
			return;
		}
		for (const key of Object.keys(slot)) {
			if (!CANVAS_SLOT_KEYS.has(key)) {
				issues.push({ code: 'E_IR_SLOT', path, message: `'${key}' is not a canvas slot field` });
			}
		}
		if (slot.anchors !== undefined && !isNumberArray(slot.anchors, 4)) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.anchors must be 4 numbers [minX, minY, maxX, maxY]' });
		}
		if (slot.offsets !== undefined && !isNumberArray(slot.offsets, 4)) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.offsets must be 4 numbers [left, top, right, bottom]' });
		}
		if (slot.alignment !== undefined && !isNumberArray(slot.alignment, 2)) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.align must be 2 numbers [x, y]' });
		}
		return;
	}

	if (!slot) {
		return;
	}
	for (const key of Object.keys(slot)) {
		if (!BOX_SLOT_KEYS.has(key)) {
			issues.push({ code: 'E_IR_SLOT', path, message: `'${key}' is not a box slot field (parent is ${parentType})` });
		}
	}
	if (slot.padding !== undefined && !isNumberArray(slot.padding, 4)) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.padding must be 4 numbers [left, top, right, bottom]' });
	}
	if (slot.size === 'fill' && slot.fillWeight !== undefined && typeof slot.fillWeight !== 'number') {
		issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.fillWeight must be a number' });
	}
}

function checkWidget(widget: WidgetNode, parentType: string | undefined, siblingNames: Set<string>, issues: Issue[], path: string): void {
	if (!widget || typeof widget !== 'object') {
		issues.push({ code: 'E_IR_SCHEMA', path, message: 'widget is not an object' });
		return;
	}
	if (!ALL.has(widget.type)) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `'${String(widget.type)}' is not a whitelisted widget type` });
		return;
	}
	if (typeof widget.name !== 'string' || !NAME_RE.test(widget.name)) {
		issues.push({ code: 'E_IR_NAME', path, message: `widget name '${String(widget.name)}' must match ${NAME_RE}` });
	}
	if (siblingNames.has(widget.name)) {
		issues.push({ code: 'E_IR_NAME', path, message: `duplicate widget name '${widget.name}' under the same parent` });
	}
	siblingNames.add(widget.name);

	if (widget.style) {
		const color = widget.style.color;
		if (color !== undefined && (typeof color !== 'string' || !COLOR_RE.test(color))) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: `style.color '${String(color)}' must look like #RRGGBB or #RRGGBBAA` });
		}
	}

	if (widget.type === 'TextBlock') {
		const text = widget.text;
		if (!text || (typeof text.key !== 'string' && typeof text.default !== 'string')) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: 'text needs text="..." or textKey="..."' });
		}
	} else if (widget.text) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `'text' is only valid on <text>, got ${widget.type}` });
	}

	if (widget.type === 'Image') {
		const brush = widget.brush;
		if (brush && typeof brush.image !== 'string') {
			issues.push({ code: 'E_IR_SCHEMA', path, message: 'image brush needs src="<asset name>"' });
		}
	} else if (widget.brush) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `'brush' is only valid on <image>, got ${widget.type}` });
	}

	if (widget.type === 'Button' && widget.children && widget.children.length > 1) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `button accepts at most 1 child, got ${widget.children.length}` });
	}
	if (widget.children && !CONTAINERS.has(widget.type)) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `${widget.type} cannot have children` });
	}

	const childNames = new Set<string>();
	(widget.children ?? []).forEach((entry, index) => {
		const childPath = `${path}/children[${index}]`;
		if (!entry || typeof entry !== 'object' || !entry.widget) {
			issues.push({ code: 'E_IR_SCHEMA', path: childPath, message: 'child must be { slot?, widget }' });
			return;
		}
		checkSlot(entry, childPath, widget.type, issues);
		checkWidget(entry.widget, widget.type, childNames, issues, `${childPath}/widget`);
	});
}

export function checkIr(ir: UmgIr): Issue[] {
	const issues: Issue[] = [];
	if (ir.schema !== 'umg-ir/1') {
		issues.push({ code: 'E_IR_SCHEMA', path: '$', message: `schema must be 'umg-ir/1', got '${String(ir.schema)}'` });
	}
	if (typeof ir.name !== 'string' || !NAME_RE.test(ir.name)) {
		issues.push({ code: 'E_IR_NAME', path: '$', message: `page name '${String(ir.name)}' must be a valid asset name (${NAME_RE})` });
	}
	if (!Array.isArray(ir.design) || ir.design.length !== 2 || !ir.design.every((v) => typeof v === 'number' && v > 0)) {
		issues.push({ code: 'E_IR_SCHEMA', path: '$', message: 'design must be [width, height] with positive numbers' });
	}
	checkWidget(ir.root, undefined, new Set(), issues, '$/root');
	if (ir.root && !CONTAINERS.has(ir.root.type)) {
		issues.push({ code: 'E_IR_SCHEMA', path: '$/root', message: 'root must be a container' });
	}
	const seenKeys = new Set<string>();
	for (const entry of ir.texts ?? []) {
		if (!entry.key) continue;
		if (seenKeys.has(entry.key)) {
			issues.push({ code: 'E_IR_SCHEMA', path: '$/texts', message: `duplicate text key '${entry.key}'` });
		}
		seenKeys.add(entry.key);
	}
	return issues;
}
