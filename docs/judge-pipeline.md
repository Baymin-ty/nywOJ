# 统一评测流水线

当前 worker 只有一条评测路径：把题目的 `judgeProfile` 解释成编译、运行、管道和裁决步骤。数据库里还没有存 `judgeProfile` 的旧题，会在运行时由 `problem.type` 派生等价 preset，然后同样进入 profile 解释器。

## 1. 数据模型

`problem.judgeProfile` 存储 JSON profile。`problem.type` 仍保留，用于列表展示、导入导出和旧数据派生 preset；运行行为以 profile 为准。

`submissionFile` 存多文件提交的附加文件。主 source 槽仍镜像到 `submission.code` / `submission.lang`，保证列表、详情和重测查询不用跨表才能展示主代码。

出题人资产存放：

- `data/{pid}/checker.cpp`
- `data/{pid}/assets/<name>`

`checker.cpp` 保持顶层路径，其余资产进 `assets/`。文件名只允许安全字符，禁止绝对路径、`..` 和目录分隔符。

## 2. Profile Schema

```jsonc
{
  "version": 1,
  "preset": "traditional",
  "submit": {
    "mode": "code",
    "files": [
      { "label": "你的代码", "kind": "source", "maxKB": 100 }
    ]
  },
  "assets": [
    { "name": "checker.cpp", "role": "checker", "lang": "C++" }
  ],
  "compile": [
    { "id": "main", "command": "auto" }
  ],
  "run": {
    "perCase": [
      {
        "id": "run",
        "kind": "exec",
        "exec": "main",
        "args": [],
        "stdin": { "from": "case.input" },
        "limits": { "time": "problem", "mem": "problem" },
        "capture": ["stdout", "stderr"]
      },
      {
        "id": "check",
        "kind": "check",
        "checker": "default",
        "args": ["case.input", "step:run.stdout", "case.answer"]
      }
    ]
  }
}
```

## 3. 多语言编译（`server/api/judge/compilePlan.js`）

一个编译步骤的 `command` / `inputs` / `artifacts` / `runArgs` 都可以写成**一个值**（所有语言共用），或者写成**按语言映射**：

```jsonc
{
  "id": "prog",
  "command": {
    "C++":     ["g++", "-O2", "-std=c++14", "grader.cpp", "-o", "{output}"],
    "Python3": ["python3", "-m", "py_compile", "grader.py"],
    "*":       "auto"        // 可选兜底：其他语言按自己的默认方式编译主代码
  },
  "inputs":    { "C++": ["grader.cpp", "problem.h", "submit.main"], "Python3": ["grader.py", "submit.main"] },
  "artifacts": { "Python3": ["grader.py", "{source}"] },   // 默认 = [id]
  "runArgs":   { "Python3": ["python3", "grader.py"] }     // 默认 = [artifacts[0]]
}
```

- **`command: "auto"`** = 按内置语言表（`server/api/judge/languages.js`）编译选手主代码。产物只有一件，也只有它进运行沙箱：C/C++ 是可执行文件 `main`，**Python 是字节码 `main.pyc`**（`python3 -m compileall -b -q main.py`，运行 `python3 main.pyc`）。选手的源文件不会出现在运行阶段的沙箱里——否则程序能读自己的源码，Quine 一类的题直接作弊。
- **`submit.main`**（写在 `inputs` 里）= 选手主代码。真实文件名随语言而定，出题人不需要知道它叫什么。
- **`{source}`** = 同一个文件名，可写在 argv 里；**`{output}`** = 该步骤的产物名（即 `id`）。
- 主代码槽的 `name` 也可以按语言配置：`{"C++": "solution.h", "Python3": "solution.py"}`。留空 = 用该语言的默认名（`main.cpp` / `main.py` / `main.c`）。附加文件槽的名字是 `submissionFile` 的主键，必须是固定字符串。
- `artifacts` 是编译后要保留的文件（解释型语言要把 grader 和选手源码一起带到运行阶段），`runArgs` 是运行产物的命令行。
- **语言准入**：解析不出 `command`（或 `inputs`）的语言 = 本题不支持该语言。`submit` / `submitMulti` / 比赛提交 / IDE 运行都会直接拒绝并提示可用语言；题目页的语言下拉、`getProblemInfo.judgeLang` 也按这个集合收窄。完全不写按语言映射的 profile 支持所有语言（老配置行为不变）。
- 缓存：按语言分支的步骤缓存槽是 `id@语言`，缓存哈希包含替换后的命令，所以两种语言不会互相顶掉产物。

### 例：同时收 C++ 和 Python 的函数题

1. 「选手提交什么」里点「按语言分别命名」，填 `C++ = solution.h`、`Python3 = solution.py`。
2. 资产里放 `grader.cpp`（`#include "solution.h"`）、`problem.h`、`grader.py`（`import solution`）。
3. 编译步骤先切成「仅 C++」并写好 g++ 命令，输入勾上 `grader.cpp`、`problem.h`、「选手主代码」。
4. 点「+ 语言分支 → Python3」，把命令改成 `python3 -m py_compile grader.py`，输入改成 `grader.py` + 「选手主代码」。
5. 展开「高级」，Python3 分支的产物填 `grader.py` 和 `{source}`（解释型语言运行时要带上源码），运行命令填 `python3 grader.py`。

存出来就是本节开头那份 JSON。编译区顶部会实时显示「本题可提交的语言」，数据体检还会提醒题目允许但没配编译命令的语言。

## 4. 编译期限额（抗编译炸弹）

编译和运行的限额分开（都在 `server/api/judge/languages.js`）：

| 项 | 值 | 说明 |
|---|---|---|
| CPU / 墙钟 | 10s / 20s | `COMPILE_LIMITS` |
| 内存 / 栈 | 512MB | `COMPILE_LIMITS` |
| gcc/g++ 错误条数 | `-fmax-errors=3` | `GCC_GUARD`，默认不限条数，一个坏模板能刷几万条 |
| 编译诊断输出 | 256KB | `COMPILE_OUTPUT_MAX`，运行期仍是 64MB |
| 存进 `compileResult` | 32KB | `COMPILE_RESULT_MAX` |

诊断超过 256KB 时沙箱截断并把 status 置为 `Output Limit Exceeded`；编译步骤把它和非零退出码一样当 CE 处理（`compileFailed()`），并在信息末尾附一行「编译输出超出上限，已截断」。**注意 warning 洪水的退出码是 0**，只看 exitCode 会把它当成编译成功。

选手代码、checker/interactor/grader、hack 的目标程序、IDE 运行、AI 出题自检走的是同一套限额。

## 5. Step Types

- `exec`: 运行一个编译产物，输入来自 `case.input`、资产、字面量、提交答案或前置步骤输出。
- `check`: 使用 `default`、`asset:<name>` 或某个 compile 产物作为 checker。testlib checker 按 `inf usr ans` 参数约定运行。
- `pipeGroup`: 同时运行多个成员，用 `pipes` 连接 fd，覆盖交互题和通信题。`verdictFrom` 指定裁决成员，`chargeTimeTo` 指定时间/内存归属成员。

## 6. Sandbox Mapping

后端统一通过 `server/api/judge/sandbox.js` 调用 Rust sandbox：

```jsonc
{
  "commands": [
    {
      "command": ["main"],
      "env": ["PATH=/usr/bin:/bin", "HOME=/tmp"],
      "stdio": [
        { "content": "input" },
        { "name": "stdout", "max": 67108864 },
        { "name": "stderr", "max": 67108864 }
      ],
      "limits": {
        "cpuMs": 1000,
        "wallMs": 2000,
        "memoryMB": 256,
        "stackMB": 256,
        "processes": 50
      },
      "inputFiles": {
        "main": { "cachedFile": "..." }
      },
      "outputFiles": ["stdout", "stderr"],
      "cachedOutputs": []
    }
  ],
  "pipes": [
    { "from": { "command": 0, "fd": 1 }, "to": { "command": 1, "fd": 0 } }
  ]
}
```

返回值使用 `exitCode`、`cpuTimeMs`、`memoryKb`、`wallTimeMs`、`outputFiles`、`cachedFiles`。

## 7. Presets

| preset | submit | compile | per-case flow |
|---|---|---|---|
| `traditional` | source | auto main | exec main -> default check |
| `spj` | source | auto main | exec main -> `asset:checker.cpp` |
| `answer` | answer files | none | default check |
| `answer-spj` | answer files | none | `asset:checker.cpp` |
| `function` | source header | grader + submit file（起始只有 C++ 分支） | exec product -> check |
| `interactive` | source | main + interactor | pipeGroup user/judge |
| `communication` | source | manager + sides（起始只有 C++ 分支） | pipeGroup multi-fd |

`function` / `communication` 的编译命令要和选手代码一起编译，所以起始配置只给 C++ 开分支：设计器里「+ 语言分支」补一条别的语言（并提供对应的 grader），该语言才会出现在提交页。其余预设不限制语言。

## 8. Error Classes

- Sandbox/backend/network faults become `System Error`.
- Missing data, invalid profile, checker compile failure, checker FAIL/crash and malformed assets become `Judgement Failed`.
- User compile failures become `Compilation Error`.
- User runtime statuses map through sandbox status strings: `Accepted`、`Wrong Answer`、`Time Limit Exceeded`、`Memory Limit Exceeded`、`Output Limit Exceeded`、`Nonzero Exit Status` 等。

## 9. Code Map

| file | responsibility |
|---|---|
| `server/api/problem/judgeProfile.js` | presets, profile validation, asset APIs, profile health, judge summary |
| `server/api/judge/worker.js` | profile interpreter, compile/run/check/pipeGroup execution, aggregation |
| `server/api/judge/core.js` | submit, submitMulti, submitAnswer, queue and result APIs |
| `server/api/judge/languages.js` | language compile/run commands and stdio helpers |
| `server/api/judge/compilePlan.js` | per-language resolution of compile steps + language admission |
| `server/api/judge/sandbox.js` | Rust sandbox HTTP/WebSocket client |
| `server/api/judge/checkerCache.js` | SPJ checker cached-output metadata |
| `server/db/migrate_profiles.js` | idempotent profile backfill for type-only rows |
| `server/db/audit_profiles.js` | read-only profile and asset health audit |
| `web/src/components/problem/judge/` | visual profile editor |

## 10. Verification

```bash
node -c server/api/judge/worker.js
node -c server/api/problem/judgeProfile.js
node test/logic/compile_plan.test.js   # 多语言编译配置（纯逻辑，无需沙箱）
curl -fsS http://127.0.0.1:5050/api/version
SANDBOX_URL=http://127.0.0.1:5050 sandbox/scripts/spj-smoke.mjs
SANDBOX_URL=http://127.0.0.1:5050 sandbox/scripts/pipe-smoke.mjs
SANDBOX_URL=http://127.0.0.1:5050 sandbox/scripts/security-smoke.mjs
SANDBOX_WS_URL=ws://127.0.0.1:5050/api/stream sandbox/scripts/stream-smoke.mjs
```
