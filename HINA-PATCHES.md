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
