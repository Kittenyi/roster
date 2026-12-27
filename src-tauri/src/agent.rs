use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, BufRead, Read},
    path::PathBuf,
};

fn home() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or("找不到用户主目录".into())
}
fn submit(input: &Value) -> Result<String, String> {
    let tasks = input.as_array().ok_or("需要任务数组")?;
    if !(1..=50).contains(&tasks.len())
        || tasks.iter().any(|x| {
            let t = x.as_str().unwrap_or("");
            t.trim().is_empty() || t.contains(['\n', '\r']) || t.chars().count() > 500
        })
    {
        return Err("请提交 1–50 条单行待办，每条最多 500 字".into());
    }
    let day = chrono::Local::now().format("%F").to_string();
    let batch = json!({"day":day,"tasks":tasks});
    let key = format!("{:x}", Sha256::digest(batch.to_string().as_bytes()));
    let base = home()?.join("Library/Application Support/one.royi.roster");
    let dir = base.join("agent-inbox");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{key}.json"));
    if path.exists() {
        return Ok("同批任务已排队".into());
    }
    if fs::read_to_string(base.join("vault.json"))
        .unwrap_or_default()
        .contains(&format!("\"agent-{key}-0\""))
    {
        return Ok("同批任务已接收".into());
    }
    let tmp = dir.join(format!("{key}.{}.tmp", std::process::id()));
    fs::write(&tmp, batch.to_string())
        .and_then(|_| fs::rename(tmp, path))
        .map_err(|e| e.to_string())?;
    Ok(format!("已排队 {} 条，请保持册运行以接收", tasks.len()))
}

fn handle(req: Value) -> Option<Value> {
    let id = req.get("id")?;
    let p = &req["params"];
    let result = match req["method"].as_str()? {
        "initialize" => {
            json!({"protocolVersion":p["protocolVersion"],"capabilities":{"tools":{}},"serverInfo":{"name":"roster","version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => {
            json!({"tools":[{"name":"roster_add","description":"仅在用户明确要求时批量写入本机册，默认今天","inputSchema":{"type":"object","properties":{"tasks":{"type":"array","items":{"type":"string"}}},"required":["tasks"]}}]})
        }
        "tools/call" if p["name"] == "roster_add" => {
            let r = submit(&p["arguments"]["tasks"]);
            json!({"isError":r.is_err(),"content":[{"type":"text","text":r.unwrap_or_else(|e|e)}]})
        }
        _ => {
            return Some(
                json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Unknown method"}}),
            )
        }
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}
pub fn cli() -> bool {
    match std::env::args().nth(1).as_deref() {
        Some("--roster-add") => {
            let result = serde_json::from_reader(io::stdin().take(150000))
                .map_err(|e| e.to_string())
                .and_then(|v| submit(&v));
            match result {
                Ok(msg) => println!("{msg}"),
                Err(e) => {
                    eprintln!("{e}");
                    std::process::exit(1)
                }
            }
        }
        Some("--roster-mcp") => {
            for line in io::stdin().lock().lines().map_while(Result::ok) {
                if let Some(reply) = serde_json::from_str(&line).ok().and_then(handle) {
                    println!("{reply}")
                }
            }
        }
        _ => return false,
    }
    true
}

#[tauri::command]
pub fn install_roster(client: String) -> Result<String, String> {
    let root = home()?;
    let folder = match client.as_str() {
        "Codex" => ".agents",
        "Claude Code" => ".claude",
        "Gemini CLI" => ".gemini",
        "Cursor" => ".cursor",
        "MCP" => "",
        _ => return Err("未知客户端".into()),
    };
    let dir = root.join(".local/share/roster");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let bin = dir.join("roster");
    let tmp = dir.join("roster.new");
    fs::copy(std::env::current_exe().map_err(|e| e.to_string())?, &tmp)
        .and_then(|_| fs::rename(tmp, &bin))
        .map_err(|e| e.to_string())?;
    if folder.is_empty() {
        return Ok(
            json!({"mcpServers":{"roster":{"command":bin,"args":["--roster-mcp"]}}}).to_string(),
        );
    }
    let skill = root.join(folder).join("skills/roster");
    fs::create_dir_all(&skill).map_err(|e| e.to_string())?;
    let file = skill.join("SKILL.md");
    if file.exists() {
        let previous = fs::read_to_string(&file).map_err(|e| e.to_string())?;
        if !previous.contains("<!-- roster-managed -->")
            && !previous.contains("RosterSync/capture.py")
        {
            return Err("此处已有自定义 roster 技能，已保留。".into());
        }
    }
    fs::write(file, include_str!("SKILL.md")).map_err(|e| e.to_string())?;
    Ok(format!("{client} 已安装，请重启客户端或新建对话"))
}
