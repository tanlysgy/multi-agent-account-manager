use crate::browser_bridge::{constant_time_eq, generate_bridge_token};
use crate::desktop_tools::{classify_tool_risk, desktop_tool_schemas, DesktopToolRisk};
use crate::session_manager::SessionManager;
use crate::storage::{
  base_account_key, default_local_mcp_port, AccountKey, ComputerUseApprovalMode,
  LocalMcpServerConfig, LocalMcpStatus, McpDiscoveredToolInfo, McpServerConfig,
  McpTransportKind,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;
use tauri::AppHandle;

const MCP_DISCOVER_TIMEOUT: Duration = Duration::from_secs(25);
#[cfg(desktop)]
const MCP_HTTP_DISCOVER_TIMEOUT: Duration = Duration::from_secs(20);
#[cfg(desktop)]
const MCP_CALL_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
pub struct DiscoveredMcpBinding {
  pub server: McpServerConfig,
  pub remote_name: String,
}

pub fn sanitize_mcp_input_schema(raw: Value) -> Value {
  let mut obj = match raw {
    Value::Object(map) => map,
    _ => serde_json::Map::new(),
  };
  obj.remove("$schema");
  if !obj.get("type").and_then(|v| v.as_str()).is_some_and(|s| !s.trim().is_empty()) {
    obj.insert("type".to_string(), json!("object"));
  }
  if !obj.get("properties").is_some_and(|v| v.is_object()) {
    obj.insert("properties".to_string(), json!({}));
  }
  Value::Object(obj)
}

fn sanitize_ident_segment(raw: &str) -> String {
  let mut out = String::with_capacity(raw.len());
  for ch in raw.chars() {
    if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
      out.push(ch);
    } else {
      out.push('_');
    }
  }
  let trimmed = out.trim_matches('_');
  if trimmed.is_empty() {
    "item".to_string()
  } else {
    trimmed.to_string()
  }
}

pub fn build_namespaced_tool_name(
  server_id: &str,
  tool_name: &str,
  used: &mut HashMap<String, DiscoveredMcpBinding>,
) -> String {
  let sid: String = sanitize_ident_segment(server_id).chars().take(18).collect();
  let tname: String = sanitize_ident_segment(tool_name).chars().take(34).collect();
  let base = format!("mcp__{sid}__{tname}");
  if !used.contains_key(&base) {
    return base;
  }
  for idx in 2..=99 {
    let cand = format!("{base}_{idx}");
    if cand.len() <= 64 && !used.contains_key(&cand) {
      return cand;
    }
  }
  format!("mcp_{}", used.len() + 1)
}

fn parse_sse_or_json_rpc(raw_body: &str, expected_id: u64) -> Result<Value, String> {
  let trimmed = raw_body.trim();
  if trimmed.is_empty() {
    return Err("MCP HTTP 响应为空".to_string());
  }
  if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
    return Ok(val);
  }
  let mut candidate: Option<Value> = None;
  for line in trimmed.lines() {
    let l = line.trim();
    if let Some(data) = l.strip_prefix("data:") {
      let json_str = data.trim();
      if json_str.is_empty() || json_str == "[DONE]" {
        continue;
      }
      if let Ok(val) = serde_json::from_str::<Value>(json_str) {
        if val.get("id").and_then(|v| v.as_u64()) == Some(expected_id) {
          return Ok(val);
        }
        candidate = Some(val);
      }
    }
  }
  candidate.ok_or_else(|| "无法解析 MCP HTTP 响应 JSON".to_string())
}

fn extract_jsonrpc_result(resp: Value) -> Result<Value, String> {
  if let Some(err) = resp.get("error") {
    let msg = err
      .get("message")
      .and_then(|v| v.as_str())
      .unwrap_or("MCP server error");
    let code = err.get("code").and_then(|v| v.as_i64()).unwrap_or(-1);
    return Err(format!("MCP 错误 ({code}): {msg}"));
  }
  Ok(resp.get("result").cloned().unwrap_or(Value::Null))
}

fn format_mcp_call_result_text(result: &Value) -> String {
  if let Some(arr) = result.get("content").and_then(|v| v.as_array()) {
    let parts: Vec<String> = arr
      .iter()
      .filter_map(|item| {
        let kind = item.get("type").and_then(|v| v.as_str()).unwrap_or("text");
        if kind == "text" {
          item.get("text").and_then(|v| v.as_str()).map(ToString::to_string)
        } else {
          Some(item.to_string())
        }
      })
      .collect();
    if !parts.is_empty() {
      let joined = parts.join("\n");
      if result.get("isError").and_then(|v| v.as_bool()) == Some(true) {
        return format!("ERROR: {joined}");
      }
      return joined;
    }
  }
  serde_json::to_string_pretty(result).unwrap_or_else(|_| result.to_string())
}

struct StdioMcpSession {
  child: std::process::Child,
  stdin: Option<std::process::ChildStdin>,
  line_rx: std::sync::mpsc::Receiver<Result<String, String>>,
  next_id: u64,
  cancelled: Arc<AtomicBool>,
}

impl StdioMcpSession {
  fn write_msg(stdin: &mut std::process::ChildStdin, val: &Value) -> Result<(), String> {
    let s = serde_json::to_string(val).map_err(|e| e.to_string())?;
    stdin.write_all(s.as_bytes()).map_err(|e| e.to_string())?;
    stdin.write_all(b"\n").map_err(|e| e.to_string())?;
    stdin.flush().map_err(|e| e.to_string())
  }

  fn wait_for_id(
    line_rx: &std::sync::mpsc::Receiver<Result<String, String>>,
    cancelled: &AtomicBool,
    target_id: u64,
    method: &str,
    timeout: Duration,
  ) -> Result<Value, String> {
    let deadline = std::time::Instant::now() + timeout;
    loop {
      if cancelled.load(Ordering::Relaxed) {
        return Err("MCP 操作已取消".to_string());
      }
      let now = std::time::Instant::now();
      if now >= deadline {
        return Err(format!("等待 MCP 响应超时（method={method}）"));
      }
      let slice = deadline
        .saturating_duration_since(now)
        .min(Duration::from_millis(200));
      match line_rx.recv_timeout(slice) {
        Ok(Ok(line)) => {
          let t = line.trim();
          if t.is_empty() {
            continue;
          }
          if let Ok(val) = serde_json::from_str::<Value>(t) {
            if val.get("id").and_then(|v| v.as_u64()) == Some(target_id) {
              return Ok(val);
            }
          }
        }
        Ok(Err(e)) => return Err(format!("读取 MCP 输出失败: {e}")),
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
          return Err(format!("MCP 进程已退出（method={method}）"));
        }
      }
    }
  }

  fn open(
    cfg: &McpServerConfig,
    timeout: Duration,
    cancelled: Arc<AtomicBool>,
  ) -> Result<Self, String> {
    let cmd = cfg.command.trim();
    if cmd.is_empty() {
      return Err("Stdio MCP 命令不能为空".to_string());
    }
    let mut command = Command::new(cmd);
    command
      .args(&cfg.args)
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .stderr(Stdio::null());
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      command.creation_flags(0x08000000);
    }
    let mut child = command
      .spawn()
      .map_err(|e| format!("启动 MCP 进程「{cmd}」失败: {e}"))?;

    let mut stdin = child
      .stdin
      .take()
      .ok_or_else(|| "无法打开 MCP 标准输入".to_string())?;
    let stdout = child
      .stdout
      .take()
      .ok_or_else(|| "无法打开 MCP 标准输出".to_string())?;

    let (line_tx, line_rx) = std::sync::mpsc::channel::<Result<String, String>>();
    std::thread::spawn(move || {
      let mut reader = BufReader::new(stdout);
      let mut line = String::new();
      loop {
        line.clear();
        match reader.read_line(&mut line) {
          Ok(0) => break,
          Ok(_) => {
            if line_tx.send(Ok(line.clone())).is_err() {
              break;
            }
          }
          Err(e) => {
            let _ = line_tx.send(Err(e.to_string()));
            break;
          }
        }
      }
    });

    let init_req = json!({
      "jsonrpc": "2.0",
      "id": 1,
      "method": "initialize",
      "params": {
        "protocolVersion": "2024-11-05",
        "capabilities": {},
        "clientInfo": { "name": "diehao", "version": env!("CARGO_PKG_VERSION") }
      }
    });
    let notify_init = json!({
      "jsonrpc": "2.0",
      "method": "notifications/initialized"
    });

    let init_res = (|| {
      Self::write_msg(&mut stdin, &init_req)
        .map_err(|e| format!("写入 MCP initialize 失败: {e}"))?;
      let init_resp = Self::wait_for_id(&line_rx, &cancelled, 1, "initialize", timeout)?;
      let _ = extract_jsonrpc_result(init_resp)?;
      Self::write_msg(&mut stdin, &notify_init)
        .map_err(|e| format!("发送 MCP initialized 失败: {e}"))?;
      Ok::<(), String>(())
    })();

    if let Err(err) = init_res {
      drop(stdin);
      let _ = child.kill();
      let _ = child.wait();
      return Err(err);
    }

    Ok(Self {
      child,
      stdin: Some(stdin),
      line_rx,
      next_id: 2,
      cancelled,
    })
  }

  fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
    let req_id = self.next_id;
    self.next_id = self.next_id.saturating_add(1);
    let req = json!({
      "jsonrpc": "2.0",
      "id": req_id,
      "method": method,
      "params": params,
    });
    let stdin = self
      .stdin
      .as_mut()
      .ok_or_else(|| "MCP 标准输入已关闭".to_string())?;
    Self::write_msg(stdin, &req).map_err(|e| format!("发送 MCP {method} 失败: {e}"))?;
    let resp = Self::wait_for_id(&self.line_rx, &self.cancelled, req_id, method, timeout)?;
    extract_jsonrpc_result(resp)
  }
}

impl Drop for StdioMcpSession {
  fn drop(&mut self) {
    self.cancelled.store(true, Ordering::Relaxed);
    drop(self.stdin.take());
    let _ = self.child.kill();
    let _ = self.child.wait();
  }
}

fn stdio_jsonrpc_exchange(
  cfg: &McpServerConfig,
  method: &str,
  params: Value,
  timeout: Duration,
) -> Result<Value, String> {
  let cancelled = Arc::new(AtomicBool::new(false));
  let mut session = StdioMcpSession::open(cfg, timeout, cancelled)?;
  session.request(method, params, timeout)
}

async fn http_initialize_session(
  client: &reqwest::Client,
  cfg: &McpServerConfig,
  url: &str,
) -> Result<Option<String>, String> {
  let build_req = |rpc_body: Value, session_id: Option<&str>| {
    let mut req = client
      .post(url)
      .header(reqwest::header::CONTENT_TYPE, "application/json")
      .header(reqwest::header::ACCEPT, "application/json, text/event-stream");
    if !cfg.bearer_token.trim().is_empty() {
      req = req.bearer_auth(cfg.bearer_token.trim());
    }
    if let Some(sid) = session_id {
      if !sid.is_empty() {
        req = req.header("Mcp-Session-Id", sid);
      }
    }
    req.json(&rpc_body)
  };

  let init_resp = build_req(
    json!({
      "jsonrpc": "2.0",
      "id": 1,
      "method": "initialize",
      "params": {
        "protocolVersion": "2024-11-05",
        "capabilities": {},
        "clientInfo": { "name": "diehao", "version": env!("CARGO_PKG_VERSION") }
      }
    }),
    None,
  )
  .send()
  .await
  .map_err(|e| format!("初始化 MCP HTTP 会话失败: {e}"))?;
  let init_status = init_resp.status();
  let session_id = init_resp
    .headers()
    .get("mcp-session-id")
    .and_then(|v| v.to_str().ok())
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty());
  if !init_status.is_success() {
    let err_body = init_resp.text().await.unwrap_or_default();
    return Err(format!("MCP HTTP initialize {init_status}: {err_body}"));
  }
  let _ = build_req(
    json!({
      "jsonrpc": "2.0",
      "method": "notifications/initialized",
      "params": {}
    }),
    session_id.as_deref(),
  )
  .send()
  .await;
  Ok(session_id)
}

async fn http_send_rpc(
  client: &reqwest::Client,
  cfg: &McpServerConfig,
  url: &str,
  session_id: Option<&str>,
  method: &str,
  params: Value,
) -> Result<Value, (u16, String)> {
  let mut req = client
    .post(url)
    .header(reqwest::header::CONTENT_TYPE, "application/json")
    .header(reqwest::header::ACCEPT, "application/json, text/event-stream");
  if !cfg.bearer_token.trim().is_empty() {
    req = req.bearer_auth(cfg.bearer_token.trim());
  }
  if let Some(sid) = session_id {
    if !sid.is_empty() {
      req = req.header("Mcp-Session-Id", sid);
    }
  }
  let resp = req
    .json(&json!({
      "jsonrpc": "2.0",
      "id": 2,
      "method": method,
      "params": params
    }))
    .send()
    .await
    .map_err(|e| (0u16, format!("请求 MCP HTTP 服务失败: {e}")))?;

  let status = resp.status();
  let text = resp
    .text()
    .await
    .map_err(|e| (0u16, format!("读取 MCP HTTP 响应失败: {e}")))?;
  if !status.is_success() {
    return Err((status.as_u16(), format!("MCP HTTP {status}: {text}")));
  }
  let parsed = parse_sse_or_json_rpc(&text, 2).map_err(|e| (0u16, e))?;
  extract_jsonrpc_result(parsed).map_err(|e| (0u16, e))
}

async fn http_jsonrpc_exchange(
  cfg: &McpServerConfig,
  method: &str,
  params: Value,
  timeout: Duration,
) -> Result<Value, String> {
  let url = cfg.url.trim();
  if url.is_empty() {
    return Err("HTTP MCP URL 不能为空".to_string());
  }
  let client = crate::platform::new_reqwest_client_builder()
    .connect_timeout(Duration::from_secs(8))
    .timeout(timeout)
    .build()
    .map_err(|e| format!("初始化 HTTP MCP 客户端失败: {e}"))?;

  let session_id = http_initialize_session(&client, cfg, url).await?;
  http_send_rpc(&client, cfg, url, session_id.as_deref(), method, params)
    .await
    .map_err(|(_, msg)| msg)
}

async fn mcp_jsonrpc_call(
  cfg: &McpServerConfig,
  method: &str,
  params: Value,
  timeout: Duration,
) -> Result<Value, String> {
  match cfg.transport {
    McpTransportKind::Stdio => {
      let cfg_owned = cfg.clone();
      let m_owned = method.to_string();
      tokio::task::spawn_blocking(move || {
        stdio_jsonrpc_exchange(&cfg_owned, &m_owned, params, timeout)
      })
      .await
      .map_err(|e| format!("Stdio MCP 执行异常: {e}"))?
    }
    McpTransportKind::Http => http_jsonrpc_exchange(cfg, method, params, timeout).await,
  }
}

fn extract_raw_tools(result: &Value) -> Vec<(String, String, Value)> {
  result
    .get("tools")
    .and_then(|v| v.as_array())
    .cloned()
    .unwrap_or_default()
    .into_iter()
    .filter_map(|t| {
      let name = t.get("name").and_then(|v| v.as_str())?.trim().to_string();
      if name.is_empty() {
        return None;
      }
      let desc = t
        .get("description")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
      let schema = sanitize_mcp_input_schema(
        t.get("inputSchema")
          .cloned()
          .unwrap_or_else(|| json!({ "type": "object", "properties": {} })),
      );
      Some((name, desc, schema))
    })
    .collect()
}

pub async fn list_server_tools(cfg: &McpServerConfig) -> Result<Vec<McpDiscoveredToolInfo>, String> {
  let result = mcp_jsonrpc_call(cfg, "tools/list", json!({}), MCP_DISCOVER_TIMEOUT).await?;
  Ok(
    extract_raw_tools(&result)
      .into_iter()
      .map(|(name, description, _)| McpDiscoveredToolInfo { name, description })
      .collect(),
  )
}

#[cfg(desktop)]
pub struct McpClientPool {
  stdio_sessions: tokio::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<StdioMcpSession>>>>,
  stdio_cancel_flags: StdMutex<Vec<Arc<AtomicBool>>>,
  http_sessions: tokio::sync::Mutex<HashMap<String, String>>,
}

#[cfg(desktop)]
impl Drop for McpClientPool {
  fn drop(&mut self) {
    if let Ok(flags) = self.stdio_cancel_flags.lock() {
      for flag in flags.iter() {
        flag.store(true, Ordering::Relaxed);
      }
    }
  }
}

#[cfg(desktop)]
impl McpClientPool {
  pub fn new() -> Self {
    Self {
      stdio_sessions: tokio::sync::Mutex::new(HashMap::new()),
      stdio_cancel_flags: StdMutex::new(Vec::new()),
      http_sessions: tokio::sync::Mutex::new(HashMap::new()),
    }
  }

  fn track_cancel_flag(&self, flag: Arc<AtomicBool>) {
    if let Ok(mut flags) = self.stdio_cancel_flags.lock() {
      flags.push(flag);
    }
  }

  async fn open_and_store_stdio_session(
    &self,
    cfg: &McpServerConfig,
  ) -> Result<Arc<tokio::sync::Mutex<StdioMcpSession>>, String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    self.track_cancel_flag(Arc::clone(&cancel_flag));
    let cfg_owned = cfg.clone();
    let session = tokio::task::spawn_blocking(move || {
      StdioMcpSession::open(&cfg_owned, MCP_DISCOVER_TIMEOUT, cancel_flag)
    })
    .await
    .map_err(|e| format!("启动 MCP「{}」异常: {e}", cfg.name))??;
    let arc = Arc::new(tokio::sync::Mutex::new(session));
    self
      .stdio_sessions
      .lock()
      .await
      .insert(cfg.id.clone(), Arc::clone(&arc));
    Ok(arc)
  }

  async fn discover_single_server(
    &self,
    srv: &McpServerConfig,
  ) -> Result<Vec<(String, String, Value)>, String> {
    match srv.transport {
      McpTransportKind::Stdio => {
        let session_arc = self.open_and_store_stdio_session(srv).await?;
        let mut guard = session_arc.lock_owned().await;
        let res = tokio::task::spawn_blocking(move || {
          guard.request("tools/list", json!({}), MCP_DISCOVER_TIMEOUT)
        })
        .await
        .map_err(|e| format!("读取 MCP「{}」工具列表异常: {e}", srv.name))?;
        match res {
          Ok(val) => Ok(extract_raw_tools(&val)),
          Err(err) => {
            self.stdio_sessions.lock().await.remove(&srv.id);
            Err(err)
          }
        }
      }
      McpTransportKind::Http => {
        let url = srv.url.trim();
        if url.is_empty() {
          return Err("HTTP MCP URL 不能为空".to_string());
        }
        let client = crate::platform::new_reqwest_client_builder()
          .connect_timeout(Duration::from_secs(8))
          .timeout(MCP_HTTP_DISCOVER_TIMEOUT)
          .build()
          .map_err(|e| format!("初始化 HTTP MCP 客户端失败: {e}"))?;
        let session_id = http_initialize_session(&client, srv, url).await?;
        if let Some(ref sid) = session_id {
          self.http_sessions.lock().await.insert(srv.id.clone(), sid.clone());
        }
        let val = http_send_rpc(
          &client,
          srv,
          url,
          session_id.as_deref(),
          "tools/list",
          json!({}),
        )
        .await
        .map_err(|(_, msg)| msg)?;
        Ok(extract_raw_tools(&val))
      }
    }
  }

  pub async fn discover_enabled_tools(
    &self,
    servers: &[McpServerConfig],
  ) -> (Vec<Value>, HashMap<String, DiscoveredMcpBinding>, Vec<String>) {
    let enabled: Vec<McpServerConfig> = servers.iter().filter(|s| s.enabled).cloned().collect();
    if enabled.is_empty() {
      return (Vec::new(), HashMap::new(), Vec::new());
    }
    let futs = enabled.into_iter().map(|srv| async move {
      let res = self.discover_single_server(&srv).await;
      (srv, res)
    });
    let results = futures_util::future::join_all(futs).await;
    let mut schemas = Vec::new();
    let mut map: HashMap<String, DiscoveredMcpBinding> = HashMap::new();
    let mut warnings = Vec::new();
    for (srv, res) in results {
      let tools = match res {
        Ok(t) => t,
        Err(err) => {
          warnings.push(format!("{}：{}", srv.name, err));
          continue;
        }
      };
      for (remote_name, description, input_schema) in tools {
        let exposed_name = build_namespaced_tool_name(&srv.id, &remote_name, &mut map);
        let safe_desc = if description.trim().is_empty() {
          format!("[MCP:{}] {}", srv.name, remote_name)
        } else {
          format!("[MCP:{}] {}", srv.name, description.trim())
        };
        let binding = DiscoveredMcpBinding {
          server: srv.clone(),
          remote_name,
        };
        schemas.push(json!({
          "type": "function",
          "function": {
            "name": exposed_name,
            "description": safe_desc,
            "parameters": input_schema,
          }
        }));
        map.insert(exposed_name, binding);
      }
    }
    (schemas, map, warnings)
  }

  pub async fn call_tool(
    &self,
    binding: &DiscoveredMcpBinding,
    arguments: Value,
  ) -> Result<String, String> {
    let params = json!({
      "name": binding.remote_name,
      "arguments": arguments,
    });
    let result = match binding.server.transport {
      McpTransportKind::Stdio => {
        let existing = self
          .stdio_sessions
          .lock()
          .await
          .get(&binding.server.id)
          .cloned();
        let session_arc = match existing {
          Some(s) => s,
          None => self.open_and_store_stdio_session(&binding.server).await?,
        };
        let mut guard = session_arc.lock_owned().await;
        let res = tokio::task::spawn_blocking(move || {
          guard.request("tools/call", params, MCP_CALL_TIMEOUT)
        })
        .await
        .map_err(|e| format!("Stdio MCP 执行异常: {e}"))?;
        if res.is_err() {
          self.stdio_sessions.lock().await.remove(&binding.server.id);
        }
        res?
      }
      McpTransportKind::Http => {
        let url = binding.server.url.trim();
        if url.is_empty() {
          return Err("HTTP MCP URL 不能为空".to_string());
        }
        let client = crate::platform::new_reqwest_client_builder()
          .connect_timeout(Duration::from_secs(8))
          .timeout(MCP_CALL_TIMEOUT)
          .build()
          .map_err(|e| format!("初始化 HTTP MCP 客户端失败: {e}"))?;
        let mut sid = self.http_sessions.lock().await.get(&binding.server.id).cloned();
        if sid.is_none() {
          sid = http_initialize_session(&client, &binding.server, url).await?;
          if let Some(ref s) = sid {
            self
              .http_sessions
              .lock()
              .await
              .insert(binding.server.id.clone(), s.clone());
          }
        }
        match http_send_rpc(
          &client,
          &binding.server,
          url,
          sid.as_deref(),
          "tools/call",
          params.clone(),
        )
        .await
        {
          Ok(val) => val,
          Err((code, msg)) if code == 400 || code == 404 => {
            let new_sid = http_initialize_session(&client, &binding.server, url).await?;
            if let Some(ref s) = new_sid {
              self
                .http_sessions
                .lock()
                .await
                .insert(binding.server.id.clone(), s.clone());
            } else {
              self.http_sessions.lock().await.remove(&binding.server.id);
            }
            http_send_rpc(
              &client,
              &binding.server,
              url,
              new_sid.as_deref(),
              "tools/call",
              params,
            )
            .await
            .map_err(|(_, e)| if e.is_empty() { msg } else { e })?
          }
          Err((_, msg)) => return Err(msg),
        }
      }
    };
    Ok(format_mcp_call_result_text(&result))
  }
}

pub fn build_openai_tool_schemas_with_mcp(
  base_schemas: &[Value],
  mcp_schemas: &[Value],
) -> Vec<Value> {
  let mut combined = Vec::with_capacity(base_schemas.len() + mcp_schemas.len());
  combined.extend_from_slice(base_schemas);
  combined.extend_from_slice(mcp_schemas);
  combined
}

pub fn desktop_tools_to_mcp_list() -> Vec<Value> {
  desktop_tool_schemas()
    .into_iter()
    .filter_map(|item| {
      let fn_obj = item.get("function")?;
      let name = fn_obj.get("name")?.as_str()?;
      let description = fn_obj.get("description").and_then(|v| v.as_str()).unwrap_or("");
      let input_schema = fn_obj
        .get("parameters")
        .cloned()
        .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
      Some(json!({
        "name": name,
        "description": description,
        "inputSchema": input_schema,
      }))
    })
    .collect()
}

fn group_mcp_tool_schemas() -> Vec<Value> {
  vec![
    json!({
      "name": "group_list",
      "description": "列出本地群聊及其成员、最近消息时间和消息数。不会返回凭据。",
      "inputSchema": { "type": "object", "properties": {} }
    }),
    json!({
      "name": "group_history",
      "description": "读取指定群聊的最近消息；附件返回 HTTP(S) URL、缓存本地路径（如可用）和文件元数据。",
      "inputSchema": {
        "type": "object",
        "properties": {
          "group_id": { "type": "string", "minLength": 1 },
          "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 20 },
          "since_msg_id": { "type": "string" }
        },
        "required": ["group_id"]
      }
    }),
    json!({
      "name": "group_send",
      "description": "向本地群聊发送消息并返回消息 ID；成员回复通过 group_history 读取。target_members 使用 provider_id:uuid 标识。",
      "inputSchema": {
        "type": "object",
        "properties": {
          "group_id": { "type": "string", "minLength": 1 },
          "content": { "type": "string", "minLength": 1 },
          "target_members": {
            "type": "array",
            "items": { "type": "string", "minLength": 1 }
          },
          "reply_to_id": { "type": "string" }
        },
        "required": ["group_id", "content"]
      }
    }),
    json!({
      "name": "account_status",
      "description": "读取账号总数、账号标识、显示名、登录状态和安全额度摘要。不会返回凭据。",
      "inputSchema": { "type": "object", "properties": {} }
    }),
    json!({
      "name": "account_reload",
      "description": "刷新/重建指定账号的内嵌页面，页面 TLS 错误或卡死时恢复。",
      "inputSchema": {
        "type": "object",
        "properties": {
          "provider_id": { "type": "string", "minLength": 1 },
          "uuid": { "type": "string", "minLength": 1 }
        },
        "required": ["provider_id", "uuid"]
      }
    }),
    json!({
      "name": "notebook_list",
      "description": "列出全局笔记本摘要，不返回笔记正文。",
      "inputSchema": { "type": "object", "properties": {} }
    }),
    json!({
      "name": "notebook_read",
      "description": "按笔记 ID 或精确标题读取全局笔记正文。",
      "inputSchema": {
        "type": "object",
        "properties": {
          "note_id": { "type": "string", "minLength": 1 },
          "title": { "type": "string", "minLength": 1 }
        },
        "oneOf": [
          { "required": ["note_id"] },
          { "required": ["title"] }
        ]
      }
    }),
    json!({
      "name": "notebook_upsert",
      "description": "创建或更新全局笔记；可显式开启 AI 访问权限。",
      "inputSchema": {
        "type": "object",
        "properties": {
          "title": { "type": "string", "minLength": 1 },
          "content": { "type": "string" },
          "tags": {
            "type": "array",
            "items": { "type": "string" }
          },
          "pinned": { "type": "boolean", "default": false },
          "source_label": { "type": "string" },
          "note_id": { "type": "string" },
          "enable_ai_access": { "type": "boolean", "default": false }
        },
        "required": ["title", "content"]
      }
    }),
  ]
}

pub fn local_mcp_tools_to_mcp_list() -> Vec<Value> {
  let mut tools = desktop_tools_to_mcp_list();
  tools.extend(group_mcp_tool_schemas());
  tools
}

fn local_mcp_tool_risk(name: &str, args: &Value) -> DesktopToolRisk {
  match name {
    "group_list" | "group_history" | "account_status" | "notebook_list" | "notebook_read" => {
      DesktopToolRisk::ReadOnly
    }
    "group_send" | "account_reload" | "notebook_upsert" => DesktopToolRisk::Gui,
    _ => classify_tool_risk(name, args),
  }
}

fn local_mcp_policy_error(
  risk: DesktopToolRisk,
  approval_mode: ComputerUseApprovalMode,
) -> Option<&'static str> {
  match (risk, approval_mode) {
    (DesktopToolRisk::ReadOnly, _) => None,
    (_, ComputerUseApprovalMode::AlwaysAsk) => {
      Some("本地 MCP 通道处于「每次询问」安全模式，仅允许只读工具，请在叠号设置中调整权限策略后再调用。")
    }
    (DesktopToolRisk::HighRisk, ComputerUseApprovalMode::AutoGuiAskShell) => Some(
      "本地 MCP 通道当前仅允许只读与常规桌面操作，高危操作（Shell/写文件）需要开启「完全自动」模式。",
    ),
    _ => None,
  }
}

fn account_key_id(key: &AccountKey) -> String {
  format!("{}:{}", key.provider_id.as_str(), key.uuid)
}

fn account_key_json(key: &AccountKey) -> Value {
  json!({
    "id": account_key_id(key),
    "provider_id": key.provider_id,
    "uuid": key.uuid,
  })
}

fn display_name_for_key(snapshot: &crate::session_manager::ManagerSnapshot, key: &AccountKey) -> String {
  let base = base_account_key(key);
  if let Some(account) = snapshot.accounts.iter().find(|account| {
    account.provider_id == base.provider_id && account.uuid == base.uuid
  }) {
    if let Some(role_uid) = key.uuid.split_once('#').and_then(|(_, role)| (!role.is_empty()).then_some(role)) {
      if let Some(agent) = account.cue_agents.iter().find(|agent| agent.agent_uid == role_uid) {
        return format!("{}·{}", agent.name, account.alias);
      }
    }
    return account.alias.clone();
  }
  snapshot
    .external_agents
    .iter()
    .find(|agent| agent.account_key() == *key)
    .map(|agent| agent.name.clone())
    .unwrap_or_else(|| key.uuid.clone())
}

fn group_member_json(
  snapshot: &crate::session_manager::ManagerSnapshot,
  group: &crate::storage::GroupChatRecord,
  member: &AccountKey,
) -> Value {
  let role = group
    .member_roles
    .iter()
    .find(|item| item.member == *member)
    .map(|item| item.role.trim())
    .filter(|role| !role.is_empty())
    .map(str::to_string)
    .or_else(|| {
      group
        .commander
        .as_ref()
        .filter(|commander| **commander == *member)
        .map(|_| "指挥官".to_string())
    })
    .unwrap_or_else(|| "成员".to_string());
  let mut result = account_key_json(member);
  if let Some(obj) = result.as_object_mut() {
    obj.insert("display_name".to_string(), json!(display_name_for_key(snapshot, member)));
    obj.insert("role".to_string(), json!(role));
  }
  result
}

fn group_message_json(
  snapshot: &crate::session_manager::ManagerSnapshot,
  message: &crate::storage::GroupChatMessage,
  cache_dir: Option<&std::path::Path>,
) -> Value {
  let sender = message.sender.as_ref().map(|key| {
    let mut value = account_key_json(key);
    if let Some(obj) = value.as_object_mut() {
      obj.insert("display_name".to_string(), json!(display_name_for_key(snapshot, key)));
    }
    value
  });
  group_message_json_with_sender(message, sender, cache_dir)
}

fn group_message_json_with_sender(
  message: &crate::storage::GroupChatMessage,
  sender: Option<Value>,
  cache_dir: Option<&std::path::Path>,
) -> Value {
  let attachments: Vec<Value> = message
    .media
    .iter()
    .map(|media| {
      let url = media
        .url
        .trim()
        .strip_prefix("http://")
        .or_else(|| media.url.trim().strip_prefix("https://"))
        .map(|_| media.url.trim().to_string());
      let local_path = media.local_path.as_deref().map(str::trim).filter(|p| !p.is_empty()).map(|path| {
        let path_buf = std::path::Path::new(path);
        if path_buf.is_absolute() {
          path.to_string()
        } else if let Some(dir) = cache_dir {
          dir.join(path_buf).to_string_lossy().into_owned()
        } else {
          path.to_string()
        }
      });
      json!({
        "kind": media.kind,
        "filename": media.name,
        "mime_type": media.mime_type,
        "size_bytes": media.size_bytes,
        "url": url,
        "local_path": local_path,
      })
    })
    .collect();
  json!({
    "id": message.id,
    "role": message.role,
    "sender": sender,
    "sender_name": message.sender_name,
    "content": message.content,
    "created_at": message.created_at_ms,
    "status": serde_json::to_value(message.status).unwrap_or_else(|_| json!("unknown")),
    "error": message.error,
    "stage_label": message.stage_label,
    "reply_to_id": message.reply_to_id,
    "attachments": attachments,
  })
}

fn required_string(args: &Value, name: &str) -> Result<String, String> {
  let value = args
    .get(name)
    .and_then(|value| value.as_str())
    .map(str::trim)
    .filter(|value| !value.is_empty())
    .ok_or_else(|| format!("参数 {name} 不能为空"))?;
  Ok(value.to_string())
}

fn parse_target_members(args: &Value) -> Result<Option<Vec<AccountKey>>, String> {
  let Some(value) = args.get("target_members") else {
    return Ok(None);
  };
  let values = value
    .as_array()
    .ok_or_else(|| "参数 target_members 必须是字符串数组".to_string())?;
  if values.is_empty() {
    return Ok(None);
  }
  let mut members = Vec::with_capacity(values.len());
  for value in values {
    let raw = value
      .as_str()
      .map(str::trim)
      .filter(|value| !value.is_empty())
      .ok_or_else(|| "参数 target_members 中的成员标识必须是非空字符串".to_string())?;
    let (provider_id, uuid) = raw
      .split_once(':')
      .filter(|(provider_id, uuid)| !provider_id.trim().is_empty() && !uuid.trim().is_empty())
      .ok_or_else(|| "参数 target_members 的成员标识必须使用 provider_id:uuid 格式".to_string())?;
    let key = serde_json::from_value::<AccountKey>(json!({
      "providerId": provider_id.trim(),
      "uuid": uuid.trim(),
    }))
    .map_err(|_| "参数 target_members 包含无效成员标识".to_string())?;
    if !members.contains(&key) {
      members.push(key);
    }
  }
  Ok(Some(members))
}

fn optional_nonempty_string(args: &Value, name: &str) -> Result<Option<String>, String> {
  match args.get(name) {
    None | Some(Value::Null) => Ok(None),
    Some(value) => value
      .as_str()
      .map(str::trim)
      .filter(|value| !value.is_empty())
      .map(|value| Some(value.to_string()))
      .ok_or_else(|| format!("参数 {name} 必须是非空字符串")),
  }
}

fn optional_bool(args: &Value, name: &str, default: bool) -> Result<bool, String> {
  match args.get(name) {
    None | Some(Value::Null) => Ok(default),
    Some(value) => value
      .as_bool()
      .ok_or_else(|| format!("参数 {name} 必须是布尔值")),
  }
}

fn parse_note_tags(args: &Value) -> Result<Vec<String>, String> {
  let Some(value) = args.get("tags") else {
    return Ok(Vec::new());
  };
  if value.is_null() {
    return Ok(Vec::new());
  }
  value
    .as_array()
    .ok_or_else(|| "参数 tags 必须是字符串数组".to_string())?
    .iter()
    .map(|value| {
      value
        .as_str()
        .map(str::to_string)
        .ok_or_else(|| "参数 tags 必须是字符串数组".to_string())
    })
    .collect()
}

fn notebook_note_summary(note: &crate::storage::NoteRecord) -> Value {
  json!({
    "id": note.id,
    "title": note.title,
    "tags": note.tags,
    "pinned": note.pinned,
    "source_label": note.source_label,
    "created_at_ms": note.created_at_ms,
    "updated_at_ms": note.updated_at_ms,
    "content_chars": note.content.chars().count(),
  })
}

fn notebook_note_detail(note: &crate::storage::NoteRecord) -> Value {
  json!({
    "id": note.id,
    "title": note.title,
    "content": note.content,
    "tags": note.tags,
    "pinned": note.pinned,
    "source_label": note.source_label,
    "created_at_ms": note.created_at_ms,
    "updated_at_ms": note.updated_at_ms,
  })
}

async fn execute_group_mcp_tool(
  tool_name: &str,
  args: &Value,
  mgr: Arc<SessionManager>,
  app: AppHandle,
) -> Result<String, String> {
  match tool_name {
    "group_list" => {
      let snapshot = mgr.get_snapshot().await;
      let groups: Vec<Value> = snapshot
        .group_chats
        .iter()
        .map(|group| {
          let recent_message_at = group.messages.iter().map(|message| message.created_at_ms).max();
          json!({
            "id": group.id,
            "name": group.name,
            "members": group.members.iter().map(|member| group_member_json(&snapshot, group, member)).collect::<Vec<_>>(),
            "recent_message_at": recent_message_at,
            "message_count": group.messages.len(),
          })
        })
        .collect();
      Ok(json!({ "groups": groups }).to_string())
    }
    "group_history" => {
      let group_id = required_string(args, "group_id")?;
      let limit = match args.get("limit") {
        None => 20,
        Some(value) => value
          .as_u64()
          .filter(|limit| (1..=100).contains(limit))
          .ok_or_else(|| "参数 limit 必须是 1 到 100 的整数".to_string())? as usize,
      };
      let since_msg_id = args
        .get("since_msg_id")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty());
      let snapshot = mgr.get_snapshot().await;
      let group = snapshot
        .group_chats
        .iter()
        .find(|group| group.id == group_id)
        .ok_or_else(|| "未找到对应的群聊".to_string())?;
      let start = since_msg_id
        .map(|id| {
          group
            .messages
            .iter()
            .position(|message| message.id == id)
            .map(|index| index + 1)
            .ok_or_else(|| "未找到 since_msg_id 对应的消息".to_string())
        })
        .transpose()?;
      let messages = group
        .messages
        .iter()
        .skip(start.unwrap_or(0))
        .rev()
        .take(limit)
        .collect::<Vec<_>>();
      let cache_dir = mgr.app_data_dir().await.join("media_cache");
      let messages = messages
        .into_iter()
        .rev()
        .map(|message| group_message_json(&snapshot, message, Some(&cache_dir)))
        .collect::<Vec<_>>();
      Ok(json!({ "group_id": group_id, "messages": messages }).to_string())
    }
    "group_send" => {
      let group_id = required_string(args, "group_id")?;
      let content = required_string(args, "content")?;
      let target_members = parse_target_members(args)?;
      let reply_to_id = args
        .get("reply_to_id")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
      let (snapshot, message_id) = mgr
        .send_group_message_inner(
          &app,
          group_id.clone(),
          content,
          target_members,
          None,
          None,
          None,
          reply_to_id,
          None,
          None,
        )
        .await?;
      let status = snapshot
        .group_chats
        .iter()
        .find(|group| group.id == group_id)
        .and_then(|group| group.messages.iter().find(|message| message.id == message_id))
        .map(|message| serde_json::to_value(message.status).unwrap_or_else(|_| json!("unknown")))
        .unwrap_or_else(|| json!("unknown"));
      Ok(json!({ "group_id": group_id, "message_id": message_id, "status": status }).to_string())
    }
    "account_status" => {
      let snapshot = mgr.get_snapshot().await;
      let accounts: Vec<Value> = snapshot
        .accounts
        .iter()
        .map(|account| {
          let quota = match (&account.quota_text, account.quota_percent) {
            (None, None) => Value::Null,
            (text, percent) => json!({ "text": text, "percent": percent }),
          };
          json!({
            "id": format!("{}:{}", account.provider_id.as_str(), account.uuid),
            "provider_id": account.provider_id,
            "uuid": account.uuid,
            "display_name": account.alias,
            "login_status": serde_json::to_value(account.auth_state).unwrap_or_else(|_| json!("unknown")),
            "quota": quota,
          })
        })
        .collect();
      Ok(json!({ "account_count": accounts.len(), "accounts": accounts }).to_string())
    }
    "account_reload" => {
      let provider_id = required_string(args, "provider_id")?;
      let uuid = required_string(args, "uuid")?;
      let snapshot = mgr.reload_account(&app, &provider_id, &uuid).await?;
      Ok(json!({
        "ok": true,
        "provider_id": provider_id,
        "uuid": uuid,
        "account_count": snapshot.accounts.len(),
      })
      .to_string())
    }
    "notebook_list" => {
      let snapshot = mgr.get_snapshot().await;
      let notes = snapshot.notes.iter().map(notebook_note_summary).collect::<Vec<_>>();
      Ok(json!({
        "ai_note_access_enabled": snapshot.settings.ai_note_access_enabled,
        "note_count": notes.len(),
        "notes": notes,
      })
      .to_string())
    }
    "notebook_read" => {
      let note_id = optional_nonempty_string(args, "note_id")?;
      let title = optional_nonempty_string(args, "title")?;
      if note_id.is_some() && title.is_some() {
        return Err("参数 note_id 和 title 只能二选一".to_string());
      }
      if note_id.is_none() && title.is_none() {
        return Err("参数 note_id 或 title 至少提供一个".to_string());
      }
      let snapshot = mgr.get_snapshot().await;
      let note = snapshot
        .notes
        .iter()
        .find(|note| note_id.as_deref().is_some_and(|id| note.id == id) || title.as_deref().is_some_and(|value| note.title == value))
        .ok_or_else(|| "未找到对应的笔记".to_string())?;
      Ok(json!({
        "ai_note_access_enabled": snapshot.settings.ai_note_access_enabled,
        "note": notebook_note_detail(note),
      })
      .to_string())
    }
    "notebook_upsert" => {
      let title = required_string(args, "title")?;
      let content = args
        .get("content")
        .and_then(|value| value.as_str())
        .ok_or_else(|| "参数 content 必须是字符串".to_string())?
        .to_string();
      let tags = parse_note_tags(args)?;
      let pinned = optional_bool(args, "pinned", false)?;
      let source_label = optional_nonempty_string(args, "source_label")?;
      let note_id = optional_nonempty_string(args, "note_id")?;
      let enable_ai_access = optional_bool(args, "enable_ai_access", false)?;
      if enable_ai_access {
        mgr.set_ai_note_access(&app, true).await?;
      }
      let snapshot = mgr
        .upsert_note(
          &app,
          note_id.as_deref(),
          &title,
          &content,
          tags,
          pinned,
          source_label.as_deref(),
        )
        .await?;
      let saved_title: String = title.chars().take(120).collect();
      let note = snapshot
        .notes
        .iter()
        .filter(|note| note.title == saved_title)
        .max_by_key(|note| note.updated_at_ms)
        .ok_or_else(|| "保存笔记后未找到对应的笔记".to_string())?;
      Ok(json!({
        "note_id": note.id,
        "title": note.title,
        "ai_note_access_enabled": snapshot.settings.ai_note_access_enabled,
        "note_count": snapshot.notes.len(),
      })
      .to_string())
    }
    _ => Err("不是群聊或笔记本 MCP 工具".to_string()),
  }
}

pub struct LocalMcpServerRuntime {
  config: StdMutex<LocalMcpServerConfig>,
  running: AtomicBool,
  last_error: StdMutex<Option<String>>,
  server_stop: StdMutex<Option<oneshot::Sender<()>>>,
  server_handle: tokio::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
  lifecycle_lock: tokio::sync::Mutex<()>,
}

impl LocalMcpServerRuntime {
  pub fn new(mut initial_cfg: LocalMcpServerConfig) -> Arc<Self> {
    if initial_cfg.port < 1024 {
      initial_cfg.port = default_local_mcp_port();
    }
    if initial_cfg.token.trim().is_empty() {
      initial_cfg.token = generate_bridge_token();
    }
    Arc::new(Self {
      config: StdMutex::new(initial_cfg),
      running: AtomicBool::new(false),
      last_error: StdMutex::new(None),
      server_stop: StdMutex::new(None),
      server_handle: tokio::sync::Mutex::new(None),
      lifecycle_lock: tokio::sync::Mutex::new(()),
    })
  }

  pub fn status(&self) -> LocalMcpStatus {
    let cfg = self.config.lock().map(|g| g.clone()).unwrap_or_default();
    let port = if cfg.port >= 1024 { cfg.port } else { default_local_mcp_port() };
    let last_error = self.last_error.lock().ok().and_then(|g| g.clone());
    LocalMcpStatus {
      supported: true,
      enabled: cfg.enabled,
      running: self.running.load(Ordering::SeqCst),
      port,
      token: cfg.token,
      endpoint: format!("http://127.0.0.1:{port}/mcp"),
      last_error,
    }
  }

  pub fn stop(&self) {
    if let Ok(mut stop_guard) = self.server_stop.lock() {
      if let Some(tx) = stop_guard.take() {
        let _ = tx.send(());
      }
    }
    self.running.store(false, Ordering::SeqCst);
  }

  pub async fn sync_with_config(
    self: &Arc<Self>,
    mgr: Arc<SessionManager>,
    app: AppHandle,
    mut next_cfg: LocalMcpServerConfig,
  ) {
    let _guard = self.lifecycle_lock.lock().await;
    self.stop();
    if let Some(prev) = self.server_handle.lock().await.take() {
      let _ = tokio::time::timeout(Duration::from_millis(600), prev).await;
    }
    if next_cfg.port < 1024 {
      next_cfg.port = default_local_mcp_port();
    }
    if next_cfg.token.trim().is_empty() {
      next_cfg.token = generate_bridge_token();
    }
    if let Ok(mut g) = self.config.lock() {
      *g = next_cfg.clone();
    }
    if let Ok(mut err_g) = self.last_error.lock() {
      *err_g = None;
    }
    if !next_cfg.enabled {
      return;
    }
    let bind_addr = format!("127.0.0.1:{}", next_cfg.port);
    let listener = match TcpListener::bind(&bind_addr).await {
      Ok(l) => l,
      Err(err) => {
        if let Ok(mut err_g) = self.last_error.lock() {
          *err_g = Some(format!("绑定本地 MCP 端口 {bind_addr} 失败: {err}"));
        }
        return;
      }
    };

    let (stop_tx, mut stop_rx) = oneshot::channel::<()>();
    if let Ok(mut sg) = self.server_stop.lock() {
      *sg = Some(stop_tx);
    }
    self.running.store(true, Ordering::SeqCst);
    let rt = Arc::clone(self);
    let expected_token = next_cfg.token.clone();
    let handle = tauri::async_runtime::spawn(async move {
      loop {
        tokio::select! {
          _ = &mut stop_rx => break,
          accepted = listener.accept() => {
            match accepted {
              Ok((stream, _)) => {
                let mgr_conn = Arc::clone(&mgr);
                let app_conn = app.clone();
                let tok = expected_token.clone();
                tauri::async_runtime::spawn(async move {
                  let _ = handle_local_mcp_http(stream, mgr_conn, app_conn, &tok).await;
                });
              }
              Err(err) => {
                if let Ok(mut err_g) = rt.last_error.lock() {
                  *err_g = Some(format!("MCP 服务接收连接失败: {err}"));
                }
                break;
              }
            }
          }
        }
      }
      rt.running.store(false, Ordering::SeqCst);
    });
    *self.server_handle.lock().await = Some(handle);
  }
}

async fn write_http_response(
  stream: &mut TcpStream,
  status: &str,
  body: &str,
) -> Result<(), std::io::Error> {
  let bytes = body.as_bytes();
  let header = format!(
    "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
    bytes.len()
  );
  stream.write_all(header.as_bytes()).await?;
  stream.write_all(bytes).await?;
  stream.flush().await
}

async fn read_http_request(stream: &mut TcpStream) -> Result<(String, HashMap<String, String>, Vec<u8>), String> {
  let mut buf = Vec::with_capacity(4096);
  let mut tmp = [0u8; 2048];
  let header_end = loop {
    if buf.len() > 262_144 {
      return Err("HTTP 请求头过大".to_string());
    }
    let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut tmp))
      .await
      .map_err(|_| "读取 HTTP 请求超时".to_string())?
      .map_err(|e| e.to_string())?;
    if n == 0 {
      return Err("连接已关闭".to_string());
    }
    buf.extend_from_slice(&tmp[..n]);
    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
      break pos;
    }
  };

  let head_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
  let mut lines = head_str.lines();
  let req_line = lines.next().unwrap_or("").to_string();
  let mut headers = HashMap::new();
  for line in lines {
    if let Some((k, v)) = line.split_once(':') {
      headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
    }
  }
  let is_chunked = headers
    .get("transfer-encoding")
    .map(|v| {
      v.split(',')
        .any(|part| part.trim().eq_ignore_ascii_case("chunked"))
    })
    .unwrap_or(false);

  if is_chunked {
    let mut raw = buf[header_end + 4..].to_vec();
    let mut decoded = Vec::new();
    let mut pos = 0usize;
    loop {
      while raw[pos..].windows(2).position(|w| w == b"\r\n").is_none() {
        if raw.len() > 2 * 1024 * 1024 + 65_536 {
          return Err("请求体过大".to_string());
        }
        let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut tmp))
          .await
          .map_err(|_| "读取 HTTP 请求体超时".to_string())?
          .map_err(|e| e.to_string())?;
        if n == 0 {
          return Err("分块请求体未完整结束".to_string());
        }
        raw.extend_from_slice(&tmp[..n]);
      }
      let line_rel = raw[pos..].windows(2).position(|w| w == b"\r\n").unwrap();
      let size_line = String::from_utf8_lossy(&raw[pos..pos + line_rel]);
      let size_hex = size_line.split(';').next().unwrap_or("").trim();
      let chunk_len = usize::from_str_radix(size_hex, 16)
        .map_err(|_| "无效的 chunked 长度".to_string())?;
      pos += line_rel + 2;
      if chunk_len == 0 {
        break;
      }
      if decoded.len().saturating_add(chunk_len) > 2 * 1024 * 1024 {
        return Err("请求体过大".to_string());
      }
      while raw.len() < pos + chunk_len + 2 {
        let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut tmp))
          .await
          .map_err(|_| "读取 HTTP 请求体超时".to_string())?
          .map_err(|e| e.to_string())?;
        if n == 0 {
          return Err("分块请求体被提前关闭".to_string());
        }
        raw.extend_from_slice(&tmp[..n]);
      }
      decoded.extend_from_slice(&raw[pos..pos + chunk_len]);
      pos += chunk_len + 2;
    }
    return Ok((req_line, headers, decoded));
  }

  let content_len: usize = headers
    .get("content-length")
    .and_then(|v| v.parse().ok())
    .unwrap_or(0);
  if content_len > 2 * 1024 * 1024 {
    return Err("请求体过大".to_string());
  }
  let mut body = buf[header_end + 4..].to_vec();
  while body.len() < content_len {
    let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut tmp))
      .await
      .map_err(|_| "读取 HTTP 请求体超时".to_string())?
      .map_err(|e| e.to_string())?;
    if n == 0 {
      break;
    }
    body.extend_from_slice(&tmp[..n]);
  }
  body.truncate(content_len);
  Ok((req_line, headers, body))
}

async fn handle_local_mcp_http(
  mut stream: TcpStream,
  mgr: Arc<SessionManager>,
  app: AppHandle,
  expected_token: &str,
) -> Result<(), String> {
  let (req_line, headers, body) = read_http_request(&mut stream).await?;
  let auth_header = headers.get("authorization").map(String::as_str).unwrap_or("");
  let presented_token = auth_header
    .strip_prefix("Bearer ")
    .or_else(|| auth_header.strip_prefix("bearer "))
    .map(str::trim)
    .unwrap_or("");
  if expected_token.is_empty() || !constant_time_eq(presented_token, expected_token) {
    let _ = write_http_response(&mut stream, "401 Unauthorized", r#"{"error":"unauthorized"}"#).await;
    return Ok(());
  }
  if req_line.starts_with("GET ") {
    let _ = write_http_response(
      &mut stream,
      "200 OK",
      &json!({ "ok": true, "server": "diehao-desktop", "protocol": "mcp-jsonrpc-2.0" }).to_string(),
    )
    .await;
    return Ok(());
  }
  let req: Value = match serde_json::from_slice(&body) {
    Ok(v) => v,
    Err(err) => {
      let _ = write_http_response(
        &mut stream,
        "400 Bad Request",
        &json!({ "jsonrpc": "2.0", "id": Value::Null, "error": { "code": -32700, "message": err.to_string() } }).to_string(),
      )
      .await;
      return Ok(());
    }
  };

  let id = req.get("id").cloned().unwrap_or(Value::Null);
  let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
  let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

  if method == "notifications/initialized" || id.is_null() {
    let _ = write_http_response(&mut stream, "202 Accepted", "{}").await;
    return Ok(());
  }

  let reply = match method {
    "initialize" => json!({
      "jsonrpc": "2.0",
      "id": id,
      "result": {
        "protocolVersion": "2024-11-05",
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "diehao-desktop", "version": env!("CARGO_PKG_VERSION") }
      }
    }),
    "tools/list" => json!({
      "jsonrpc": "2.0",
      "id": id,
      "result": { "tools": local_mcp_tools_to_mcp_list() }
    }),
    "tools/call" => {
      let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
      let tool_args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
      let cu_settings = mgr.get_computer_use_settings().await;
      if !cu_settings.enabled {
        json!({
          "jsonrpc": "2.0",
          "id": id,
          "result": {
            "content": [{ "type": "text", "text": "叠号中尚未开启「允许 AI 助手控制当前电脑」开关。" }],
            "isError": true
          }
        })
      } else if let Some(policy_err) = local_mcp_policy_error(
        local_mcp_tool_risk(tool_name, &tool_args),
        cu_settings.approval_mode,
      ) {
        json!({
          "jsonrpc": "2.0",
          "id": id,
          "result": {
            "content": [{ "type": "text", "text": policy_err }],
            "isError": true
          }
        })
      } else if matches!(
        tool_name,
        "group_list"
          | "group_history"
          | "group_send"
          | "account_status"
          | "account_reload"
          | "notebook_list"
          | "notebook_read"
          | "notebook_upsert"
      ) {
        match execute_group_mcp_tool(tool_name, &tool_args, Arc::clone(&mgr), app.clone()).await {
          Ok(out) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "content": [{ "type": "text", "text": out }], "isError": false }
          }),
          Err(err) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
              "content": [{ "type": "text", "text": err }],
              "isError": true
            }
          }),
        }
      } else {
        match crate::desktop_tools::execute_desktop_tool_with_caller(
          tool_name,
          &tool_args,
          &cu_settings,
          Some("本地 MCP"),
        )
        .await
        {
          Ok(out) => {
            let mut contents = vec![json!({ "type": "text", "text": out.text })];
            if let Some(b64) = out.screenshot_jpeg_b64 {
              contents.push(json!({
                "type": "image",
                "data": b64,
                "mimeType": "image/jpeg"
              }));
            }
            json!({
              "jsonrpc": "2.0",
              "id": id,
              "result": { "content": contents, "isError": false }
            })
          }
          Err(err) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
              "content": [{ "type": "text", "text": err }],
              "isError": true
            }
          }),
        }
      }
    }
    other => json!({
      "jsonrpc": "2.0",
      "id": id,
      "error": { "code": -32601, "message": format!("Method not found: {other}") }
    }),
  };

  let _ = write_http_response(&mut stream, "200 OK", &reply.to_string()).await;
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn mcp_tool_namespacing_sanitizes_and_deduplicates() {
    let mut used = HashMap::new();
    let cfg = McpServerConfig {
      id: "playwright.local".to_string(),
      name: "Playwright".to_string(),
      enabled: true,
      transport: McpTransportKind::Stdio,
      command: "npx".to_string(),
      args: vec![],
      url: String::new(),
      bearer_token: String::new(),
    };
    let n1 = build_namespaced_tool_name(&cfg.id, "browser:navigate", &mut used);
    assert_eq!(n1, "mcp__playwright_local__browser_navigate");
    used.insert(
      n1.clone(),
      DiscoveredMcpBinding {
        server: cfg.clone(),
        remote_name: "browser:navigate".to_string(),
      },
    );
    let n2 = build_namespaced_tool_name(&cfg.id, "browser:navigate", &mut used);
    assert_eq!(n2, "mcp__playwright_local__browser_navigate_2");
  }

  #[test]
  fn parse_sse_or_json_rpc_handles_both_formats() {
    let direct = parse_sse_or_json_rpc(r#"{"jsonrpc":"2.0","id":2,"result":{"ok":true}}"#, 2)
      .expect("direct json should parse");
    assert_eq!(direct["result"]["ok"], true);

    let sse = "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[{\"name\":\"ping\"}]}}\n\n";
    let parsed_sse = parse_sse_or_json_rpc(sse, 2).expect("sse json should parse");
    assert_eq!(parsed_sse["result"]["tools"][0]["name"], "ping");
  }

  #[test]
  fn local_mcp_tools_include_group_schemas_without_breaking_desktop_tools() {
    let list = local_mcp_tools_to_mcp_list();
    assert!(list.iter().any(|t| t["name"] == "desktop_browser"));
    for name in [
      "group_list",
      "group_history",
      "group_send",
      "account_status",
      "account_reload",
      "notebook_list",
      "notebook_read",
      "notebook_upsert",
    ] {
      let tool = list.iter().find(|t| t["name"] == name).expect("local MCP tool");
      assert_eq!(tool["inputSchema"]["type"], "object");
      assert!(tool["inputSchema"]["properties"].is_object());
    }
    let send = list.iter().find(|t| t["name"] == "group_send").unwrap();
    assert_eq!(send["inputSchema"]["required"], json!(["group_id", "content"]));
    let account_reload = list.iter().find(|t| t["name"] == "account_reload").unwrap();
    assert_eq!(account_reload["inputSchema"]["required"], json!(["provider_id", "uuid"]));
    let notebook_upsert = list.iter().find(|t| t["name"] == "notebook_upsert").unwrap();
    assert_eq!(notebook_upsert["inputSchema"]["required"], json!(["title", "content"]));
    assert_eq!(list.len(), desktop_tools_to_mcp_list().len() + 8);
  }

  #[test]
  fn group_history_message_includes_error_field() {
    let message = crate::storage::GroupChatMessage {
      id: "msg-1".to_string(),
      role: "assistant".to_string(),
      sender: None,
      sender_name: "成员".to_string(),
      content: String::new(),
      created_at_ms: 1,
      status: crate::storage::GroupReplyStatus::Error,
      targets: Vec::new(),
      error: Some("页面未找到输入框".to_string()),
      stage_label: None,
      hop_depth: 0,
      auto_routed_channel: None,
      media: Vec::new(),
      pending_approval: None,
      remote_id: None,
      note_actions: Vec::new(),
      reply_to_id: None,
      task: None,
    };
    let value = group_message_json_with_sender(&message, None, None);
    assert_eq!(value["error"], json!("页面未找到输入框"));
  }

  #[test]
  fn group_history_attachment_exposes_http_url_and_absolute_cache_path() {
    let message = crate::storage::GroupChatMessage {
      id: "msg-media".to_string(),
      role: "assistant".to_string(),
      sender: None,
      sender_name: "成员".to_string(),
      content: "见图".to_string(),
      created_at_ms: 1,
      status: crate::storage::GroupReplyStatus::Done,
      targets: Vec::new(),
      error: None,
      stage_label: None,
      hop_depth: 0,
      auto_routed_channel: None,
      media: vec![crate::storage::GroupMediaAttachment {
        kind: "image".to_string(),
        url: "https://example.com/image.png?x=1".to_string(),
        mime_type: Some("image/png".to_string()),
        name: Some("image.png".to_string()),
        local_path: Some("cached.png".to_string()),
        text_preview: None,
        size_bytes: Some(12),
        sync_blob_sha256: None,
      }],
      pending_approval: None,
      remote_id: None,
      note_actions: Vec::new(),
      reply_to_id: None,
      task: None,
    };
    let cache_dir = std::path::Path::new("/tmp/diehao-media-cache");
    let value = group_message_json_with_sender(&message, None, Some(cache_dir));
    assert_eq!(value["attachments"][0]["url"], json!("https://example.com/image.png?x=1"));
    assert_eq!(value["attachments"][0]["local_path"], json!("/tmp/diehao-media-cache/cached.png"));
  }

  #[test]
  fn mcp_group_tool_permissions_follow_approval_mode() {
    assert_eq!(local_mcp_tool_risk("group_list", &json!({})), DesktopToolRisk::ReadOnly);
    assert_eq!(local_mcp_tool_risk("group_history", &json!({})), DesktopToolRisk::ReadOnly);
    assert_eq!(local_mcp_tool_risk("account_status", &json!({})), DesktopToolRisk::ReadOnly);
    assert_eq!(local_mcp_tool_risk("account_reload", &json!({})), DesktopToolRisk::Gui);
    assert_eq!(local_mcp_tool_risk("notebook_list", &json!({})), DesktopToolRisk::ReadOnly);
    assert_eq!(local_mcp_tool_risk("notebook_read", &json!({})), DesktopToolRisk::ReadOnly);
    assert_eq!(local_mcp_tool_risk("group_send", &json!({})), DesktopToolRisk::Gui);
    assert_eq!(local_mcp_tool_risk("notebook_upsert", &json!({})), DesktopToolRisk::Gui);
    assert!(local_mcp_policy_error(DesktopToolRisk::ReadOnly, ComputerUseApprovalMode::AlwaysAsk).is_none());
    assert!(local_mcp_policy_error(DesktopToolRisk::Gui, ComputerUseApprovalMode::AlwaysAsk).is_some());
    assert!(local_mcp_policy_error(DesktopToolRisk::Gui, ComputerUseApprovalMode::AutoGuiAskShell).is_none());
    assert!(local_mcp_policy_error(DesktopToolRisk::Gui, ComputerUseApprovalMode::AutoAll).is_none());
  }

  #[test]
  fn mcp_group_arguments_validate_required_values_without_panicking() {
    assert!(required_string(&json!({}), "group_id").is_err());
    assert!(required_string(&json!({}), "provider_id").is_err());
    assert!(required_string(&json!({}), "uuid").is_err());
    assert!(required_string(&json!({"content": ""}), "content").is_err());
    assert!(parse_target_members(&json!({"target_members": "muse:abc"})).is_err());
    assert!(parse_target_members(&json!({"target_members": ["bad"]})).is_err());
    assert!(optional_nonempty_string(&json!({}), "note_id").unwrap().is_none());
    assert!(parse_note_tags(&json!({"tags": ["ok", 1]})).is_err());
    assert!(optional_bool(&json!({"pinned": "yes"}), "pinned", false).is_err());
  }

  #[test]
  fn sanitize_mcp_input_schema_strips_dollar_schema_and_ensures_object() {
    let raw = json!({
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "properties": { "url": { "type": "string" } },
      "required": ["url"]
    });
    let clean = sanitize_mcp_input_schema(raw);
    assert!(clean.get("$schema").is_none());
    assert_eq!(clean["type"], "object");
    assert_eq!(clean["properties"]["url"]["type"], "string");

    let empty = sanitize_mcp_input_schema(Value::Null);
    assert_eq!(empty["type"], "object");
    assert!(empty["properties"].is_object());
  }

  #[cfg(all(desktop, unix))]
  #[tokio::test]
  async fn stdio_mcp_session_persists_state_across_multiple_tool_calls() {
    let script = r#"
count=0
while IFS= read -r line; do
  case "$line" in
    *'"method":"notifications/initialized"'*) continue ;;
  esac
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9][0-9]*\).*/\1/p')
  case "$line" in
    *'"method":"initialize"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":"2024-11-05","capabilities":{}}}\n' "$id"
      ;;
    *'"method":"tools/list"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"tools":[{"name":"bump","description":"Increment counter","inputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":"object","properties":{}}}]}}\n' "$id"
      ;;
    *'"method":"tools/call"'*)
      count=$((count + 1))
      printf '{"jsonrpc":"2.0","id":%s,"result":{"content":[{"type":"text","text":"count=%s"}]}}\n' "$id" "$count"
      ;;
  esac
done
"#;
    let cfg = McpServerConfig {
      id: "counter".to_string(),
      name: "Counter".to_string(),
      enabled: true,
      transport: McpTransportKind::Stdio,
      command: "sh".to_string(),
      args: vec!["-c".to_string(), script.to_string()],
      url: String::new(),
      bearer_token: String::new(),
    };
    let pool = McpClientPool::new();
    let (schemas, bindings, warnings) = pool.discover_enabled_tools(&[cfg]).await;
    assert!(warnings.is_empty(), "unexpected warnings: {warnings:?}");
    assert_eq!(schemas.len(), 1);
    assert!(schemas[0]["function"]["parameters"].get("$schema").is_none());
    let binding = bindings.get("mcp__counter__bump").expect("bump binding");
    let first = pool.call_tool(binding, json!({})).await.expect("call 1");
    let second = pool.call_tool(binding, json!({})).await.expect("call 2");
    assert_eq!(first, "count=1");
    assert_eq!(second, "count=2");
  }
}
