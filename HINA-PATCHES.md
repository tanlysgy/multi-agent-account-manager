# Hina patches

## Linux Muse 群聊派活回落网页通道

- **分支：** `feat/linux-group-dispatch`
- **方案：** B，Muse 协议通道不可用时复用现有账号 WebView 网页通道。
- **修改：** Linux 桌面 Muse 群聊成员在 `try_protocol_member_turn` 进入协议 Cookie 读取前返回 `None`，由既有群聊调度继续调用 `execute_webview_member_turn`。
- **原因：** Linux 当前没有协议 Cookie 导出实现，协议读取会固定失败；账号 WebView 已使用独立 `profiles/<uuid>` 资料目录保存网页登录态。
- **凭证处理：** 未新增 Cookie/token 读取、输出或持久化。
- **范围：** 未修改账号协议、同步加密、额度算法、IM 桥或函数签名。

## Linux X11 主窗口启动与托盘唤醒

- **分支：** `feat/linux-group-dispatch`
- **根因：** 动态创建主窗口后，Linux 的同步 `show` 可能早于 GTK/X11 完成窗口映射；同时托盘切换原先只看 visible/focused，Iconic 窗口可能被误判为隐藏。账号 WebView 隐藏路径集中在会话切换、预热视图回收和临时 Cookie 视图，未发现误隐藏 `main` 的启动期路径；前端 `hide()` 均是 DOM 弹层收起。
- **修改：** 移除启动处过早的同步唤醒，改为 Linux 专用主线程投递并在 0/80/240/600/1200ms 重试，每次记录 `[window]` 前后 visible/minimized 及操作结果。托盘切换现在在主线程执行，把 `is_minimized` 纳入隐藏判断，唤醒分支复用带验证和重试的显示逻辑；CloseRequested 也记录隐藏状态。账号切回 manager 后 Linux 显式 `show/set_focus` manager WebView，配合既有 bounds/layout 和层级恢复。
- **Hina 导航核查：** `src/main.ts` 的 `viewMode`、桌面导航和账号列表仍保留回到 manager 的入口；`hide_foreground_slot` 会隐藏当前账号并调用 `apply_desktop_layout_locked` 恢复 manager bounds。没有足够证据证明前端需要额外导航改动，保留 Linux manager WebView 的最小可见性兜底。
- **范围：** 仅修改 Linux 窗口生命周期和 Linux manager WebView 恢复，未修改 Windows/macOS、账号协议、同步加密、额度算法或 IM。
- **凭证处理：** 未读取或输出凭证。

### Linux X11 主窗口启动呈现（第三轮）

- **证据：** 第二轮的 5 次主线程 `unminimize/show/focus` 均返回成功且 Tauri 状态为 `visible=true minimized=false`，但 X11 从创建起始终 `IsUnMapped`，外部 `xdotool windowmap/windowactivate` 也无法唤回；对照 GNOME Calculator 可正常映射。
- **修改：** Linux 主线程 reveal 回调取得 `win.gtk_window()` 后调用 GTK `present()`、`deiconify()`、`show_all()`，并在 `[window]` 日志记录 GTK 获取及各调用结果和调用后的 Tauri `visible/minimized` 状态。新增 Linux 专用 `gtk = "0.18"` 依赖，复用锁文件中的 `gtk 0.18.2`。
- **判断：** 现有窗口 builder 未显式禁用可见性，manager WebView 也在启动 reveal 前完成挂载；现有证据指向 Tauri 窗口 API 与 GTK/X11 映射之间的差异，因此保留 builder 和 child webview 顺序，仅补 GTK 原生呈现。
- **范围：** 仅修改 Linux 窗口呈现路径，未修改 Windows/macOS、账号协议、同步加密、额度算法、IM 或前端导航逻辑。
- **凭证处理：** 未读取或输出凭证。

## 本地 MCP 群聊派活工具

- **路线评估：** 选择路线 A，在现有 `src-tauri/src/mcp_bridge.rs` 的 `127.0.0.1:19732` 服务上增加群聊工具。路线 B 需要重复本地 Bearer 鉴权、MCP JSON-RPC、群聊状态读取和 SessionManager 派发链路；路线 A 只增加工具注册与调用分支，复用现有群聊执行和快照回读。没有发现硬阻塞：Tauri `AppHandle` 可克隆，并能从本地 MCP 服务启动时传入连接任务。
- **AppHandle 方案：** `LocalMcpServerRuntime::sync_with_config` 接收启动处已有的 `AppHandle`，监听器为每个连接克隆一份，与 `Arc<SessionManager>` 一起传给请求处理函数。现有 `update_local_mcp_server` 和启动任务都沿用同一传递方式；不改变服务地址、端口或 Bearer 鉴权。
- **工具清单：** `group_list`、`group_history`、`group_send`、`account_status`。任务书中的 `task_dispatch` 与 `group_send` 只是文案差异，派活直接使用 `group_send`，避免重复工具。
- **group_send 语义：** 现有 `SessionManager::send_group_message_inner` 在持锁阶段写入用户消息和成员回复占位消息，随后通过 `tauri::async_runtime::spawn` 启动成员执行；公开 `send_group_message` 只等待这段落库与派发准备，不等待成员回复。MCP 调用同一核心入口并取得现成的用户消息 ID，立即返回 ID 和状态，回复通过 `group_history` 轮询读取。
- **权限分级：** `group_list`、`group_history`、`account_status` 标为 `ReadOnly`；`group_send` 标为常规写操作，`AlwaysAsk` 拒绝，`AutoGuiAskShell` 与 `AutoAll` 放行。既有“允许 AI 助手控制当前电脑”开关、Bearer 校验和本机绑定保持不变。
- **范围与凭证处理：** 只读群聊快照中的群、成员、消息和安全账号状态字段；附件仅返回类型、文件名、MIME 类型和大小，不返回 URL、错误详情、本地附件内容或 base64。账号状态仅返回 provider/uuid、显示名、登录状态和额度摘要，不序列化 `ExternalAgentRecord`、Cookie、token、密码或其他凭据；不修改账号协议、Cookie 读取、同步加密、额度算法、IM 桥、群聊数据结构或前端导航。
- **实测定位：** 小新上 `tools/list` 已有四个群聊工具；`group_list` 读到 2 个群，`account_status` 显示 35 个账号 authenticated。两次 `group_send` 均落库并触发成员执行，消息计数分别 `23→27→31`；第一次为 2 个 error、1 个 done，第二次 3 个全 error。错误均为页面没有聊天输入框，done 内容是旧会话同步内容，说明派发和落库链路正常，失败集中在成员 WebView 页面状态/渲染或 composer 定位。
- **本次修复：** `group_history` 每条消息现在返回 `error`；`no_composer`、`logged_out`、`page_error` 返回并持久化安全页面诊断，URL 只保留 origin/path，附标题、readyState、visibilityState、窗口尺寸和 body 前 120 字并做敏感文本清理。Linux 群聊网页发送前临时给成员 WebView 设置主窗口尺寸（主窗口尺寸不可用时使用 1280×800）并显示，完成后沿既有布局恢复隐藏/位置；composer 等待从 24 次延长为 32 次。Muse 默认选择器补充 `[contenteditable="true"]` 和 `[role="textbox"]`。
- **线程准备核对：** `prepare_group_member_thread` 仍只在已有绑定 URL，或 adapter 已明确提供 `new_chat_selectors/new_chat_url` 时导航。Muse 当前没有线程 URL 规则或新聊天 URL，因此没有猜造页面地址。
- **待部署实测：** 需在小新部署后重启应用，重新调用 `group_send`，用 `group_history` 查看每个成员的 `error` 和页面诊断，确认 `viewport_width/height` 非零、URL 无 query、正文没有 Cookie/token；同时观察 Muse 是否真正发送新消息，避免把旧会话内容误判为成功。云端当前没有 `cargo`/`rustc`，本地已完成 `git diff --check`，Rust 编译需在有工具链的构建环境执行。

## 群聊 WebView 发送重试与旧回复防误判

- **修改：** `build_group_send_js` 在填入消息后按约 450ms 间隔依次尝试 adapter `sendButtonSelectors`、包含 `keydown/keypress/keyup` 与 `key/keyCode/which/code` 的 Enter 事件、`form.requestSubmit()`；每路检查 composer 是否清空、出现新 DOM 文本/忙碌状态或本次 POST。textarea 使用原生 setter 和 `input/change` 事件，contenteditable 保留 `execCommand('insertText')`，失败后回退 `textContent` 与 `input` 事件。
- **旧回复保护：** 记录发送前最后一条 assistant 文本；轮询时若候选文本与其相同且没有新的不同 assistant 节点或网络文本，则继续等待，最终报“疑似旧回复”，不进入 `done`。同步路径已有原请求锚点和下一用户消息边界保护，本次未改动。
- **验证：** Node 从 Rust raw string 抽取群聊发送脚本并以 `node --check` 解析通过；`git diff --check` 通过。云端无 `cargo`/`rustc`，未执行 Rust 编译；附件同步留待后续处理。

## 群聊发送诊断与 disabled 按钮等待

- **修改：** “消息已填入但未能自动触发发送”的轮询错误现在附带 origin/path、标题、readyState、visibilityState、viewport、body 前 120 字，以及 composer 标签/类型/文本长度、命中的发送按钮 selector 和 disabled 状态、可见按钮 aria-label 前 10 个；诊断继续清理 query、token 类文本。发送填入后重新 focus 并派发 `beforeinput`/`input`，发送按钮 disabled 时最多轮询约 3 秒再点击。
- **批准类按钮：** 模态或批准相关按钮只进入诊断信息，不进入自动发送点击路径。
- **验证：** 从 Rust raw string 抽取 `build_group_send_js` 与 `build_group_poll_js` 后，Node `--check` 均通过；`git diff --check` 通过。云端与小新均无 `cargo`/`rustc`，未执行 Rust 编译；小新当前没有该仓库工作树，未进行部署或“资源共享-同步开发群”重发，待部署后通过 `group_history` 核对上述 error 诊断字段。

## 本地 MCP 全局笔记本工具

- **工具：** 新增 `notebook_list`、`notebook_read`、`notebook_upsert`。列表返回笔记摘要和正文字符数；读取按 ID 或精确标题返回正文；写入创建或更新笔记，并返回笔记 ID、标题、AI 笔记访问开关状态和笔记数。
- **权限：** `notebook_list` 与 `notebook_read` 为 `ReadOnly`；`notebook_upsert` 为 `Gui`，沿用本地 MCP 的电脑控制开关和批准策略。
- **范围：** 数据来自全局 SessionManager 笔记本快照，`notebook_upsert` 可通过 `enable_ai_access=true` 开启 AI 笔记访问；未返回账号凭证，未修改账号协议、Cookie、同步加密或前端。

## 本地 MCP 账号页面刷新工具

- **工具：** 新增 `account_reload`，接收必填的 `provider_id` 和 `uuid`，刷新/重建指定账号的内嵌页面，用于恢复页面 TLS 错误或卡死状态。
- **权限与返回：** 工具权限为 `Gui`，返回 `ok`、账号标识和刷新后的账号总数，不返回凭证或页面内容。

## 群聊生成媒体同步（C）

- **诊断：** 发送脚本在创建群聊任务时记录 `baselineMediaSrcs`。轮询收集媒体时同时使用发送前来源集合和用户回合后的 DOM 顺序判断新媒体，避免仅依赖 `isAfterRef` 漏掉异步生成、复用节点或 shadow DOM 中的附件。
- **修改：** 处理三层以内的浅 shadow root，支持 `img/video/audio/a/canvas` 和可解析的 CSS background image；同源和 blob 图片在浏览器允许时通过 canvas 转成 data URL；过滤 `/api/og-metadata/` 预览图。回复文本提到图片、附件、文件、canvas 或对应英文词时，结束前最多等待 3.5 秒让媒体节点落地。
- **MCP：** `group_history` 附件返回 HTTP(S) `url`；缓存文件名会结合 `app_data_dir/media_cache` 展开为绝对 `local_path`，绝对路径输入保持原值。新增 URL 和路径序列化单元测试。
- **范围：** 只改群聊网页媒体同步、MCP 群历史附件输出和测试；未返回 data URL 以外的凭据或页面认证信息。

## Linux 主窗口映射诊断与修复（D）

- **证据：** 既有日志显示 Tauri 的 `show/unminimize/focus` 返回成功且 `visible=true`，X11 仍保持 `IsUnMapped`；审计发现 `wv.hide()` 只隐藏账号、预热或临时 WebView，没有启动路径调用主窗口 `hide`。因此问题集中在主窗口默认可见和首次 GTK/X11 映射时序。
- **修改：** Linux 主窗口 builder 显式以 `visible(false)` 创建，在 manager WebView 挂载后再调用一次 Linux 主线程 reveal。创建、manager 挂载、reveal 前后均记录 GTK `visible/mapped/realized/native_window` 与 Tauri visible/minimized 状态；reveal 使用一次明确的 GTK `deiconify/show_all/present`，移除无证据支持的重复定时 show/present。
- **根因判断：** 当前最有证据的解释是动态创建窗口的首次可见状态早于 GTK/X11 原生窗口完成映射，导致 Tauri 可见状态与 X11 映射状态分离。`visible(false)` 将首次映射延到子 WebView 完成后，随后在 GTK 主线程统一呈现；最终映射结果仍需 Linux 构建环境实测确认。
- **范围：** 仅修改 Linux 主窗口创建、GTK 仪器和 reveal 生命周期；未修改 Windows/macOS、账号协议、同步加密、额度算法、IM 或前端导航。
- **未验证：** 本环境没有 Cargo/Rust 工具链，无法编译验证 Tauri/GTK API；需在 Linux 构建机检查 `WindowBuilder::visible(false)` 与 GTK 状态日志，并确认 X11 `IsViewable`。

## Linux 主窗口映射诊断与焦点呈现（D 第二轮）

- **证据：** 第一轮部署后的 GTK 日志显示 `mapped=true`，但 X11 主窗口仍为 `IsUnMapped`、`WM_STATE Iconic`；外部 `xdotool` 也无法映射。全新 app-data、第二实例和禁用 WebKit 渲染器均复现，未找到主窗口启动期的误 `hide` 或 `iconify` 路径。
- **修改：** 主窗口创建后连接 GTK `map-event`、`unmap-event`、`window-state-event`、`configure-event`、`focus-in/out-event`，统一记录 `[window]` 日志。reveal 日志增加 GTK 标题、toplevel、GDK window state 和 X11 xid；reveal 在现有单次 `deiconify/show_all/present` 前设置 `focus_on_map`、`accept_focus` 和 `urgency_hint`。保留 `present()`，因为 reveal 没有可用的真实 X11 事件时间戳；不增加 show/present 重试。
- **代码审查：** `tauri-plugin-single-instance`、global-shortcut、dialog、notification 和开源版 `extensions::register_plugins` 均没有 Linux 主窗口创建或隐藏逻辑；已发现的 `hide()` 目标仍是账号、预热或临时 WebView，主窗口隐藏仅来自关闭到托盘和托盘切换。
- **依赖与范围：** Linux 增加直接 `gdkx11 = "0.18"` 依赖，使用锁文件已有的 `0.18.2`；仅修改 Linux GTK/X11 窗口仪器与 reveal，未修改账号协议、同步、额度或 IM。
- **未验证：** 云端没有 Cargo/Rust 工具链，无法编译验证 GTK 信号和 `gdkx11::X11WindowExt::xid()` API，也未在小新部署；需在 Linux X11 环境确认事件顺序、`xid`、`gdk_state` 与 `xwininfo IsViewable` 是否一致。

## Linux 窗口 SSD 根因与无边框修复（D 第三轮，2026-12-19）

- **根因证据（小新 GNOME X11 实测）：** 纯 Gtk3 最小窗口（plain Gtk.Window / Gtk.Application anonymous / 带 application_id / 内嵌 WebKit / visible(false)+reveal，systemd-run、直接 setsid、gtk-launch 三种启动，大小/present/startup-id 变体）全部复现主窗口症状：GTK `mapped=true`、无 map-event、xwininfo `IsUnMapped`、`WM_STATE Iconic`、`_NET_WM_STATE` 空、`_MUTTER_NEEDS_FRAME=1`。对照：gnome-calculator（Gtk4 CSD）、eog/evince/gnome-disks（Gtk3 CSD headerbar）远程启动均 `IsViewable/Normal`；同一 Gtk3 probe 加 GtkHeaderBar（CSD）或 `set_decorated(false)` 后均 `IsViewable/Normal`（含 hidden-reveal 与 WebKit 变体）。结论：该 Mutter 环境下新建 SSD（server-side decorated）Gtk3 toplevel 不被 map，与 Tauri/托盘/单实例/子 webview/插件无关；叠号 Linux 主窗口此前是唯一走 SSD 的顶层窗（Windows 已 decorations(false)、macOS overlay）。
- **修改：** Linux 主窗口、账号弹窗（webview_lifecycle popup）、小豆认证窗（auth_providers）统一 `decorations(false)`；前端 Linux 显示与 Windows 相同的自绘最小化/最大化/关闭按钮（拖拽区与双击最大化原本全桌面可用）。保留 visible(false)+reveal 与事件日志。
- **范围：** 仅 Linux 窗口装饰与前端 caption 按钮显隐；未改账号协议、同步加密、额度、IM。

## 群聊发送触发修复（2026-12-19）

- **证据：** 游戏开发/签到/测试群 tmp 多次「消息已填入但未能自动触发发送」：composer_tag=textarea、composer_text_length 3329~3709（=包装后 prompt 全长，文本完整填入非草稿累积）、send_button_selector=button[aria-label*="发送"]、send_button_disabled=false、viewport 1390x289、account_reload 后仍失败；此前同机制成功过多次，属间歇失败。
- **根因判断：** ① 旧 dispatchConfirmed 判据太松且在首次点击前检查——虚拟列表重渲染/懒加载使 baseline 块数增长、busy 增长或任意 POST 任一成立即直接 return，一次都不点；长 prompt 使 textarea 自动增高 + viewport 高仅 289，极易触发。② findSendBtn 取祖先 scope 里 DOM 顺序第一个 aria-label 含「发送」的按钮，可能命中旁聊/其它面板按钮且不查 viewport。③ 三路触发各只试一次、总窗口约 1.4 秒；按钮晚启用（React 状态同步慢）时等满 3 秒后什么都不做就结束；Rust 侧 dispatchPending 后仅 sleep 1200ms 就 refocus manager webview 可能抢焦点。
- **改动：** `webview_scripts.rs` build_group_send_js——(A) dispatchConfirmedStrong 强确认：仅 composer 清空（或长度骤降 <20 且不再等于 prompt）/出现含 promptNeedle/promptHead 新用户回合/composer 清空且有 POST 才算发出，删除弱信号，记录 jobRec.dispatchReason；(B) 安全重试循环：composer 文本仍与 prompt 全等（trim）即视为未发出可安全重复触发，至多 10s、600ms 间隔轮换 按钮→Enter→form requestSubmit，每轮重新 findSendBtn，记录 submitAttempts/lastTrigger；(C) findSendBtn 改就近优先打分（composer rect 距离、composerBar/form 内加分、aria 精确「发送」加分、viewport 交集加分、disabled 扣分），点击前 scrollIntoView+composer.focus()+pointer/mouse 事件再 click；(D) 填入前先清空残留（原生 setter+tracker / execCommand delete），填后校验 trim 相等不等重填，记录 composerBeforeLength；(E) Enter 补 composed:true 并 setSelectionRange 光标到末尾；(F) poll pageDiag 增加 submit_attempts/last_trigger/dispatch_reason/composer_before_length，send pageDiag 带 composer_before_length。`group_execution.rs`——append_group_page_diag 白名单放行上述四字段（限长）；dispatchPending 后 sleep 1200→3000ms；Linux 跳过 manager refocus（避免抢成员 webview 焦点），ensure_linux_group_webview_visible 后成员 webview set_focus()。
- **范围：** 仅群聊发送触发与诊断字段；未动协议/同步/额度/IM/前端。
- **未验证项：** 云端无 cargo，未编译；未在小新真机群聊实测（需观察 jobRec.submitAttempts/lastTrigger/dispatch_reason 确认循环生效）；打分权重与 10s/600ms 循环参数未经真实站点调优；send pageDiag 的 composer_before_length 在 jobRec 建立前的早退路径恒为 0。
