# Linux 群聊派活失败修复评估

## 现象与调用链

桌面群聊成员在 [`src-tauri/src/session_manager/group_execution.rs`](src-tauri/src/session_manager/group_execution.rs) 中先进入 `try_protocol_member_turn`。Muse 成员会尝试读取协议 Cookie，并调用 Muse Noise/VM 协议通道；协议结果为 `FallbackWebView` 时，现有逻辑只把少数可安全重试的情况放回网页队列。

Linux 的 [`read_protocol_cookie_header_for_key`](src-tauri/src/session_manager/direct_chat.rs) 没有桌面 Cookie 导出实现，Linux 分支固定返回“当前平台暂不支持协议 Cookie 读取”。因此 Muse 群聊在进入协议发送前就会因 Cookie 读取失败结束，无法到达同一文件中的 `execute_webview_member_turn`。

网页通道的调用条件已经存在：`run_group_member_turn_inner` 解析成员为 `ResolvedMemberTransport::WebView` 后，协议尝试返回 `None` 就会调用 `execute_webview_member_turn`。该执行器通过 `ensure_group_member_webview_ready` 取得账号 WebView，准备线程，使用站点适配器注入消息并轮询回复。

## 账号 WebView 与登录态

桌面账号 WebView 在 [`src-tauri/src/session_manager/webview_lifecycle.rs`](src-tauri/src/session_manager/webview_lifecycle.rs) 创建，并通过 `WebviewBuilder::data_directory(profile_dir)` 绑定到 `app_data_dir/profiles/<uuid>`。Linux 使用该独立 WebKitGTK 资料目录承载网页 Cookie；群聊网页执行器直接复用已就绪的 WebView，所以不需要读取 SQLite Cookie 数据库、处理 WebKitGTK 内部格式或把 Cookie/token 转成协议请求头。

当前项目的专用 Cookie 导出实现是平台限定的：macOS 使用 `WKHTTPCookieStore`，Windows 使用 WebView2 `CookieManager`，移动端使用 account-session 插件的 profile 导出。`platform.rs` 没有 Linux WebKitGTK Cookie API 实现；`Cargo.toml` 也没有为 Linux 增加 WebKitGTK 原生 Cookie 绑定。

## 方案 A：补充 Linux WebKitGTK Cookie 读取

可行性：理论上可行，但需要增加 Linux 原生依赖、绑定和异步线程协调，读取 WebKitGTK 的 CookieManager 或资料目录数据库，并处理 WebKitGTK 版本差异、会话 Cookie、过期时间、域/path 匹配以及资料目录并发访问。

冲突面：需要修改 `platform.rs`、Linux 构建依赖和可能的打包环境；还要确保读取对象与 Tauri/Wry 实际使用的 WebKitGTK context 是同一个资料目录。直接读取资料目录数据库会绕过 WebKitGTK API，并带来锁、格式和凭证暴露风险。

收益：可以恢复 Linux 上协议通道及其额度/状态查询的 Cookie 输入。

结论：本次群聊故障不需要协议 Cookie。A 的改动面和 Linux 构建风险明显大于故障所需范围，暂不选择。

## 方案 B：Muse 协议通道不可用时回落网页通道

可行性：现有群聊网页发送、线程绑定、流式轮询、附件处理和账号 WebView 生命周期均已实现。Linux 上 Muse 协议 Cookie 读取当前必然不可用，因此在 Linux 的 Muse 桌面 WebView 成员路径中跳过协议尝试并返回 `None`，即可复用既有网页执行器。

冲突面：只修改群聊协议尝试入口的一个平台/服务条件，不改变协议账号、同步加密、额度算法、IM 桥或函数签名。其他平台、其他服务和移动端协议路径保持原逻辑。

限制：Linux Muse 群聊会使用网页通道，协议通道的轻量直连、协议侧状态和协议侧附件能力不参与该群聊请求；网页通道的登录状态和站点适配器必须可用。网页执行器已有 `NeedsAuth`、页面错误和视图中断处理。

## 选择与实现

选择 B。Linux 上 `try_protocol_member_turn` 在读取协议 Cookie 之前，对 Muse 成员直接返回 `None`，由现有 `run_group_member_turn_inner` 继续执行 `execute_webview_member_turn`。该判断仅编译到 Linux，保持函数签名、状态机和其他平台行为不变。

不打印或持久化任何明文 Cookie/token，也不增加 Cookie 读取实现。
