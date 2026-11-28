# TSX2UMG 竞品调研（2026-11）

调研目的：确认公网是否已有"把某种创作格式离线烘焙成 UMG 蓝图"的同类项目，据此判断 TSX2UMG 独立开源后是否仍有价值，以及该用哪句话介绍自己。

调研时间：2026-11-28。检索范围：Fab/UE Marketplace、Epic 开发者社区、GitHub/Gitee、npm、MCP 目录。

## 1. 结论

**概念层没有空白，组合层有。**

"某格式 → UMG 蓝图"已经是一个被反复实现过的品类，且 2026 年明显加速：Figma、PSD、`.pen`、`.llmui`(JSON)、MCP 直连，五种入口都有人做。所以"网页/设计稿自动生成 UMG"这句话本身不具备任何辨识度。

但把范围收紧到下面四条同时成立，没有找到同款：

1. 作者层是 **TSX**，用 `JSX.IntrinsicElements` 当白名单，**编译期**就能报"这个标签/属性烘不出来"；
2. **离线烘焙**，产物只有 `WBP_*.uasset` + 自动导入的 Texture/FontFace，运行时模块为零；
3. **不锁引擎版本**，跨 4.27–5.9 单插件（对手分别卡在 5.2–5.6、5.6–5.8、5.7+）；
4. **双渲染验收**：网页侧截图与 UMG 侧截图同尺寸比对，用差异定位问题源。

价值判断：软著不查新颖性，登记照常；但开源推广必须把差异写死，否则会被读成"又一个 Figma 转 UMG"。真正的护城河在 **IR 规范 + 烘焙器**，不在 TSX 语法糖。

## 2. 同类项目清单

### 2.1 Figma2UMG（Buvi Games，已 MIT 开源）

- 入口：Figma REST API（需 access token），Content Browser 右键导入。
- 产物：`UBorder/USizeBox/UButton/UCanvasPanel/UHorizontalBox/UVerticalBox/UWrapBox/UTextBlock/UImage/UWidgetSwitcher/UUserWidget`；一个 Figma component → 一个 WBP；component 属性 → WBP 成员变量；变体 → `UWidgetSwitcher`；按钮状态用变体名映射 `FSlateBrush`。
- 规模：100+ C++ 类，Editor 模块。
- 限制：引擎 **5.2–5.6**；不支持动画；不支持 `UScrollBox/UListView`；渐变必须生成 `UMaterial`。
- 意义：证明了"设计稿 → UMG"能有商业价值，也证明了这条路的许可证可以走到 MIT；同时它是我们最强的"开源先例"，说明"开源 + 软著"不冲突。
- 来源：<https://www.unrealengine.com/marketplace/en-US/product/figma2umg/questions>、<https://www.buvi.games/figma2umg>

### 2.2 UI Widget Builder（Sepinood / Ali Shantia，PSD 路线）

- 入口：Photoshop JSX 导出器 → `layout.json` + `Textures/` → 插件导入。
- 产物：控件层级、根屏、可选蓝图交互逻辑（按钮点击、`WidgetSwitcher` 切页、Close on Key、音量/音乐、Slider/CheckBox/EditableText 辅助逻辑）；SafeZone/ScaleBox/SizeBox 包装；预设管理器 + 清理重导。
- 支持 UE **5.6/5.7/5.8**；编辑器专用。
- 关键立场与我们一致：文档明确写 "generated widgets should be treated as generated output"，重导会覆盖手改内容——这正是我们 §9.2「生成 WBP 不提供 `_Ext` 继承、与手工 WBP 互不相干」的同一结论。说明"生成区隔离"是行业共识，不是我们独有的风险点。
- 来源：<https://sepinood.github.io/UIWidgetBuilder/>、<https://forums.unrealengine.com/t/ali-shantia-sepinood-ui-widget-builder/2732439>

### 2.3 Pencil2UMG（`.pen` → UMG，预编译编辑器模块）

- 入口：Pencil 设计文件 `.pen`。
- 分发：GitHub Releases 提供预编译编辑器模块，不需要用户自备 C++ 工具链（这点比 Figma2UMG 友好）。
- 已被第三方 MCP 工具链封装为 `ue_pencil2umg_status / _install / ue_pencil_to_umg`，可由 Agent 一键安装并调用。
- 意义：**"被 MCP 封装"已经是这个品类的事实标准**。我们的 `check/ir/bake/shot` CLI + report 错误码，本质上就是为这件事准备的更硬的接口；但如果不主动写 MCP/Agent 用法，推广时会被 Pencil2UMG 抢走"Agent 友好"这个标签。
- 来源：<https://lobehub.com/mcp/wellingfeng-ue-mcp-for-all-versions>

### 2.4 LLMDynamicUI（Yomin）——最直接的对手

- 入口：`.llmui`（JSON），配套 `.llmschema`，Editor 面板一键生成。
- 能力：24 种控件（含 CommonUI：`CommonButton/CommonText/CommonBorder`、`BackgroundBlur`）、15 种缓动动画 + 自动播放/循环、**JSON ↔ UMG 双向**（可回导）、递归属性发现 50+ 属性、Editor 面板 + 运行期 API（AngelScript 建控件）。
- 规模：约 30 个 C++ 类，**Runtime + Editor 双模块**；依赖 CommonUI、EditorScriptingUtilities。
- 版本：**5.7+**（Windows only）。
- 生态：自带 skill 仓库，`ui` 能力可直接被 LLM Agent 调用，宣传语就是 "One chat generated UMG widget"。
- 判断：它已经占了"LLM 出 JSON → UMG"这条路，且比我们更早把 Agent 链路打通。与它正面竞争没有胜算，只能打它的三个缺口：**无类型**（JSON 写错要等烘焙才知道）、**有运行期依赖**（Runtime 模块 + AngelScript 运行期建控件）、**5.7 起步**（我们往 4.27 走）。
- 来源：<https://forums.unrealengine.com/t/yomin-llmdynamicui/2729093>

### 2.5 UMGBridge（MCP + TCP 直连编辑器）

- 形态：插件内起 TCP server（9999），JSON 命令增删改查控件、做动画、存资产、截图、由 UI 截图反推控件树。
- 定位：不是"生成器"，是"远程操控器"。与离线烘焙是两条路：它要求编辑器开着、蓝图已打开；我们要求编辑器以 commandlet 跑一次、产物落盘。
- 意义：说明"AI 直接改 UMG"的需求真实存在，但也证明这类方案受制于"编辑器必须在线、GUI 状态不稳定"。离线烘焙 + 幂等覆盖在 CI 里的优势是它们拿不到的。
- 来源：<https://lobehub.com/ar/mcp/977908569-umgbridgeplugin>

### 2.6 Figma2Unreal（Phil-L-101，MIT，更早的社区版）

- 形态：Python 脚本（65%）+ C++（31%），`pip install requests` 后跑 `runImportFigmaDoc.py`。
- 已知缺陷清单很有价值：只支持单个 canvas、重导覆盖且逐个弹对话框、控件引用不释放导致删改异常、父 WBP 需重启才刷新、不支持渐变/描边/高级布局、文本不换行、间距不准。
- 意义：这是"Python 编排 + 直接改 UMG"的失败样本集合，反向印证我们当初否决 Python 的判断；也提醒我们必须解决"重导不弹窗、幂等、引用释放"——我们已经用 commandlet + 确定性 GUID + `DeleteAsset` 重建做到了。
- 来源：<https://gitee.com/ue5_1/Figma2Unreal>

## 3. 差异矩阵

| 维度 | TSX2UMG | Figma2UMG | UI Widget Builder | LLMDynamicUI | UMGBridge |
|---|---|---|---|---|---|
| 作者入口 | `.umg.tsx`（TSX） | Figma REST | PSD → layout.json | `.llmui` JSON | MCP/JSON 命令 |
| 作者层类型检查 | **有**（IntrinsicElements 白名单，编译期报错） | 无 | 无（靠命名前缀约定） | 无（schema 校验弱于类型） | 无 |
| 产物 | `WBP_*.uasset` + Texture/FontFace | UMG + `UMaterial` | WBP + 交互图 | UMG + 动画 + CommonUI 资产 | 直接改已开资产 |
| 运行时模块 | **零** | 零（Editor） | 零（Editor） | **有**（Runtime + AngelScript） | 零，但要求编辑器在线 |
| 引擎版本 | **4.27–5.9**（集中式条件编译） | 5.2–5.6 | 5.6–5.8 | 5.7+ | 5.3+ |
| 文本/本地化 | `textKey` → `FText` 本地化键 | 无 | UTF-8/RTL 文本导入 | JSON 内联字符串 | 无 |
| 幂等/CI | commandlet + report 错误码 + 退出码 0/2/3 | 手动导入 | 清理重导（预设） | Editor 面板 | 需 GUI |
| 验收手段 | **双渲染截图比对** | 无 | 无 | 无 | 截图（仅供人看） |

## 4. 对我们的意义（写进 README 的硬要求）

1. 开场句必须点名"离线烘焙 / 零运行时 / 4.27–5.9"，不要用"web UI to Unreal"这种无辨识度的说法。
2. 必须带对比表，对象只列 Figma2UMG、UI Widget Builder、LLMDynamicUI 三家，其余指向本文档。漏掉对比 = 被当成同类。
3. **IR 规范必须独立成节并公开**（`umg-ir/1` + `tsx2umg-assets/1`）。既然作者层可被替代，就让烘焙器成为底座：将来别人用 `.llmui` 或别的格式，也能落到我们的 baker 上。
4. 补一份"MCP/Agent 用法"一节。Pencil2UMG 已经靠 MCP 封装拿到 Agent 友好的标签，我们的 CLI + report 本就更适合被封装，不写就等于放弃这个位置。
5. 文档里"生成区隔离、重导即覆盖"的说法保持，但要引用 UI Widget Builder 的同样结论，表明这是行业共识而非我们的限制。

## 5. 未覆盖 / 待跟踪

- 未检索到任何 **TSX/JSX 作为作者层**的项目（多次换词检索均无命中）；这是当前最干净的一条差异化。
- 未核实 Fab 上是否还有付费的 "HTML → UMG" 产品（检索结果全被 Figma/PSD 类占满）；上线前再扫一次 Fab 的 "Import/User Interface" 分类。
- LLMDynamicUI 已支持 5.7 双向导出，若其后续补上 4.27/5.x 兼容，需重新评估我们"版本面"优势的含金量。
