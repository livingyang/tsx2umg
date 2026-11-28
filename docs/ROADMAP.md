# 后续工作计划

2026-11-28 归档。基线、优先级、验收判据。命令与引擎事实见 [HANDOFF](HANDOFF.md)，契约见 [设计文档](web-to-umg-design.md)。

## 1. 起点（可复现的现状）

八页 × 两引擎全验收通过（t=8，全分辨率，`accept-baseline.json`）：

| 页面 | mean/255 | >8 像素占比 | 说明 |
|---|---|---|---|
| anchor-probe | 0.00 | 0.00% | 渲染目标 / DPI / 根内缩精确，1 设计像素 = 1 图像像素 |
| nine-slice | 0.34 | 0.70% | 九宫格四尺寸四色 + 整图拉伸对照，残差只剩抗锯齿 |
| main-menu | 1.48 | 1.31% | 文字页 |
| text-probe | 3.12 | 1.96% | 纯文字，Slate 字形比浏览器小 2–5% |
| component-host | 6.66 | 5.19% | 子 WBP 四种放置 |
| controls-gallery | 6.74 | 6.98% | 唯一还"看得出差"的页面：checkbox / slider / spinbox 引擎皮肤 |
| stat-card | 9.90 | 8.56% | 组件页，文字占比大 |
| stat-pair | 9.73 | 8.41% | 同上 |

旁证：`bun test` 44 通过、`tsc` 干净、`accept --ci` 站点 1587 KB（预算 8 MB）。4.27 与 5.7 同页互比 `mean 0.000–0.128`，所以引擎维度不需要第三套基线。

## 2. 排期原则

1. **先让数字可信，再加新东西**。任何一项合入都要能在 `accept` 上读出前后差，否则不做。
2. **先补已有页面的"看得出的差"，再扩控件面**。画廊里那三个引擎皮肤控件是肉眼唯一的欠账，收益直接、风险低。
3. **需要运行时能力的控件（list/tile/tree）放最后**：纯离线烘焙给不出 entry widget 与 item 数据源，做也只能做空壳。
4. **跨代适配（G2 5.0–5.6）在功能面冻结后做**，否则每加一个控件就要乘三代验证成本。

## 3. P0 — 收口（1–2 天量级）

### P0.1 推送本地提交（阻塞项，需人工）
`origin/main` 落后本地 8 个提交（最新 `55a0c47`）。push 卡在凭据交互，只能由有凭据的机器执行；推完顺带打 tag。未推送期间，任何"线上站点已更新"的说法都只对本地 `docs/` 成立。

### P0.2 `CheckBox` / `Slider` / `SpinBox` 换 flat brush 自绘
本轮唯一还剩的观感差。做法照搬 button / progress 已走通的路径：整份 `FCheckBoxStyle` / `FSliderStyle` / `USpinBox` 的 style 用纯色 flat brush 覆盖，mark（勾、手柄）按设计像素画。

- 验收：`controls-gallery` 的 `over` 从 6.98% 降到 5% 以下，且 4.27 / 5.7 数值一致到小数第二位；页面截图上勾选框与滑块手柄不再有明显色块。
- 风险：`FCheckBoxStyle` / `FSliderStyle` 有十几个子 brush，4.27 与 5.7 字段名有出入 → 差异仍只许落在 `TSX2UMGCompat.cpp`（CI 守卫会拦）。
- 若某项风格属性在 4.27 取不到：先查头文件，取不到就放弃该项（不再试 `GetBrush` 之类不存在的 API，见 HANDOFF §7）。

### P0.3 静默忽略变成显式错误
`<border>` 上的 `drawAs` / `margin` 目前被烘焙器直接无视（`ApplyBrush` 只对 `Image` 分支设 DrawAs/Margin），作者写了以为生效，只在成图上炸。三种收口方式选一：

- 让 `<border>` 也支持（要改 C++ `ApplyBrush` 的 `if (Image)` 分支，并确认 `UBorder` 的 brush 在控件尺寸变化时仍按九宫格铺）；
- 或 `check` 直接报 `E_*`；
- 或保留但写进站点"已知差异"。

建议先做第二条（零 C++ 风险），等真有需求再做第一条。

### P0.4 站点把本轮结论摆到页面上
`docs/ROADMAP.md` 已被导航收录，README / HANDOFF 已互链。剩一件事：`nine-slice` 页面的 `gaps` 字段补上"mask 路径仅 Chromium/WebKit；其它浏览器降级到 `border-image`，几何对、tint 丢"，否则读者会以为所有浏览器都像素一致。

## 4. P1 — 产品面（两周量级）

| 项 | 为什么现在做 | 验收判据 |
|---|---|---|
| 子 WBP 实例 props（`FBPVariableDescription`） | 组件化只差这一步就能带默认值参数 | `component-host` 上给子 WBP 传一个颜色/文本，两通道出图一致 |
| 纹理压缩与包体 | 现在 uncompressed BGRA8 + `TC_EditorIcon`，一张 1920×1080 背景就 ~8 MB | 改 `TC_UserInterface2D` + 重压后 `uasset` 体积下降且像素级无差（`anchor-probe` 仍 0.00） |
| 字体子集化 + OFL 文本 | CJK 全量字体 10 MB+，许可文本还没随仓库 | 子集字体下 `main-menu` 文字页 `mean` 不升；`LICENSE`/`NOTICE` 齐 |
| 九宫格角钳制语义 | 控件小于 2×角像素时 CSS 与 Slate 各自钳，行为可能不一致 | 加一个 120×40（小于 2×16）的用例，写明两边结果并进基线 |
| 预览 tint 的跨浏览器保底 | Firefox/Safari 走 `border-image` 丢 tint | 给出可接受的降级说明，或用生成 mask PNG 的方案实测 |

## 5. P2 — 需要新架构（不排期）

- `list` / `tile` / `tree`：需要 entry widget + 运行时 item 数据源，离线烘焙给不出条目；`combo` / `retainer` / `blur` 同理要运行时或后处理。
- G2（5.0–5.6）与 5.9 适配：Compat 里仍 `#error`；每加一个控件都乘三代验证成本，所以排在功能面之后。
- 消费侧接入：`puerts-web` 改 submodule 消费本插件。
- 软著材料（源码清单 + 50 行/页 PDF 脚本）：用户已明确让位给功能开发。

## 6. 不做的事（避免反复讨论）

- 插件内实现 `radius` 圆角属性或烘焙期生成圆角贴图 → 已定：圆角/描边一律九宫格贴图，纯色用 `<border>`，由作者在 TSX 里自选。
- 落 `metrics.json` 之类的数字报告文件 → 数字只在 `accept-baseline.json`（断言输入）与站点运行时计算里存在。
- 用 `Brush.ImageSize` 兜底九宫格 → 实测无收益且恶化画廊（`6.74 → 8.47`），已回滚，勿重试。
- `UEditorAssetLibrary::SaveLoadedAsset` 以外的手工 `SavePackage` 路径、手工填 `FTexturePlatformData` → 见 HANDOFF §7。

## 7. 建议的下一步（单点）

如果只做一件事：**P0.2**。它是当前唯一肉眼可见的差异来源，收益可量化（`controls-gallery` 一个数字），改动面被 `Compat` 层限制住，且不引入新契约。P0.1 建议同步做掉，否则所有结果只停留在本地。
