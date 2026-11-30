# Umai CRM — ASR Engine MVP

Демонстрационный стенд модуля распознавания смешанной казахско-русской речи для Umai CRM
(тендер Astana Hub): транскрибация, диаризация, нормализация чисел и извлечение 7 полей CRM
с цитатой-подтверждением (quote grounding).

```
frontend/   статический стенд (HTML + Tailwind CDN + Vanilla JS) — деплой на Vercel
backend/    FastAPI-контракт API + Dockerfile + скрипт бенчмарка
```

> **Важно.** Это MVP-стенд: инференс имитируется. Offline Preset Mode показывает три
> захардкоженных ответа, `POST /v1/transcribe` возвращает те же пресеты, а
> `run_eval.py` выводит опорные значения и помечает отчёт `"simulated": true`.
> Реальные метрики появятся после подключения боевого пайплайна (Whisper large-v3 + VAD + диаризация).

## Фронтенд

Режимы работы:

| Режим | Что делает |
|---|---|
| **Offline Preset Mode** (по умолчанию) | Спиннер 1.5 с и отрисовка одного из 3 пресетов из `frontend/js/app.js`. Бэкенд не нужен. |
| **Live GPU Mode** | Реальный `POST {URL}/v1/transcribe` (multipart: `file`, `direction`, `vocabulary`). Кнопка «Проверить» дергает `GET /health`. |

Пресеты: (1) голосовое WhatsApp, смешанная речь KK + RU; (2) звонок 8 кГц с диаризацией и 7 полями CRM;
(3) тишина / гудки АТС — `no_speech: true`, защита от галлюцинаций.

Локальный запуск:

```bash
cd frontend && python3 -m http.server 8080   # http://localhost:8080
```

### Деплой на Vercel

В проекте Vercel укажите **Root Directory = `frontend`** (сборка не нужна). Если импортируете корень
репозитория, сработает корневой `vercel.json` (`outputDirectory: frontend`).

```bash
npx vercel --cwd frontend --prod
```

## Бэкенд

```bash
cd backend
docker build -t umai-asr-mvp .
docker run --rm -p 8000:8000 umai-asr-mvp        # http://localhost:8000/docs
```

Без Docker:

```bash
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

Переменные окружения: `COMPUTE_TYPE` (по умолчанию `int8_float16`), `MAX_UPLOAD_MB` (25),
`SIMULATED_LATENCY_SEC` (2).

### API

| Метод | Путь | Описание |
|---|---|---|
| `POST` | `/v1/transcribe` | Синхронно: `file` (.ogg/.mp3/.wav), `direction` (`incoming`/`outgoing`), `vocabulary` («ЕНТ, НИШ»). Ответ через ~2 с. `?preset=1..3` — детерминированный пресет, иначе случайный. |
| `POST` | `/v1/jobs` | Асинхронно: `202 Accepted` + `job_id`, заголовок `Location`. |
| `GET` | `/v1/jobs/{id}` | `queued` → `processing` → `completed` с результатом. |
| `GET` | `/health` | Liveness / readiness. |
| `GET` | `/metrics` | Prometheus text; `?format=json` — JSON. |

```bash
curl -X POST "http://localhost:8000/v1/transcribe?preset=2" \
  -F file=@call.wav -F direction=incoming -F "vocabulary=ЕНТ, НИШ"
```

Схема ответа (`JobResponse`): `segments[]` (`speaker`, `start`, `end`, `lang`, `text` — нормализованный,
`text_raw` — сырой), `entities` (7 полей `{value, evidence, start}`), `no_speech`, `message`, `meta`.

### Live GPU Mode через Cloudflare Tunnel

Страница на Vercel открыта по HTTPS, поэтому браузер заблокирует обычный `http://` адрес (mixed content).
Откройте бэкенд через HTTPS-туннель и вставьте выданный URL в стенд:

```bash
cloudflared tunnel --url http://localhost:8000
```

## Бенчмарк (ТЗ, п. 8.1)

```bash
cd backend
python benchmark/run_eval.py            # с анимацией
python benchmark/run_eval.py --fast     # без пауз
```

Скрипт показывает загрузку FLEURS (kk_kz, ru_ru), телефонную деградацию (8 кГц, 300–3400 Гц, μ-law),
прогресс инференса, таблицу WER / CER / Hallucination Rate / p95 Latency и сохраняет `metrics_report.json`.
