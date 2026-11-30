# Umai CRM — ASR Engine MVP

Демонстрационный стенд модуля распознавания смешанной казахско-русской речи для Umai CRM
(тендер Astana Hub): транскрибация, диаризация, нормализация чисел и извлечение 7 полей CRM
с цитатой-подтверждением (quote grounding).

```
frontend/   статический стенд (HTML + Tailwind CDN + Vanilla JS) — деплой на Vercel
backend/    FastAPI-контракт API + Dockerfile + скрипт бенчмарка
```

> **Что реальное, а что нет.**
> * `backend/benchmark/run_eval.py` — **реальный** воспроизводимый бенчмарк (faster-whisper large-v3 на GPU, Silero VAD,
>   Google FLEURS, jiwer). Он создаёт `metrics_report.json`, аудиообразцы и их транскрипции для стенда.
> * Пока скрипт не запускался, стенд показывает **демо-пресеты** и метрики с пометкой «демо»; как только в
>   `frontend/data/` и `frontend/assets/audio/` появляются файлы, стенд сам переключается на реальные данные.
> * API в `backend/main.py` по-прежнему **mock** (возвращает пресеты): подключение боевого пайплайна к API — отдельный этап.
> * Реальные образцы содержат только ASR: диаризация, нормализация чисел (ITN) и извлечение полей CRM в них не выполнялись.

## Фронтенд

Над вкладками результатов находится аудиоплеер (Play/Pause, перемотка, частота `16 kHz`/`8 kHz`, скачивание файла).
Он проигрывает реальный образец выбранного сценария, а в Live GPU Mode — загруженный вами файл.

Режимы работы:

| Режим | Что делает |
|---|---|
| **Offline Preset Mode** (по умолчанию) | Спиннер 1.5 с и отрисовка одного из 3 пресетов из `frontend/js/app.js`. Бэкенд не нужен. |
| **Live GPU Mode** | Реальный `POST {URL}/v1/transcribe` (multipart: `file`, `direction`, `vocabulary`). Кнопка «Проверить» дергает `GET /health`. |

Пресеты: (1) голосовое WhatsApp, смешанная речь KK + RU; (2) звонок 8 кГц с диаризацией и 7 полями CRM;
(3) тишина / гудки АТС — `no_speech: true`, защита от галлюцинаций.

Если есть реальные данные, в панели Offline-режима появляется переключатель **«Реальный прогон / Демо-пресет»**:
«Реальный прогон» (по умолчанию) подставляет сегменты из `frontend/data/real_samples.json` и аудио из
`frontend/assets/audio/`; «Демо-пресет» возвращает исходные ответы с полями CRM и цитатами. Вкладка «Метрики Benchmarks»
читает `frontend/data/metrics_report.json`, показывает бейдж «Замер на GPU: …», статусы целей ТЗ (считаются по реальным
значениям) и сравнение **Baseline vs. Наш каскад**.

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

Docker-образ содержит только лёгкий mock-API (`requirements-api.txt`). Бенчмарк (torch/CUDA) запускается на хосте с GPU.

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

## Реальный бенчмарк на RTX 4060 (ТЗ, п. 8.1)

Скрипт `backend/benchmark/run_eval.py`:

* стримит по 15 записей Google FLEURS `kk_kz` и `ru_ru` (`streaming=True`, архивы не скачиваются), половину из них
  деградирует до телефонного канала (ресэмплинг 8 кГц + полосовой Баттерворт 300–3400 Гц, обратно в 16 кГц);
* синтезирует 20 записей без речи: тишина с белым шумом −45 dBFS и гудки АТС 425 Гц с паузами;
* прогоняет все 50 записей через **Baseline** (чистый faster-whisper large-v3) и **Our Pipeline** (Silero VAD +
  языковая маска: язык выбирается только из `kk`/`ru`);
* считает через `jiwer` WER/CER (нижний регистр, без пунктуации), долю галлюцинаций на записях без речи и p95 latency;
* экспортирует `backend/benchmark/metrics_report.json`, копию `frontend/data/metrics_report.json`,
  `frontend/data/real_samples.json` и аудио `frontend/assets/audio/sample_{1_kk,2_8khz,3_beeps}.wav`.

**Защита видеокарты.** `faster-whisper` в режиме `device="cuda"`, `compute_type="int8_float16"` (~2.6 ГБ), без CUDA —
CPU/`int8`; строго `batch_size=1`; после каждого прогона `gc.collect()` и `torch.cuda.empty_cache()`.
`check_gpu_safety()` перед каждым шагом проверяет, что занято < 7.0 ГБ VRAM и температура ≤ 83 °C
(`torch.cuda.mem_get_info()` + `nvidia-smi`); при превышении прогон прерывается, модель выгружается, код выхода 3,
отчёт не пишется. Если VRAM измерить невозможно, скрипт тоже останавливается.

### Подготовка окружения

```bash
cd backend
python -m venv .venv && . .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu124   # CUDA-сборка (на Windows pip по умолчанию ставит CPU)
pip install -r requirements.txt
```

`faster-whisper` (CTranslate2 ≥ 4.5) требует CUDA 12 и cuDNN 9 (на Linux: `pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12==9.*"`).
Если CUDA недоступна, скрипт сам перейдёт на CPU/int8 (в отчёте это будет явно указано, а прогон станет медленным).

### Запуск

```bash
python benchmark/run_eval.py                                              # полный прогон: 30 речевых + 20 без речи
python benchmark/run_eval.py --model tiny --cpu --per-lang 3 --nospeech 4   # быстрый смоук-тест, без GPU
```

Первый запуск скачивает модель large-v3 (~3 ГБ) и стримит FLEURS (около минуты на старте).

### Ограничения методики

Выборка небольшая: 20 записей без речи дают разрешение доли галлюцинаций 5 п.п. (1 файл = 5%), поэтому цель
«< 1%» достигается только при 0/20. Языковая маска выбирается на запись целиком — code-switching внутри одной записи не
оценивается; записи без речи синтетические; DER и извлечение CRM не измеряются; числа не нормализуются (ITN).
Эти ограничения записываются в отчёт и показываются в стенде.
