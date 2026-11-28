# 交接文档 — TSX2UMG（2026-11-28 归档）

本文件是当前状态快照：做了什么、验证到什么程度、哪里还有坑、下一步按什么顺序推。设计层面的完整契约在 `docs/web-to-umg-design.md`（尤其 §10.4.1 记录了最近的实测结论），本文件只写"接手时立刻需要知道的事"。

---

## 1. 一句话现状

`TSX (.umg.tsx) → IR → C++ 插件烘焙 → 原生 WBP + 自动导入 Texture/Font` 这条链路已经端到端跑通，并且有了**双出图验收**（web 通道 + UMG 通道各一张 PNG，颜色已对齐到 ≤2/255）。剩下的是布局/度量层面的四条 parity 差异，不是"跑不通"，是"两边不一致"。

---

## 2. 仓库与环境

| 项 | 值 |
|---|---|
| 仓库 | `C:\developer\ue5\tsx2umg`，remote `origin` = https://github.com/livingyang/tsx2umg（**public**，main 已推送含 tag） |
| 旧仓库 | `C:\developer\ue5\puerts-web`（private remote `livingyang/puerts-web`，tag `v0.1.0`/`v0.2.0`，5 条提交未 push） |
| 引擎 | `C:\Program Files\Epic Games\UE_5.7`（本机另有 5.0 / 5.8，无 4.27 / 5.9） |
| 工具链 | Bun 1.3.14、Node 22、TypeScript 5.9.3 |
| Shell | **PowerShell 7（pwsh）**，本机 Bash 不可用 |
| 插件性质 | 纯 C++、`Type: Editor` 模块；不引 Python、不依赖第三方插件（`mem://preference/p1_AQKSQnCcThY`） |

Host 工程是 Blueprint-only 空工程（`EngineAssociation "5.7"`），只为了让插件有地方挂载；`Host/Plugins/TSX2UMG` 是指向仓库 `Plugins/TSX2UMG` 的 junction（已 gitignore，用 `scripts/link-host.ps1` 重建）。

---

## 3. 目录结构

```
Plugins/TSX2UMG/Source/TSX2UMG/
  Private/TSX2UMGModule.cpp       模块注册（Editor-only）
  Private/TSX2UMGCommandlet.cpp   入口：-run=TSX2UMG（读 IR、调度下面的处理链）
  Private/TSX2UMGRunner.cpp       单次烘焙的编排：资产 → 控件树 → 保存
  Private/TSX2UMGImporter.cpp     纹理 / 字体导入（ImageWrapper 解码、UFontFace+UFont）
  Private/TSX2UMGBuilder.cpp      IR -> WidgetTree（slot、brush、text、font）
  Private/TSX2UMGCompat.cpp       跨版本包装（SetLayout / SetPadding / ApplyBoxAlign…）
  Private/TSX2UMGShot.cpp         通道 B：FWidgetRenderer automation test + PNG 读回
tools/tsx2umg/                    Bun workspace（作者侧全部工具）
  src/{load,jsx-runtime,page,check,preview,serve,unreal,shot-web,cli}.ts
           load.ts 负责 TSX import + 类型检查，编译期白名单在 jsx-runtime.ts 的 JSX 类型里
  test/{ir,check,preview}.test.ts            12 个用例
  test/fixtures/main-menu.ir.json            golden IR（CI 逐字节比对）
  examples/{main-menu,bgtest,redtest}.umg.tsx
Host/Host.uproject               空宿主工程
docs/                            设计文档 / 竞品调研 / 提取计划 / 本文件
scripts/{link-host.ps1,link-host.sh,make-fixtures.ps1}
build/                           全部产物（gitignore）
```

---

## 4. 命令速查

```powershell
$env:UE_ROOT="C:\Program Files\Epic Games\UE_5.7"
$env:TSX2UMG_PROJECT="C:\developer\ue5\tsx2umg\Host\Host.uproject"
cd C:\developer\ue5\tsx2umg\tools\tsx2umg

bun src/cli.ts check   examples/main-menu.umg.tsx
bun src/cli.ts preview examples/main-menu.umg.tsx --assets build/assets.json
bun src/cli.ts bake    examples/main-menu.umg.tsx --assets build/assets.json --force
bun src/cli.ts shot    /Game/Generated/UI/WBP_MainMenu --out build/shots/umg_main-menu.png --size 1920x1080
bun src/cli.ts shot-web examples/main-menu.umg.tsx --assets build/assets.json
bun src/cli.ts verify  examples/main-menu.umg.tsx --assets build/assets.json   # 一次出两张图

bun test; bun x tsc --noEmit
```

插件编译（增量约 9s）：

```powershell
& "C:\Program Files\Epic Games\UE_5.7\Engine\Build\BatchFiles\Build.bat" HostEditor Win64 Development `
  -Project="C:\developer\ue5\tsx2umg\Host\Host.uproject" -WaitMutex
```

日志：`build/bake.log`、`build/shot.log`；引擎日志 `Host/Saved/Logs/Host.log`（带 `-log` 时 stdout 几乎为空，必须读这个文件）。

---

## 5. 已完成并验证

1. **IR 一致性**：迁移后新仓库产出的 IR 与旧仓库 hash 完全相同。
2. **烘焙**：`WBP_*.uasset` 落在 `/Game/Generated/UI`，变量名由 IR 指定，重复烘焙 GUID 稳定。
3. **纹理（灰度问题已解决）**：自解码 PNG → 只填 `Source` 的 BGRA8 资产 → shot 侧检测 `GetSizeX()!=PlatformData->SizeX` 时重建设备资源 → brush 显式 `SetResourceObject` + `ImageType=FullColor`。主菜单渐变正常出图。
4. **字体两端同步**：同一份 TTF，UE 侧 `UFontFace` + `UFont`(Runtime composite)，预览侧 `@font-face` 注册 `asset-<Name>`；标题不再出现 `BASIC LATIN` 方框。
5. **通道 A 接入 CLI**：`shot-web` 成为一等命令，`verify` 同时产出 `web_*.png` 与 `umg_*.png`。
6. **颜色空间**：shot 改为"读原始字节 → 当线性值 → sRGB 编码"，`bUseGammaCorrection` 保持 false。同点位与 web 误差 ≤2/255。
7. **预览侧字体 bug**：inline style 里的双引号截断属性导致 `font-size` 丢失（标题按 16px 渲染），已改单引号。

当前最佳产物：`build/shots/web_main-menu.png`、`build/shots/umg_main-menu.png`。

---

## 6. 已知未解决（按优先级）

1. **VBox 子项宽度语义不一致**：web 侧按钮撑满 slot（518px），UMG 侧按内容宽度居中。需要选定一种语义写进设计文档的 slot 规范，然后两边都改。
2. **UMG 内容整体左偏**：`MenuBox` 内容中心落在 x≈830，设计点 960。怀疑 `ApplyCanvasSlot` 的 anchors/offsets → size 换算与 `bAutoSize` 组合处。
3. **按钮底色偏暗**：UMG `28,77,163` vs web `46,108,222`（后者就是 `#2D6CDF`）。tint 叠加了默认 button 刷子，不是纯色填充。
4. **字体度量差异**：同 TTF 同 `size:72`，标题宽 web 340 / umg 455。验收基准应是"外框尺寸与断行点"，不是整图 diff。

**待用户拍板**

- `verify` 是否要量化差异（输出 `metrics.json`：bbox 偏差 / SSIM / ΔE），还是保持"两边出图 + 人看"。
- 纹理压缩策略：现在 uncompressed BGRA8 + `TC_EditorIcon`，包体偏大；是否换编辑器内重压或 DDC 路径。

**已知未做**

- 字体子集化（现在整字体导入；换成 Noto Sans SC 这类 CJK 会有 10MB+ 资产）；OFL 许可文本尚未随仓库。
- 4.27 / 5.0–5.6 / 5.9 的兼容通道未写；`-Force` 指纹跳过逻辑未接。
- 消费侧未接：`puerts-web` 还没改成 submodule 消费该插件，两仓文档未去重。
- 软著材料（源码清单 + 50 行/页 PDF 生成脚本）未开始（用户已明确让位给功能开发）。

---

## 7. 引擎 API 事实与"勿重试"清单

**已核实可复用**

- `UTexture2D::GetSizeX()` 读 `PrivatePlatformData->SizeX`（`Texture2D.cpp:349`），加载早期可能是占位 32，与 `GetPlatformData()->SizeX` 不一致。
- `FTexturePlatformData` 5.7 无 `NumSlices` 字段，用 `SetNumSlices()`。
- `UTextureFactory` 没有 `MaxTextureSize`（`UTexture::MaxTextureSize` 默认 0 = 无限）。
- `FSlateBrush::SetResourceObject()` 是唯一刷新 `ImageType` 的接口；`ImageType` 虽是 UPROPERTY，但直接赋值不一定被 Slate 认。
- `FSlateFontInfo::FontObject` 是 `TObjectPtr<const UObject>`，构造用 `FSlateFontInfo(const UObject*, float, FName)`，需要 `#include "Engine/Font.h"`。
- `UFont::FontCacheType = Runtime` 才适合 CJK；`FTypefaceEntry("Regular")` 后挂 `FFontData(Face)`。
- `FWidgetRenderer(false)` 的目标是线性，`ReadPixels` 拿字节后需 `ConvertFLinearColorsToFColorSRGB` 编码；`ReadLinearColorPixels` 会多解码一次，别用。
- `PNGCompressImageArray` 要 `TArray<uint8, FDefaultAllocator64>` + `TArrayView<const FColor>`。

**试过、做不通、别再试**

- `UpdateResourceWithParams(ForceRebuild|Synchronous)`（含 `PreEditChange/PostEditChange` 包裹）：commandlet 下平台数据始终 0。
- 手工塞 `FTexturePlatformData`：`GetSizeX()` 仍读占位尺寸，图完全不画。
- `FinishCachePlatformData()` 手工调用：文档禁止，会留编译管理器崩溃风险。
- `-run=TSX2UMGShot`：shot 是 automation test，不是 commandlet，只能 `-ExecCmds="Automation RunTests TSX2UMG.Shot;Quit"`。
- `UWidgetBlueprint::OnVariableAdded()`：一调就 ensure，`-unattended` 下致命。
- `UFontFileImportFactory`：取 `GEditor` 子系统，commandlet 崩。
- 大写标签（`<Text>`）绕过白名单。
- `Host.uproject` 若不禁 `NNEDenoiser`，启动即崩。

---

## 8. 索引

- 设计契约：`docs/web-to-umg-design.md`（IR schema、slot 规范、字体契约、三条截图通道、§10.4.1 实测记录）
- 竞品与差异：`docs/landscape.md`（结论：概念层无空白，**没有项目用 TSX 当作者层**）
- 提取与仓库重排：`docs/extraction-plan.md`、`docs/PROVENANCE.md`
- 参考实现（只读，不依赖）：`C:\Program Files\Epic Games\UE_5.0\Engine\Plugins\Marketplace\PSD2UMG\Source\PSD2UMG\Private\PSD2UMGCacheFactory.cpp`

---

## 9. 接手后第一步建议

先修 §6 的第 2、3 条（偏移与按钮 tint）：两条都是小改动，但它们是其余测量的基准——基准不正，"字体度量差 115px"这种结论会失真。修完再碰宽度语义，最后才做字体度量比对与 `metrics.json` 自动化。

---

## 10. 归档动作

- 仓库已推送到 GitHub（public）：`main` 分支 + tag `v0.2.0` / `v0.3.0`。`origin` 已设好，直接 `git push` 即可。
- 公开发生在本文件提交之后，与软著登记不冲突：软著是形式审查，不要求"申请日前未公开"，登记保护的是代码表达（源代码 50 行/页 + 文档），公开只影响专利新颖性——专利路线早已放弃。
- CI（`.github/workflows/ci.yml`）在每次 push 跑三件事：`tsc` 零错误、`bun test` 全绿、**IR 与 `tools/tsx2umg/test/fixtures/main-menu.ir.json` 逐字节相同**（这条是真正锁 schema 的，旧的 `git diff` 写法比对的是 gitignore 掉的 `build/`，永远不会失败）。插件源码另有一步"只有 `TSX2UMGCompat.cpp` 允许出现 `UE_VERSION_` 宏"的守卫。
- `build/` 下产物不入库；需要复盘时按 §4 命令重跑，`verify` 一次复现两张图。
- 本地无备份需求时可 `git bundle create tsx2umg-<date>.bundle --all` 生成单文件快照；如果后续要私有化，`gh repo edit --visibility private` 即可。
