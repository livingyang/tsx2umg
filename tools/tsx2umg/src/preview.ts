/**
 * Web preview: IR -> a static HTML page that approximates the Slate layout.
 *
 * This is a *layout* preview, not a pixel-perfect renderer. It exists so an author can confirm
 * structure, spacing, copy and asset placement before spending an editor launch on a bake; the
 * authoritative screenshot is still the UMG one (docs §10.4, channel B).
 *
 * The mapping is one-to-one with the IR: canvas slots become absolutely positioned boxes with
 * percentage anchors, box slots become flex items, grid slots become CSS grid areas, and only
 * whitelisted widgets exist. Keeping the renderer this dumb is deliberate — anything smarter
 * would start disagreeing with Slate in ways that hide real bake bugs.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ChildEntry, WidgetNode } from './jsx-runtime.ts';
import type { UmgIr } from './page.ts';
import { decodePng } from './png.ts';

export type AssetMap = Record<string, string>;

/** Pixel size of an image asset, read from its file so the nine-slice can emit exact pixels. */
export type AssetSizes = Record<string, { w: number; h: number }>;

/** Everything the renderer needs besides the IR itself. */
export interface RenderContext {
	assets: AssetMap;
	assetSizes: AssetSizes;
	/** Component roots by page name, so `<wbp ref>` renders the real subtree instead of a stub. */
	components: Record<string, WidgetNode>;
}

const DEFAULT_FONT = 'system-ui, "Segoe UI", Roboto, "Songti SC", "Microsoft YaHei", sans-serif';

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function cssColor(hex: string | undefined): string | undefined {
	if (!hex) return undefined;
	if (hex.length === 9) {
		const alpha = parseInt(hex.slice(7, 9), 16) / 255;
		return `rgba(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)}, ${alpha})`;
	}
	if (hex.length === 7) {
		return hex;
	}
	return undefined;
}

function alignValue(value: unknown): string | undefined {
	if (value === 'center') return 'center';
	if (value === 'end') return 'flex-end';
	if (value === 'fill') return 'stretch';
	if (value === 'start' || value === 'left' || value === 'top') return 'flex-start';
	if (value === 'right') return 'flex-end';
	if (value === 'bottom') return 'flex-end';
	return undefined;
}

function paddingCss(slot: Record<string, unknown> | undefined): string | undefined {
	const padding = slot?.padding as number[] | undefined;
	if (!padding) return undefined;
	return `${padding[1]}px ${padding[2]}px ${padding[3]}px ${padding[0]}px`;
}

function canvasSlotCss(slot: Record<string, unknown> | undefined): string {
	const anchors = (slot?.anchors as number[] | undefined) ?? [0, 0, 0, 0];
	const offsets = (slot?.offsets as number[] | undefined) ?? [0, 0, 0, 0];
	const alignment = (slot?.alignment as number[] | undefined) ?? [0, 0];
	const autoSize = slot?.autoSize === true;

	const [minX, minY, maxX, maxY] = anchors;
	const [left, top, right, bottom] = offsets;
	const parts = [
		'position:absolute',
		`left:calc(${minX * 100}% + ${left}px)`,
		`top:calc(${minY * 100}% + ${top}px)`,
	];
	// Slate semantics: a stretch axis subtracts both insets from the anchor span; a point axis
	// (MinX == MaxX) treats the two offsets as the two edges, so the extent is right - left.
	if (autoSize) {
		parts.push('width:max-content', 'height:max-content');
	} else {
		parts.push(
			maxX === minX
				? `width:${Math.max(0, right - left)}px`
				: `width:calc(${(maxX - minX) * 100}% - ${left + right}px)`,
		);
		parts.push(
			maxY === minY
				? `height:${Math.max(0, bottom - top)}px`
				: `height:calc(${(maxY - minY) * 100}% - ${top + bottom}px)`,
		);
	}
	if (typeof slot?.z === 'number') parts.push(`z-index:${slot.z}`);
	parts.push(`transform:translate(${-alignment[0] * 100}%, ${-alignment[1] * 100}%)`);
	return parts.join(';');
}

function boxSlotCss(slot: Record<string, unknown> | undefined): string {
	if (!slot) return 'flex:0 0 auto';
	const parts: string[] = [];
	const padding = paddingCss(slot);
	if (padding) parts.push(`padding:${padding}`);
	const align = alignValue(slot?.hAlign);
	if (align) parts.push(`align-self:${align}`);
	if (slot.size === 'fill') {
		parts.push('flex:1 1 auto');
		if (typeof slot.fillWeight === 'number') parts.push(`flex-grow:${slot.fillWeight}`);
	} else {
		parts.push('flex:0 0 auto');
	}
	return parts.join(';');
}

function overlaySlotCss(slot: Record<string, unknown> | undefined): string {
	const parts = ['grid-area:1 / 1'];
	const padding = paddingCss(slot);
	if (padding) parts.push(`padding:${padding}`);
	const justify = alignValue(slot?.hAlign);
	if (justify) parts.push(`justify-self:${justify}`);
	const align = alignValue(slot?.vAlign);
	if (align) parts.push(`align-self:${align}`);
	return parts.join(';');
}

function gridSlotCss(slot: Record<string, unknown> | undefined): string {
	const row = (slot?.row as number | undefined) ?? 0;
	const column = (slot?.column as number | undefined) ?? 0;
	const rowSpan = (slot?.rowSpan as number | undefined) ?? 1;
	const columnSpan = (slot?.columnSpan as number | undefined) ?? 1;
	const parts = [
		`grid-row:${row + 1} / span ${rowSpan}`,
		`grid-column:${column + 1} / span ${columnSpan}`,
		`z-index:${(slot?.layer as number | undefined) ?? 0}`,
		// Slate lets a cell shrink below its content; CSS grid items default to min-content.
		'min-width:0',
		'min-height:0',
	];
	const padding = paddingCss(slot);
	if (padding) parts.push(`padding:${padding}`);
	const justify = alignValue(slot?.hAlign);
	if (justify) parts.push(`justify-self:${justify}`);
	const align = alignValue(slot?.vAlign);
	if (align) parts.push(`align-self:${align}`);
	return parts.join(';');
}

function wrapSlotCss(slot: Record<string, unknown> | undefined): string {
	const parts: string[] = [];
	const padding = paddingCss(slot);
	if (padding) parts.push(`padding:${padding}`);
	if (slot?.fill === true) parts.push('flex:1 1 auto');
	const align = alignValue(slot?.hAlign);
	if (align) parts.push(`align-self:${align}`);
	return parts.join(';');
}

function styleCss(widget: WidgetNode): string {
	const parts: string[] = [];
	const style = widget.style ?? {};
	const color = cssColor(style.color as string | undefined);
	if (color) parts.push(`--tint:${color}`);
	if (typeof style.opacity === 'number') parts.push(`opacity:${style.opacity}`);
	if (style.visible === false) parts.push('display:none');
	return parts.join(';');
}

/** Column count for the CSS grid approximation of GridPanel / UniformGridPanel. */
function gridColumns(widget: WidgetNode): number {
	let columns = 1;
	(widget.children ?? []).forEach((entry, index) => {
		const column = (entry.slot?.column as number | undefined) ?? (widget.type === 'UniformGridPanel' ? 0 : index);
		const span = (entry.slot?.columnSpan as number | undefined) ?? 1;
		columns = Math.max(columns, column + span);
	});
	return columns;
}

/** Row count for the same approximation; UniformGridPanel derives it from column count + order. */
function gridRows(widget: WidgetNode): number {
	let rows = 1;
	(widget.children ?? []).forEach((entry, index) => {
		let row = entry.slot?.row as number | undefined;
		if (row === undefined) {
			row = widget.type === 'UniformGridPanel' ? Math.floor(index / Math.max(1, gridColumns(widget))) : 0;
		}
		const span = (entry.slot?.rowSpan as number | undefined) ?? 1;
		rows = Math.max(rows, row + span);
	});
	return rows;
}

function renderChildren(widget: WidgetNode, ctx: RenderContext): string {
	return (widget.children ?? []).map((entry, index) => renderEntry(entry, widget, index, ctx)).join('');
}

function box(size: string, inner: string): string {
	return `<div style="${size}">${inner}</div>`;
}

function textInner(text: Record<string, unknown>, widgetStyle: string, fallbackTint: string): string {
	const content = (text.default as string | undefined) ?? (text.key as string | undefined) ?? '';
	const size = (text.size as number | undefined) ?? 24;
	const color = cssColor((text.color as string | undefined) ?? (text.fontColor as string | undefined)) ?? fallbackTint;
	const justify = (text.justify as string | undefined) ?? 'left';
	const align = justify === 'center' ? 'center' : justify === 'right' ? 'flex-end' : 'flex-start';
	// Single quotes inside the inline style attribute: a double quote would terminate the
	// attribute and silently drop every declaration after it (including font-size).
	const family = (text.font as string | undefined) ? `'asset-${text.font}', var(--font-family)` : 'var(--font-family)';
	return box(
		`width:100%;display:flex;align-items:center;justify-content:${align};font-family:${family};font-size:${size}px;line-height:1.2;color:${color};white-space:pre-wrap;${widgetStyle}`,
		escapeHtml(String(content)),
	);
}

function renderWidgetInner(widget: WidgetNode, widgetStyle: string, ctx: RenderContext): string {
	const tint = 'var(--tint, #FFFFFF)';
	const extra = widgetStyle ? `${widgetStyle};` : '';
	switch (widget.type) {
		case 'CanvasPanel':
			return box(`position:relative;width:100%;height:100%;${extra}`, renderChildren(widget, ctx));
		case 'VerticalBox':
			return box(`display:flex;flex-direction:column;width:100%;height:100%;${extra}`, renderChildren(widget, ctx));
		case 'HorizontalBox':
			return box(`display:flex;flex-direction:row;width:100%;height:100%;${extra}`, renderChildren(widget, ctx));
		case 'Overlay':
			return box(`display:grid;grid-template-columns:1fr;grid-template-rows:1fr;width:100%;height:100%;${extra}`, renderChildren(widget, ctx));
		case 'SizeBox': {
			// Slate: an unset override means "let the child decide"; a set override pins that axis
			// regardless of what the parent slot offers. Mirrored 1:1 with WidthOverride etc.
			const control = widget.control ?? {};
			const width = control.widthOverride as number | undefined;
			const height = control.heightOverride as number | undefined;
			const minWidth = control.minWidthOverride as number | undefined;
			const minHeight = control.minHeightOverride as number | undefined;
			const parts = [
				width !== undefined ? `width:${width}px` : 'width:100%',
				height !== undefined ? `height:${height}px` : 'height:100%',
				minWidth !== undefined ? `min-width:${minWidth}px` : '',
				minHeight !== undefined ? `min-height:${minHeight}px` : '',
			].filter(Boolean);
			// A flex column makes the height override bind the child (see the SizeBox branch in
			// renderEntry); without it a `height:100%` child of a fixed-height block still has to
			// walk an auto-height wrapper and silently ignores the override.
			return box(`${parts.join(';')};display:flex;flex-direction:column;box-sizing:border-box;${extra}`, renderChildren(widget, ctx));
		}
		case 'ScaleBox': {
			const scale = widget.control?.userScale as number | undefined;
			const transform = scale !== undefined ? `transform:scale(${scale});transform-origin:center;` : '';
			return box(`width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;${transform}${extra}`, renderChildren(widget, ctx));
		}
		case 'Border': {
			const control = widget.control ?? {};
			const bg = cssColor(widget.style?.color as string | undefined);
			const asset = widget.brush?.image as string | undefined;
			const padding = Array.isArray(control.padding)
				? (control.padding as number[])
				: typeof control.padding === 'number'
					? [control.padding, control.padding, control.padding, control.padding]
					: [0, 0, 0, 0];
			const justify = control.hAlign === 'center' ? 'center' : control.hAlign === 'right' ? 'flex-end' : 'flex-start';
			const align = control.vAlign === 'center' ? 'center' : control.vAlign === 'bottom' ? 'flex-end' : 'flex-start';
			// `data-asset` is the hook assetCss paints: a border with a src gets the texture, a
			// border without one keeps its flat brush color.
			const assetAttr = asset ? ` data-asset="${escapeHtml(asset)}"` : '';
			const slice = nineSlice(widget, ctx.assetSizes);
			if (slice) {
				return `<div${assetAttr} class="${slice.cls}" style="${slice.vars}display:flex;align-items:${align};justify-content:${justify};width:100%;height:100%;box-sizing:border-box;padding:${padding[1]}px ${padding[2]}px ${padding[3]}px ${padding[0]}px;background-color:${slice.fill};${extra}">${renderChildren(widget, ctx)}</div>`;
			}
			return `<div${assetAttr} style="display:flex;align-items:${align};justify-content:${justify};width:100%;height:100%;box-sizing:border-box;padding:${padding[1]}px ${padding[2]}px ${padding[3]}px ${padding[0]}px;background-repeat:no-repeat;background-size:100% 100%;background-color:${bg ?? '#FFFFFF22'};${extra}">${renderChildren(widget, ctx)}</div>`;
		}
		case 'GridPanel': {
			const columns = gridColumns(widget);
			const rows = gridRows(widget);
			// Slate truth: UGridPanel sizes every track from its cells' desired size; it does not
			// distribute leftover space. `auto` tracks + start packing reproduce that, which is why
			// the preview no longer looks "better" than UMG — it now looks the same.
			return box(
				`display:grid;grid-template-columns:repeat(${columns}, auto);grid-template-rows:repeat(${rows}, auto);justify-content:start;align-content:start;width:100%;height:100%;${extra}`,
				renderChildren(widget, ctx),
			);
		}
		case 'UniformGridPanel': {
			const columns = gridColumns(widget);
			const rows = gridRows(widget);
			const gap = (widget.control?.slotPadding as number | undefined) ?? 0;
			// minSlotWidth/minSlotHeight are a per-cell floor, not a stretch target.
			const minWidth = (widget.control?.minSlotWidth as number | undefined) ?? 0;
			const minHeight = (widget.control?.minSlotHeight as number | undefined) ?? 0;
			return box(
				`display:grid;grid-template-columns:repeat(${columns}, minmax(${minWidth}px, auto));grid-template-rows:repeat(${rows}, minmax(${minHeight}px, auto));gap:${gap}px;justify-content:start;align-content:start;width:100%;height:100%;${extra}`,
				renderChildren(widget, ctx),
			);
		}
		case 'WrapBox': {
			const inner = widget.control?.innerPadding as number[] | undefined;
			const gap = inner ? `${inner[1]}px ${inner[0]}px` : '0';
			return box(
				`display:flex;flex-direction:row;flex-wrap:wrap;align-content:flex-start;gap:${gap};width:100%;height:100%;${extra}`,
				renderChildren(widget, ctx),
			);
		}
		case 'ScrollBox': {
			const row = widget.control?.orientation === 'horizontal';
			const content = row
				? `display:flex;flex-direction:row;align-items:flex-start;`
				: `display:flex;flex-direction:column;align-items:stretch;`;
			return box(
				`width:100%;height:100%;overflow:auto;${content}${extra}`,
				renderChildren(widget, ctx),
			);
		}
		case 'WidgetSwitcher': {
			const active = (widget.control?.index as number | undefined) ?? 0;
			return box(
				`position:relative;width:100%;height:100%;${extra}`,
				(widget.children ?? [])
					.map((entry, index) => (index === active ? renderEntry(entry, widget, index, ctx) : ''))
					.join(''),
			);
		}
		case 'Button': {
			const bg = cssColor(widget.style?.color as string | undefined) ?? '#3A3A3A';
			return box(
				`display:flex;align-items:center;justify-content:center;width:100%;min-height:1px;padding:6px 16px;box-sizing:border-box;background:${bg};border-radius:4px;${extra}`,
				renderChildren(widget, ctx),
			);
		}
		case 'CheckBox': {
			// Flat skin, one spec with the baker (see TSX2UMGBuilder::ApplyFlatSkin): a 22x22 square
			// that only changes colour when checked. No tick glyph (that needs an imported texture),
			// no border (4.27 has no outline on FSlateBrush), no corner radius.
			const checked = widget.control?.checked === true;
			const fill = checked ? '#6FB3FF' : '#3A3A44';
			return box(
				`display:flex;flex-direction:row;align-items:center;gap:4px;width:100%;${extra}`,
				`<div style="width:22px;height:22px;background:${fill};flex:0 0 auto;"></div>${renderChildren(widget, ctx)}`,
			);
		}
		case 'Slider': {
			const control = widget.control ?? {};
			const min = (control.min as number | undefined) ?? 0;
			const max = (control.max as number | undefined) ?? 1;
			const value = (control.value as number | undefined) ?? min;
			const fraction = max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
			const handle = value.toFixed(2);
			// USlider has no "filled up to the value" segment (FSliderStyle only carries bar + thumb),
			// so the flat spec is a track, a square thumb, and nothing else.
			return `<div data-slider="1" data-value="${handle}" style="position:relative;width:100%;height:26px;display:flex;align-items:center;${extra}">
				<div style="position:absolute;left:0;right:0;height:6px;background:#3A3A44;"></div>
				<div style="position:absolute;left:calc(${fraction * 100}% - 9px);width:18px;height:18px;background:#F2F2F5;"></div>
			</div>`;
		}
		case 'SpinBox': {
			const control = widget.control ?? {};
			const value = (control.value as number | undefined) ?? 0;
			return box(
				`display:flex;flex-direction:row;align-items:center;justify-content:space-between;width:100%;background:#2A2A33;padding:4px 8px;box-sizing:border-box;${extra}`,
				`<span style="font-size:18px;color:${tint};">${String(value)}</span><span style="display:flex;flex-direction:column;color:#A7A7B4;font-size:12px;line-height:1;">▲▼</span>`,
			);
		}
		case 'ProgressBar': {
			const percent = Math.max(0, Math.min(1, (widget.control?.percent as number | undefined) ?? 0));
			const fill = cssColor(widget.control?.fillColor as string | undefined) ?? cssColor(widget.style?.color as string | undefined) ?? '#6FB3FF';
			const track = cssColor(widget.control?.trackColor as string | undefined) ?? '#2A2A33';
			// 12px is what UE's default marquee image measures, and the baker replaces the engine
			// style with flat brushes in exactly these two colours (see TSX2UMGBuilder progress).
			return box(
				`width:100%;height:12px;background:${track};${extra}`,
				`<div style="width:${percent * 100}%;height:100%;background:${fill};"></div>`,
			);
		}
		case 'Image': {
			const src = (widget.brush?.image as string | undefined) ?? '';
			const tintColor = cssColor(widget.style?.color as string | undefined);
			const slice = nineSlice(widget, ctx.assetSizes);
			if (slice) {
				return `<div data-asset="${escapeHtml(src)}" class="${slice.cls}" style="${slice.vars}width:100%;height:100%;background-color:${slice.fill};${extra}"></div>`;
			}
			// Slate multiplies the tint into the texture; a plain stretch has no slice sheet to do
			// that with, so it keeps the texture's own colours. `drawAs="box"` above is the path that
			// carries a tint faithfully.
			return `<div data-asset="${escapeHtml(src)}" style="width:100%;height:100%;background-repeat:no-repeat;background-size:100% 100%;background-color:${tintColor ?? 'transparent'};${extra}"></div>`;
		}
		case 'TextBlock':
			return textInner(widget.text ?? {}, extra, tint);
		case 'RichTextBlock':
			return textInner(widget.text ?? {}, extra, tint);
		case 'Spacer':
			return box(`width:100%;min-height:8px;${extra}`, '');
		case 'UserWidgetRef': {
			// The instance is a hole in the parent layout that the component's own tree fills. Rendering
			// the real subtree (rather than a placeholder) is what makes `<wbp>` previewable at all.
			const ref = widget.ref ?? '';
			const root = ctx.components[ref];
			if (!root) {
				return box(
					`width:100%;height:100%;display:flex;align-items:center;justify-content:center;border:1px dashed #C4485C;color:#C4485C;font-size:14px;box-sizing:border-box;${extra}`,
					escapeHtml(`missing component ${ref}`),
				);
			}
			return `<div data-wbp="${escapeHtml(ref)}" style="position:relative;width:100%;height:100%;${extra}">${renderWidgetInner(root, styleCss(root), ctx)}</div>`;
		}
		default:
			return '';
	}
}

function renderEntry(entry: ChildEntry, parent: WidgetNode | undefined, index: number, ctx: RenderContext): string {
	const parentType = parent?.type;
	const widget = entry.widget;
	let slotCss: string;
	switch (parentType) {
		case 'CanvasPanel':
			slotCss = canvasSlotCss(entry.slot);
			break;
		case 'Overlay':
			slotCss = overlaySlotCss(entry.slot);
			break;
		case 'GridPanel':
			slotCss = gridSlotCss({ ...entry.slot, column: (entry.slot?.column as number | undefined) ?? index, row: (entry.slot?.row as number | undefined) ?? 0 });
			break;
		case 'UniformGridPanel': {
			const column = (entry.slot?.column as number | undefined) ?? 0;
			const row = (entry.slot?.row as number | undefined) ?? 0;
			slotCss = `grid-row:${row + 1};grid-column:${column + 1};${alignValue(entry.slot?.hAlign) ? `justify-self:${alignValue(entry.slot?.hAlign)};` : ''}${alignValue(entry.slot?.vAlign) ? `align-self:${alignValue(entry.slot?.vAlign)};` : ''}`;
			break;
		}
		case 'WrapBox':
			slotCss = wrapSlotCss(entry.slot);
			break;
		case 'VerticalBox':
		case 'HorizontalBox':
			slotCss = boxSlotCss(entry.slot);
			break;
		case 'Button':
		case 'CheckBox':
		case 'Border':
		case 'SizeBox':
		case 'ScaleBox':
		case 'ScrollBox':
		case 'WidgetSwitcher': {
			// A content widget arranges its single child with an alignment of its own — for a Border
			// that is the *widget's* HorizontalAlignment (the `halign` control prop), not the child
			// slot's. Anything other than `fill` shrink-wraps the child, which is why a Border with
			// halign="left" makes the VBox inside it content-wide in UMG. `max-content` reproduces
			// the shrink; `fill` keeps the classic 100% stretch.
			const ownH = (parent?.control?.hAlign as string | undefined) ?? (entry.slot?.hAlign as string | undefined);
			const ownV = (parent?.control?.vAlign as string | undefined) ?? (entry.slot?.vAlign as string | undefined);
			const shrinkX = ownH !== undefined && ownH !== 'fill';
			const shrinkY = ownV !== undefined && ownV !== 'fill';
			const parts: string[] = [];
			if (parentType === 'SizeBox' && typeof parent?.control?.heightOverride === 'number') {
				// A SizeBox height override *constrains* the child; in CSS that only works if the
				// child may shrink below its content, hence the 0 basis and min-height:0.
				parts.push('flex:1 1 0', 'min-height:0');
				if (shrinkY) parts.push('height:max-content');
			} else {
				parts.push(shrinkX ? 'width:max-content;flex:0 1 auto' : 'flex:1 1 auto');
				if (shrinkY) parts.push('height:max-content;align-self:auto');
			}
			parts.push('min-width:0');
			const padding = paddingCss(entry.slot);
			if (padding) parts.push(`padding:${padding}`);
			slotCss = parts.join(';');
			break;
		}
		default:
			slotCss = 'position:relative;width:100%;height:100%';
	}

	const widgetStyle = styleCss(widget);
	return `<div data-widget="${widget.type}" data-name="${escapeHtml(widget.name)}" style="${slotCss}">${renderWidgetInner(widget, widgetStyle, ctx)}</div>`;
}

/**
 * Assets are preview-only: the file URL a manifest `src` points at. Font files additionally
 * register an `asset-<slug>` family so a TextBlock that names a font in the IR previews with
 * exactly the same TTF the pipeline imports into Unreal.
 */
function assetCss(assets: AssetMap): string {
	const fontExt = /\.(ttf|otf|woff2?)(?:$|\?)/i;
	const faces = Object.entries(assets)
		.filter(([, url]) => fontExt.test(url))
		.map(([name, url]) => `@font-face{font-family:"asset-${name}";src:url("${url}");font-display:block;}`);
	const images = Object.entries(assets)
		.filter(([, url]) => !fontExt.test(url))
		.map(
			([name, url]) =>
				`[data-asset="${escapeHtml(name)}"]{background-image:url("${url}");--ni:url("${url}");}`,
		);
	return [...faces, ...images].join('\n');
}

/**
 * Read the pixel size of each image asset so the nine-slice can emit real source pixels.
 * Assets are `pathToFileURL()` URLs for local files; anything else (a remote URL, a font) is
 * skipped and the slice falls back to percentages.
 */
function readAssetSizes(assets: AssetMap): AssetSizes {
	const sizes: AssetSizes = {};
	const fontExt = /\.(ttf|otf|woff2?)(?:$|\?)/i;
	for (const [name, url] of Object.entries(assets)) {
		if (fontExt.test(url) || !url.startsWith('file://')) continue;
		try {
			const file = fileURLToPath(url);
			const png = decodePng(readFileSync(file));
			sizes[name] = { w: png.width, h: png.height };
		} catch {
			// A failed read only costs the exact corner; the preview still renders.
		}
	}
	return sizes;
}

/**
 * Slate's `Box` draw type is a nine-slice whose slice sheet is `FSlateBrush::Margin`, a **fraction
 * of the texture** (0–1) rather than pixels. Measured on 4.27 (examples/nine-slice.umg.tsx):
 * `0.25` on a 64px texture draws a 16px corner, and the corner stays 16px no matter how large the
 * widget is — the fraction is resolved against the *texture*, not against the widget.
 *
 * CSS has no way to nine-slice a *tinted* background, so the brush colour is painted as
 * `background-color` and the nine-slice becomes a mask (Chromium/WebKit): the mask carries the
 * geometry, the colour stays exact. Slices are emitted in texture pixels — CSS `border-image-slice`
 * numbers are source pixels — so they shrink and grow exactly like Slate's.
 *
 * `border` (centre omitted) is not reproduced: `border-image` without `fill` cannot be tinted, and
 * UMG's own `border` slices tile, so the two never agree pixel for pixel.
 */
function nineSlice(widget: WidgetNode, sizes: AssetSizes): { cls: string; vars: string; fill: string } | undefined {
	const brush = widget.brush ?? {};
	const margin = brush.margin as number[] | undefined;
	if (brush.drawAs !== 'box' || !Array.isArray(margin) || margin.length !== 4) return undefined;
	const size = sizes[String(brush.image ?? '')];
	// `border-image-slice` numbers are source pixels, so resolve the fractions against the texture
	// here (left/right from the width, top/bottom from the height, exactly like Slate). Without a
	// readable size the percentages carry the same proportions, just not the exact corner.
	const slices = margin.map((value, index) => {
		const fraction = Number(value);
		if (!size) return `${Math.round(fraction * 1000) / 10}%`;
		const side = index === 0 || index === 2 ? size.w : size.h;
		return `${Math.max(0, Math.round(fraction * side))}`;
	});
	const widths = margin.map((value, index) => {
		const fraction = Number(value);
		if (!size) return `${Math.round(fraction * 1000) / 10}%`;
		const side = index === 0 || index === 2 ? size.w : size.h;
		return `${Math.max(0, Math.round(fraction * side))}px`;
	});
	const tint = cssColor(widget.style?.color as string | undefined);
	return {
		cls: 'nslice',
		vars: `--ns:${slices.join(' ')};--nw:${widths.join(' ')};`,
		fill: tint ?? '#FFFFFF',
	};
}

const NINE_SLICE_CSS = `
  /* nine-slice, Slate Box semantics: the slice sheet is a fraction of the texture, the corners are
     drawn at that texture size and the edges + centre stretch. The mask carries the shape so the
     brush tint (background-color) stays exact. */
  [data-asset].nslice { box-sizing: border-box; background-image: none; background-repeat: no-repeat;
    -webkit-mask-box-image-source: var(--ni);
    -webkit-mask-box-image-slice: var(--ns) fill;
    -webkit-mask-box-image-width: var(--nw);
    -webkit-mask-box-image-repeat: stretch; }
  @supports not (-webkit-mask-box-image-source: none) {
    [data-asset].nslice { border-style: solid; border-width: var(--nw); background: none;
      border-image-source: var(--ni); border-image-slice: var(--ns) fill; border-image-repeat: stretch; }
  }
`;

export interface RenderOptions {
	/**
	 * The HUD strip (page name, size, text count). It is genuinely useful when a human opens the
	 * preview, and pure noise in a screenshot that will be diffed against the UMG render, so
	 * `shot-web` turns it off.
	 */
	hud?: boolean;
	/**
	 * Pin the stage to the top-left instead of centring it. Headless Chromium's layout viewport
	 * can be a few pixels wider than `--window-size` (a minimum window width), and a centred
	 * stage then lands ~6px right of x=0 while the screenshot starts at x=0 — every diff would
	 * carry that offset. Capture mode removes the dependency on viewport arithmetic.
	 */
	capture?: boolean;
}

export function renderHtml(
	ir: UmgIr,
	assets: AssetMap = {},
	components: Record<string, WidgetNode> = {},
	options: RenderOptions = {},
): string {
	const showHud = options.hud !== false;
	const centered = options.capture !== true;
	const ctx: RenderContext = { assets, assetSizes: readAssetSizes(assets), components };
	const [width, height] = ir.design;
	const body = renderEntry({ widget: ir.root }, undefined, 0, ctx);
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>TSX2UMG preview — ${escapeHtml(ir.name)}</title>
<style>
  :root { color-scheme: dark; --font-family: ${DEFAULT_FONT.replace(/"/g, "'")}; }
  html, body { margin: 0; height: 100%; background: #101014; }
  body { display: ${centered ? 'flex' : 'block'}; align-items: ${centered ? 'center' : 'flex-start'}; justify-content: ${centered ? 'center' : 'flex-start'}; font-family: ${DEFAULT_FONT}; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: #000; box-shadow: 0 0 0 1px #2a2a33; }
  #hud { position: fixed; left: 12px; bottom: 10px; font: 12px/1.4 ui-monospace, monospace; color: #7a7a86; }
${assetCss(assets)}
${NINE_SLICE_CSS}
</style>
</head>
<body>
<div id="stage">${body}</div>
${showHud ? `<div id="hud">${escapeHtml(ir.name)} · ${width}×${height} · ${ir.texts.length} localizable texts · layout preview only, bake for the real UMG</div>` : ''}
</body>
</html>
`;
}

