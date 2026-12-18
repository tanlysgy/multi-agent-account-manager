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
- **根因：** 动态创建主窗口后，Linux 没有显式执行 `unminimize/show/set_focus`；GTK/X11 对未映射或 Iconic 窗口的可见、焦点状态可能造成托盘切换误判为隐藏。
- **修改：** Linux 启动完成 WebView 挂载后显式唤醒主窗口；Linux 托盘切换把 `is_minimized` 纳入隐藏判断，唤醒分支强制执行 `unminimize/show/set_focus`。
- **范围：** 仅修改 Linux 窗口生命周期判断，未修改 Windows/macOS、账号协议、同步加密、额度算法或 IM。
- **凭证处理：** 未读取或输出凭证。
