# I have no idea — multiplayer relay на Render

## Вариант 1: Blueprint (render.yaml)
1. Залей эту папку `Server/` в GitHub/GitLab.
2. В Render: **New → Blueprint**, выбери репозиторий — `render.yaml` подхватится автоматически.
3. После деплоя открой вкладку **Logs** — должна быть строка `Multiplayer relay listening on 0.0.0.0:<port>`.

## Вариант 2: Вручную (Web Service)
- **Runtime:** Node
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Health Check Path:** `/health`
- **Environment:** `NODE_VERSION = 20`, `HOST = 0.0.0.0`
- `PORT` Render задаёт сам — код его использует.

## Подключение из Unity
Render даёт адрес вида:
```
https://i-have-no-idea-multiplayer.onrender.com
```
 WebSocket-адрес для клиента:
```
wss://i-have-no-idea-multiplayer.onrender.com/?room=prototype1&name=Player
```

## Важно
- На бесплатном плане Render засыпает сервис после ~15 минут без запросов — первый коннект может занять 30–60 секунд. `/health` помогает, но не полностью убирает засыпание.
- Используй `wss://` (не `ws://`), потому что Render работает по HTTPS.
- Проверка сервера в браузере: `https://<service>.onrender.com/health` → `{"ok":true,...}`.
