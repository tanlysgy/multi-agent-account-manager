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
