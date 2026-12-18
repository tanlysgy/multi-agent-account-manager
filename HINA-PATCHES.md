# Hina patches

## Linux Muse 群聊派活回落网页通道

- **分支：** `feat/linux-group-dispatch`
- **方案：** B，Muse 协议通道不可用时复用现有账号 WebView 网页通道。
- **修改：** Linux 桌面 Muse 群聊成员在 `try_protocol_member_turn` 进入协议 Cookie 读取前返回 `None`，由既有群聊调度继续调用 `execute_webview_member_turn`。
- **原因：** Linux 当前没有协议 Cookie 导出实现，协议读取会固定失败；账号 WebView 已使用独立 `profiles/<uuid>` 资料目录保存网页登录态。
- **凭证处理：** 未新增 Cookie/token 读取、输出或持久化。
- **范围：** 未修改账号协议、同步加密、额度算法、IM 桥或函数签名。
