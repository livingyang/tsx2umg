/**
 * Web preview: IR -> a static HTML page that approximates the Slate layout.
 *
 * This is a *layout* preview, not a pixel-perfect renderer. It exists so an author can confirm
 * structure, spacing, copy and asset placement before spending an editor launch on a bake; the
 * authoritative screenshot is still the UMG one (docs §10.4, channel B).
 *
 * The mapping is one-to-one with the IR: canvas slots become absolutely positioned boxes with
 * percentage anchors, box slots become flex items, and only whitelisted widgets exist. Keeping
 * the renderer this dumb is deliberate — anything smarter would start disagreeing with Slate in
 * ways that hide real bake bugs.
 */

import type { ChildEntry, WidgetNode } from './jsx-runtime.ts';
import type { UmgIr } from './page.ts';

export type AssetMap = Record<string, string>;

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
	if (value === 'start') return 'flex-start';
	return undefined;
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
	const padding = slot.padding as number[] | undefined;
	if (padding) parts.push(`padding:${padding[1]}px ${padding[2]}px ${padding[3]}px ${padding[0]}px`);
	const align = alignValue(slot.hAlign);
	if (align) parts.push(`align-self:${align}`);
	if (slot.size === 'fill') {
		parts.push('flex:1 1 auto');
		if (typeof slot.fillWeight === 'number') parts.push(`flex-grow:${slot.fillWeight}`);
	} else {
		parts.push('flex:0 0 auto');
	}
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

function renderChildren(widget: WidgetNode): string {
	return (widget.children ?? []).map((entry) => renderEntry(entry, widget.type)).join('');
}

function box(size: string, inner: string): string {
	return `<div style="${size}">${inner}</div>`;
}

function renderWidgetInner(widget: WidgetNode, widgetStyle: string): string {
	const tint = 'var(--tint, #FFFFFF)';
	const extra = widgetStyle ? `${widgetStyle};` : '';
	switch (widget.type) {
		case 'CanvasPanel':
			return box(`position:relative;width:100%;height:100%;${extra}`, renderChildren(widget));
		case 'VerticalBox':
			return box(`display:flex;flex-direction:column;width:100%;height:100%;${extra}`, renderChildren(widget));
		case 'HorizontalBox':
			return box(`display:flex;flex-direction:row;width:100%;height:100%;${extra}`, renderChildren(widget));
		case 'Overlay':
			return box(`display:grid;width:100%;height:100%;${extra}`, renderChildren(widget));
		case 'SizeBox':
			return box(`width:100%;height:100%;${extra}`, renderChildren(widget));
		case 'Button': {
			const bg = cssColor(widget.style?.color as string | undefined) ?? '#3A3A3A';
			return box(
				`display:flex;align-items:center;justify-content:center;width:100%;min-height:1px;padding:6px 16px;box-sizing:border-box;background:${bg};border-radius:4px;${extra}`,
				renderChildren(widget),
			);
		}
		case 'Spacer':
			return box(`width:100%;min-height:8px;${extra}`, '');
		case 'Image': {
			const src = (widget.brush?.image as string | undefined) ?? '';
			const tintColor = cssColor(widget.style?.color as string | undefined);
			return `<div data-asset="${escapeHtml(src)}" style="width:100%;height:100%;background-repeat:no-repeat;background-size:100% 100%;background-color:${tintColor ?? 'transparent'};${extra}"></div>`;
		}
		case 'TextBlock': {
			const text = widget.text ?? {};
			const content = (text.default as string | undefined) ?? (text.key as string | undefined) ?? '';
			const size = (text.size as number | undefined) ?? 24;
			const color = cssColor((text.color as string | undefined) ?? (widget.style?.color as string | undefined)) ?? tint;
			const justify = (text.justify as string | undefined) ?? 'left';
			const align = justify === 'center' ? 'center' : justify === 'right' ? 'flex-end' : 'flex-start';
			// Single quotes inside the inline style attribute: a double quote would terminate the
			// attribute and silently drop every declaration after it (including font-size).
			const family = (text.font as string | undefined)
				? `'asset-${text.font}', var(--font-family)`
				: 'var(--font-family)';
			return box(
				`width:100%;display:flex;align-items:center;justify-content:${align};font-family:${family};font-size:${size}px;line-height:1.2;color:${color};white-space:pre-wrap;${extra}`,
				escapeHtml(String(content)),
			);
		}
		default:
			return '';
	}
}

function renderEntry(entry: ChildEntry, parentType: string | undefined): string {
	const widget = entry.widget;
	const slotCss = parentType === 'CanvasPanel'
		? canvasSlotCss(entry.slot)
		: parentType
			? boxSlotCss(entry.slot)
			: 'position:relative;width:100%;height:100%';

	const widgetStyle = styleCss(widget);
	return `<div data-widget="${widget.type}" data-name="${escapeHtml(widget.name)}" style="${slotCss}">${renderWidgetInner(widget, widgetStyle)}</div>`;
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
		.map(([name, url]) => `[data-asset="${escapeHtml(name)}"]{background-image:url("${url}");}`);
	return [...faces, ...images].join('\n');
}

export function renderHtml(ir: UmgIr, assets: AssetMap = {}): string {
	const [width, height] = ir.design;
	const body = renderEntry({ widget: ir.root }, undefined);
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>TSX2UMG preview — ${escapeHtml(ir.name)}</title>
<style>
  :root { color-scheme: dark; --font-family: ${DEFAULT_FONT.replace(/"/g, "'")}; }
  html, body { margin: 0; height: 100%; background: #101014; }
  body { display: flex; align-items: center; justify-content: center; font-family: ${DEFAULT_FONT}; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: #000; box-shadow: 0 0 0 1px #2a2a33; }
  #hud { position: fixed; left: 12px; bottom: 10px; font: 12px/1.4 ui-monospace, monospace; color: #7a7a86; }
${assetCss(assets)}
</style>
</head>
<body>
<div id="stage">${body}</div>
<div id="hud">${escapeHtml(ir.name)} · ${width}×${height} · ${ir.texts.length} localizable texts · layout preview only, bake for the real UMG</div>
</body>
</html>
`;
}
