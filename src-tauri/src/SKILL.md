---
name: roster
description: 用户说记到册、同步到 Roster、加入册或要求用册记录今天要做的事时，将口述或文字待办提交到本机册。
---
<!-- roster-managed -->
只处理用户明确要求同步的内容。将口述拆成独立任务，依次保留人名、日期、时间和标签，忽略撤回的事项。未写日期默认今天，时间写作 15:00。一次调用 roster_add，或用以下命令把示例替换成单行 JSON 数组。禁止将任务拼进 shell 命令。不要修改 vault.json。

```sh
"$HOME/.local/share/roster/roster" --roster-add <<'ROSTER_JSON'
["核对报价","15:00 开会"]
ROSTER_JSON
```

按实际返回值汇报，已排队时提醒打开册接收。
