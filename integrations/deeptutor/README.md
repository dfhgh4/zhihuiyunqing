# DeepTutor 接入补丁

主应用通过 SSO 票据把用户交给 DeepTutor，DeepTutor 保持独立部署。

## 0. Windows 源码安装（本机联调用）

```powershell
cd E:\kecheng\DeepTutor
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements/modules/server.txt
.\.venv\Scripts\python.exe -m pip install python-dateutil
.\.venv\Scripts\python.exe -m pip install -e . --no-deps
.\.venv\Scripts\deeptutor.exe init --non-interactive
```

只做 SSO 联调时，可停用不需要且依赖未安装的模块：

```powershell
$mods = @('audio-overview','books','co-writer','knowledge','mastery','parsing','partners','providers','questions','reading','renderer-manim','research','video-lesson','calendar')
foreach ($m in $mods) { deeptutor module disable $m }
```

启动后端与 Web：

```powershell
# 后端
$env:K12_SSO_SECRET='<与主应用相同>'
$env:K12_SSO_REDIRECT_ORIGINS='http://127.0.0.1:3020'
.\.venv\Scripts\deeptutor.exe serve --port 8010

# Web（另一个终端）
cd web
npm ci --legacy-peer-deps
$env:PORT='3020'; $env:BACKEND_PORT='8010'
$env:NEXT_PUBLIC_API_BASE='http://127.0.0.1:8010'
npm run dev -- -p 3020
```

> 完整功能需要安装 `requirements/full.txt` 并启用相应模块；上述精简模式仅用于 SSO 联调。

## 1. 复制 SSO 路由

把本目录的 `sso.py` 复制到 DeepTutor：

```text
deeptutor/api/routers/sso.py
```

## 2. 注册路由

在 `deeptutor/api/main.py` 中，`mount_module_routes(app, _router_loader)` 之后加入：

```python
# K12 main-app SSO: public endpoint that verifies a short-lived ticket.
from deeptutor.api.routers.sso import router as sso_router  # noqa: E402

app.include_router(sso_router, prefix="/api/auth", tags=["auth"])
```

## 3. 开启鉴权

在 `data/user/settings/auth.json` 中设置：

```json
{ "enabled": true, "cookie_secure": false }
```

生产环境使用 HTTPS 时把 `cookie_secure` 设为 `true`。

## 4. 环境变量

```env
K12_SSO_SECRET=<与主应用 DEEPTUTOR_SSO_SECRET 相同>
K12_SSO_REDIRECT_ORIGINS=http://127.0.0.1:3020
K12_SSO_ADMIN_EMAILS=
CORS_ORIGINS=http://127.0.0.1:3020
```

启动（避开主应用 3000 端口）：

```bash
deeptutor serve --port 8010
# Web 前端使用 3020 端口，具体以 DeepTutor 的 dev 脚本为准
```

## 5. 验证

1. 主应用登录后访问 `/api/deeptutor/sso`，应 302 到：
   `http://127.0.0.1:8010/api/auth/sso?ticket=...&redirect=http://127.0.0.1:3020`
2. DeepTutor 校验票据后应设置 `dt_token` Cookie 并回跳 Web 首页。
3. 重复使用同一票据应返回 401（`exp` 60 秒）。

## 6. 说明

- 该补丁只做身份交换；课程、题库、掌握度同步尚未接入，见 `docs/DEEPTUTOR-INTEGRATION.md` Phase 2–4。
- DeepTutor 升级后需重新应用本补丁。
- 如需在 iframe 内嵌，需 HTTPS + `SameSite=None; Secure`，并确认反向代理保留 `Host`。
