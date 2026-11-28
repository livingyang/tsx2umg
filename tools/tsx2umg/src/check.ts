/**
 * Static checks that mirror what TSX2UMGBuilder.cpp enforces at bake time, so an author (human
 * or Agent) gets the same answer in milliseconds instead of after a UE launch. Anything reported
 * here would be an `E_IR_*` error in the bake report.
 */

import { CONTROL_SPECS, type ChildEntry, type WidgetNode } from './jsx-runtime.ts';
import type { UmgIr } from './page.ts';

export interface Issue {
	code: string;
	path: string;
	message: string;
}

/** Panels that accept many children. */
const CONTAINERS = new Set([
	'CanvasPanel',
	'VerticalBox',
	'HorizontalBox',
	'Overlay',
	'GridPanel',
	'UniformGridPanel',
	'WrapBox',
	'WidgetSwitcher',
]);

/** Content widgets: exactly one child. */
const SINGLE_CONTAINERS = new Set(['SizeBox', 'ScaleBox', 'Border', 'ScrollBox', 'Button', 'CheckBox']);

const LEAVES = new Set(['Image', 'TextBlock', 'RichTextBlock', 'ProgressBar', 'Slider', 'SpinBox', 'Spacer', 'UserWidgetRef']);

const ALL = new Set([...CONTAINERS, ...SINGLE_CONTAINERS, ...LEAVES]);

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const COLOR_RE = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;

const CANVAS_SLOT_KEYS = new Set(['anchors', 'offsets', 'alignment', 'autoSize', 'z']);
/** Slots of a vbox / hbox: the only ones that understand the fill rule. */
const STRETCH_SLOT_KEYS = new Set(['padding', 'hAlign', 'vAlign', 'size', 'fillWeight']);
const ALIGN_SLOT_KEYS = new Set(['padding', 'hAlign', 'vAlign']);
const GRID_SLOT_KEYS = new Set(['padding', 'hAlign', 'vAlign', 'row', 'column', 'layer', 'rowSpan', 'columnSpan']);
const UNIFORM_GRID_SLOT_KEYS = new Set(['hAlign', 'vAlign', 'row', 'column']);
const WRAP_SLOT_KEYS = new Set(['padding', 'hAlign', 'vAlign', 'fill', 'fillSpanWhenLessThan']);

/** Which slot fields each parent understands. Mirrors the slot classes ApplySlot branches on. */
const SLOT_KEYS: Record<string, Set<string>> = {
	VerticalBox: STRETCH_SLOT_KEYS,
	HorizontalBox: STRETCH_SLOT_KEYS,
	Overlay: ALIGN_SLOT_KEYS,
	SizeBox: ALIGN_SLOT_KEYS,
	ScaleBox: ALIGN_SLOT_KEYS,
	Border: ALIGN_SLOT_KEYS,
	ScrollBox: ALIGN_SLOT_KEYS,
	WidgetSwitcher: ALIGN_SLOT_KEYS,
	Button: ALIGN_SLOT_KEYS,
	CheckBox: ALIGN_SLOT_KEYS,
	GridPanel: GRID_SLOT_KEYS,
	UniformGridPanel: UNIFORM_GRID_SLOT_KEYS,
	WrapBox: WRAP_SLOT_KEYS,
};

function isNumberArray(value: unknown, length: number): boolean {
	return Array.isArray(value) && value.length === length && value.every((v) => typeof v === 'number' && Number.isFinite(v));
}

function isInteger(value: unknown): boolean {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0;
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
	const keys = SLOT_KEYS[parentType];
	if (!keys) {
		issues.push({ code: 'E_IR_SLOT', path, message: `${parentType} takes no panel slot` });
		return;
	}
	for (const key of Object.keys(slot)) {
		if (!keys.has(key)) {
			issues.push({ code: 'E_IR_SLOT', path, message: `'${key}' is not a slot field of ${parentType}` });
		}
	}
	if (slot.padding !== undefined && !isNumberArray(slot.padding, 4)) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.padding must be 4 numbers [left, top, right, bottom]' });
	}
	for (const key of ['row', 'column', 'layer', 'rowSpan', 'columnSpan']) {
		if (slot[key] !== undefined && !isInteger(slot[key])) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: `slot.${key} must be a non-negative integer` });
		}
	}
	if (slot.size === 'fill' && slot.fillWeight !== undefined && typeof slot.fillWeight !== 'number') {
		issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.fillWeight must be a number' });
	}
	if (slot.fill !== undefined && typeof slot.fill !== 'boolean') {
		issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.fill must be a boolean' });
	}
	if (slot.fillSpanWhenLessThan !== undefined && typeof slot.fillSpanWhenLessThan !== 'number') {
		issues.push({ code: 'E_IR_SCHEMA', path, message: 'slot.fillSpanWhenLessThan must be a number' });
	}
}

function checkControl(widget: WidgetNode, path: string, issues: Issue[]): void {
	if (!widget.control) {
		return;
	}
	const spec = CONTROL_SPECS[widget.type];
	if (!spec) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `${widget.type} does not accept a control block` });
		return;
	}
	const allowed = new Set(spec.map(([, key]) => key));
	for (const key of Object.keys(widget.control)) {
		if (!allowed.has(key)) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: `'${key}' is not a ${widget.type} control property` });
		}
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

	checkControl(widget, path, issues);

	if (widget.type === 'TextBlock' || widget.type === 'RichTextBlock') {
		const text = widget.text;
		if (!text || (typeof text.key !== 'string' && typeof text.default !== 'string')) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: 'text needs text="..." or textKey="..."' });
		}
	} else if (widget.text) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `'text' is only valid on <text>/<richtext>, got ${widget.type}` });
	}

	if (widget.type === 'UserWidgetRef') {
		// A component reference is a *page name*, never an asset path. Anything that is not a bare
		// identifier would either leak the baked location into the source or, worse, let an author
		// point at an arbitrary WBP that the pipeline then cannot rehearse in the preview.
		if (typeof widget.ref !== 'string' || !NAME_RE.test(widget.ref)) {
			issues.push({ code: 'E_IR_REF', path, message: `<wbp> needs ref="<ComponentName>" (a page name, got '${String(widget.ref)}')` });
		}
		if (widget.children && widget.children.length) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: '<wbp> takes no children in v1: a sub-widget instance cannot host designer-time content' });
		}
		if (widget.text || widget.brush || widget.control) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: '<wbp> only accepts name/ref/slot/style/props' });
		}
		// `props` are per-instance overrides that the CLI folds into a component *variant*; only the
		// two author-visible values are supported, and the target must be a widget name inside the
		// component (existence is checked where the registry is known, in components.ts).
		if (widget.props !== undefined) {
			if (!widget.props || typeof widget.props !== 'object' || Array.isArray(widget.props)) {
				issues.push({ code: 'E_IR_SCHEMA', path, message: '<wbp> props must be an object of {<WidgetName>: {text?, color?}}' });
			} else {
				for (const [target, overrides] of Object.entries(widget.props)) {
					if (!NAME_RE.test(target)) {
						issues.push({ code: 'E_IR_SCHEMA', path, message: `<wbp> props target '${target}' must be a widget name` });
						continue;
					}
					if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
						issues.push({ code: 'E_IR_SCHEMA', path, message: `<wbp> props.${target} must be an object` });
						continue;
					}
					for (const [key, value] of Object.entries(overrides)) {
						if (key === 'text') {
							if (typeof value !== 'string') {
								issues.push({ code: 'E_IR_SCHEMA', path, message: `<wbp> props.${target}.text must be a string` });
							}
						} else if (key === 'color') {
							if (typeof value !== 'string' || !COLOR_RE.test(value)) {
								issues.push({ code: 'E_IR_SCHEMA', path, message: `<wbp> props.${target}.color must be #RRGGBB or #RRGGBBAA` });
							}
						} else {
							issues.push({ code: 'E_IR_SCHEMA', path, message: `<wbp> props.${target}.${key} is not supported (text | color)` });
						}
					}
				}
			}
		}
		// A sub-widget instance has no desired size of its own: its tree is a canvas that fills
		// whatever rect the slot hands it. Boxes that lay children out at their *desired* size
		// therefore give it 0x0 and everything inside overlaps at the origin. Canvas slots, Overlay,
		// Border/ScrollBox/Button (Fill) and a SizeBox with an explicit size all work.
		const noDesiredSizeParents = new Set(['VerticalBox', 'HorizontalBox', 'WrapBox', 'GridPanel', 'UniformGridPanel']);
		if (parentType && noDesiredSizeParents.has(parentType)) {
			issues.push({
				code: 'E_IR_REF',
				path,
				message: `<wbp> under ${parentType} would be laid out at 0x0 (a sub-widget has no desired size); wrap it in <sizebox width height> or move it to a canvas slot`,
			});
		}
	}

	if (widget.type === 'Image') {
		const brush = widget.brush;
		if (!brush || typeof brush.image !== 'string') {
			issues.push({ code: 'E_IR_SCHEMA', path, message: 'image brush needs src="<asset name>"' });
		}
	} else if (widget.brush && widget.type !== 'Border') {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `'brush' is only valid on <image>/<border>, got ${widget.type}` });
	}

	if (widget.brush?.drawAs !== undefined) {
		const drawAs = widget.brush.drawAs;
		if (drawAs !== 'image' && drawAs !== 'box' && drawAs !== 'border') {
			issues.push({
				code: 'E_IR_SCHEMA',
				path,
				message: `brush drawAs must be 'image' | 'box' | 'border', got ${String(drawAs)}`,
			});
		}
		if (widget.type !== 'Image') {
			// The baker applies DrawAs/Margin only to UImage (see TSX2UMGBuilder::ApplyBrush), so a
			// <border> brush accepted here would bake as a plain stretch and look correct in the IR
			// while being wrong in the engine.
			issues.push({
				code: 'E_IR_SCHEMA',
				path,
				message: `brush drawAs is only applied on <image>; use <image drawAs="box"> for nine-slice cards, or drop drawAs to keep a plain stretch`,
			});
		}
		if ((drawAs === 'box' || drawAs === 'border') && !Array.isArray(widget.brush.margin)) {
			issues.push({
				code: 'E_IR_SCHEMA',
				path,
				message: `brush drawAs="${drawAs}" needs margin=[left, top, right, bottom] (fractions of the texture, 0-1)`,
			});
		}
		if (drawAs === 'border') {
			issues.push({
				code: 'W_IR_SCHEMA',
				path,
				message: 'drawAs="border" leaves the middle empty and cannot be tinted in the web preview; author cards as drawAs="box"',
			});
		}
	}

	if (Array.isArray(widget.brush?.margin)) {
		const margin = widget.brush.margin;
		if (widget.type !== 'Image') {
			issues.push({
				code: 'E_IR_SCHEMA',
				path,
				message: `brush margin is only applied on <image> (nine-slice); a <border> brush ignores it at bake time`,
			});
		}
		// Slate feeds FSlateBrush::Margin into the 9-slice UV math directly, so the numbers are
		// fractions of the texture, not pixels.
		if (margin.length !== 4 || margin.some((value) => !Number.isFinite(Number(value)))) {
			issues.push({ code: 'E_IR_SCHEMA', path, message: 'brush margin must be 4 numbers' });
		} else {
			const values = margin.map(Number) as [number, number, number, number];
			if (values.some((value) => value < 0 || value >= 1)) {
				issues.push({
					code: 'E_IR_SCHEMA',
					path,
					message: `brush margin values are fractions of the texture and must be in [0, 1); got ${values.join(', ')}`,
				});
			}
			if (values[0] + values[2] >= 1 || values[1] + values[3] >= 1) {
				issues.push({
					code: 'E_IR_SCHEMA',
					path,
					message: `brush margin left+right and top+bottom must stay under 1 (a 0-size slice sheet collapses); got ${values.join(', ')}`,
				});
			}
		}
	}

	if (SINGLE_CONTAINERS.has(widget.type) && widget.children && widget.children.length > 1) {
		issues.push({ code: 'E_IR_SCHEMA', path, message: `${widget.type} accepts at most 1 child, got ${widget.children.length}` });
	}
	if (widget.children && !CONTAINERS.has(widget.type) && !SINGLE_CONTAINERS.has(widget.type)) {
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
	if (ir.root && !CONTAINERS.has(ir.root.type) && !SINGLE_CONTAINERS.has(ir.root.type)) {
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
