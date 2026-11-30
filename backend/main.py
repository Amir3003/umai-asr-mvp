"""
Umai CRM — ASR Engine MVP · FastAPI backend.

Локальный модуль распознавания смешанной казахско-русской речи.
В MVP-стенде инференс имитируется: эндпоинты возвращают один из трёх
демонстрационных ответов (см. presets.py) и контракт, идентичный
боевому GPU-контуру (Whisper large-v3 + VAD + диаризация + извлечение CRM).

Запуск:  uvicorn main:app --host 0.0.0.0 --port 8000
Docs:    http://localhost:8000/docs
"""

from __future__ import annotations

import asyncio
import os
import random
import time
from collections import OrderedDict, deque
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field

import presets

APP_VERSION = "0.9.0-mvp"
COMPUTE_TYPE = os.getenv("COMPUTE_TYPE", "int8_float16")
MODEL_NAME = os.getenv("ASR_MODEL", presets.MODEL_NAME)
MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "25"))
SIMULATED_LATENCY_SEC = float(os.getenv("SIMULATED_LATENCY_SEC", "2"))
ALLOWED_EXTENSIONS = {".ogg", ".mp3", ".wav"}
MAX_JOBS_IN_MEMORY = 1000

Direction = Literal["incoming", "outgoing"]
JobStatus = Literal["queued", "processing", "completed", "failed"]
Lang = Literal["kk", "ru"]


# ---------------------------------------------------------------------------
# Pydantic-модели (контракт OpenAPI 3)
# ---------------------------------------------------------------------------
class Segment(BaseModel):
    """Реплика с диаризацией и языковой меткой."""

    id: int = Field(..., description="Порядковый номер реплики")
    speaker: str = Field(..., description="Роль говорящего: «Администратор» / «Клиент»", examples=["Администратор"])
    start: float = Field(..., ge=0, description="Начало реплики, сек")
    end: float = Field(..., ge=0, description="Конец реплики, сек")
    lang: Lang = Field(..., description="Язык реплики: kk (казахский) или ru (русский)")
    text: str = Field(..., description="Нормализованный текст (ITN: числа, время, суммы цифрами)", examples=["25 000 теңге"])
    text_raw: str = Field(..., description="Сырой транскрипт ASR", examples=["жиырма бес мың теңге"])


class EntityField(BaseModel):
    """Одно поле CRM с привязкой к источнику (quote grounding)."""

    value: Optional[str] = Field(None, description="Извлечённое значение или null, если в разговоре не найдено")
    evidence: Optional[str] = Field(None, description="Дословная цитата из транскрипта, подтверждающая значение")
    start: Optional[float] = Field(None, ge=0, description="Таймкод начала цитаты, сек")


class Entities(BaseModel):
    """7 полей CRM, извлекаемых из разговора."""

    child_name: EntityField = Field(..., description="Имя ребёнка")
    age_grade: EntityField = Field(..., description="Возраст / класс")
    direction: EntityField = Field(..., description="Направление обучения")
    branch: EntityField = Field(..., description="Филиал")
    preferred_time: EntityField = Field(..., description="Удобное время")
    objection: EntityField = Field(..., description="Возражение")
    agreement: EntityField = Field(..., description="Договорённость")


class PipelineStage(BaseModel):
    name: str
    duration_ms: int = Field(..., ge=0)
    skipped: bool = False


class JobMeta(BaseModel):
    model: str = Field(..., examples=["whisper-large-v3"])
    compute_type: str = Field(..., examples=["int8_float16"])
    device: str = Field(..., examples=["cuda:0"])
    sample_rate: int = Field(..., description="Частота дискретизации исходного аудио, Гц")
    audio_duration_sec: float
    processing_time_sec: float
    rtf: float = Field(..., description="Real-time factor: время обработки / длительность аудио")
    vad_speech_ratio: float = Field(..., ge=0, le=1, description="Доля речи по данным VAD")
    source: str = Field(..., description="Тип источника: whatsapp_voice / telephony_8khz / pbx_busy_tone")
    pipeline: list[PipelineStage] = []


class JobResponse(BaseModel):
    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "job_id": "job_9f2c1a7b3d40",
                "status": "completed",
                "direction": "incoming",
                "vocabulary": ["ЕНТ", "НИШ"],
                "created_at": "2026-11-30T12:00:00+00:00",
                "no_speech": False,
                "message": None,
                "segments": [
                    {
                        "id": 1,
                        "speaker": "Администратор",
                        "start": 0.0,
                        "end": 5.2,
                        "lang": "kk",
                        "text": "Абонемент айына 25 000 теңге тұрады.",
                        "text_raw": "Абонемент айына жиырма бес мың теңге тұрады.",
                    }
                ],
                "entities": None,
                "meta": None,
            }
        }
    )

    job_id: str
    status: JobStatus
    direction: Optional[Direction] = None
    vocabulary: list[str] = []
    created_at: str
    no_speech: bool = Field(False, description="true — речь не обнаружена (тишина, гудки АТС, шум)")
    message: Optional[str] = Field(None, description="Пояснение для UI, например при no_speech")
    segments: list[Segment] = []
    entities: Optional[Entities] = None
    meta: Optional[JobMeta] = None


class JobAccepted(BaseModel):
    job_id: str
    status: JobStatus = "queued"
    status_url: str
    created_at: str


class Health(BaseModel):
    status: Literal["ok"] = "ok"
    service: str
    version: str
    model: str
    compute_type: str
    mode: str
    uptime_sec: float


# ---------------------------------------------------------------------------
# Приложение
# ---------------------------------------------------------------------------
app = FastAPI(
    title="Umai CRM — ASR Engine API",
    version=APP_VERSION,
    description=(
        "Локальный модуль распознавания смешанной казахско-русской речи для Umai CRM.\n\n"
        "**MVP-стенд**: инференс имитируется, ответы соответствуют боевому контракту "
        "(транскрибация + диаризация + нормализация + извлечение полей CRM с цитатами)."
    ),
    openapi_tags=[
        {"name": "ASR", "description": "Синхронное распознавание"},
        {"name": "Jobs", "description": "Асинхронные задачи"},
        {"name": "Ops", "description": "Health-check и метрики"},
    ],
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,  # с allow_origins=["*"] credentials запрещены спецификацией CORS
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Location"],
)

STARTED_AT = time.monotonic()
JOBS: "OrderedDict[str, dict]" = OrderedDict()
LATENCIES: deque[float] = deque(maxlen=500)
REQUESTS: dict[tuple[str, str, int], int] = {}
JOB_COUNTERS = {"created": 0, "completed": 0, "no_speech": 0}


@app.middleware("http")
async def count_requests(request: Request, call_next):
    response = await call_next(request)
    route = request.scope.get("route")
    path = getattr(route, "path", "unmatched")  # шаблон пути — без взрыва кардинальности
    key = (request.method, path, response.status_code)
    REQUESTS[key] = REQUESTS.get(key, 0) + 1
    return response


# ---------------------------------------------------------------------------
# Хелперы
# ---------------------------------------------------------------------------
async def _validate_upload(file: UploadFile) -> int:
    """Проверяет расширение и размер, возвращает размер в байтах."""
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail=f"Неподдерживаемый формат «{ext or 'без расширения'}». Допустимо: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )
    limit = MAX_UPLOAD_MB * 1024 * 1024
    size = 0
    while chunk := await file.read(1024 * 1024):
        size += len(chunk)
        if size > limit:
            raise HTTPException(status_code=413, detail=f"Файл больше {MAX_UPLOAD_MB} МБ")
    await file.close()
    if size == 0:
        raise HTTPException(status_code=400, detail="Пустой аудиофайл")
    return size


def _pick_preset(preset: Optional[int]) -> int:
    """Номер пресета 1..3 → индекс; без параметра — случайный."""
    return (preset - 1) if preset else random.randrange(len(presets.PRESETS))


def _record(result: dict, elapsed: float) -> None:
    LATENCIES.append(elapsed)
    JOB_COUNTERS["completed"] += 1
    if result["no_speech"]:
        JOB_COUNTERS["no_speech"] += 1


def _p95(values: deque[float] | list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(round(0.95 * (len(ordered) - 1))))]


# ---------------------------------------------------------------------------
# ASR
# ---------------------------------------------------------------------------
@app.post(
    "/v1/transcribe",
    response_model=JobResponse,
    tags=["ASR"],
    summary="Синхронная транскрибация",
    responses={
        400: {"description": "Пустой файл"},
        413: {"description": "Файл слишком большой"},
        415: {"description": "Неподдерживаемый формат аудио"},
    },
)
async def transcribe(
    file: UploadFile = File(..., description="Аудио: .ogg, .mp3 или .wav"),
    direction: Direction = Form("incoming", description="Направление звонка"),
    vocabulary: str = Form("", description="Словарь центра: «ЕНТ, НИШ» или JSON-массив"),
    preset: Optional[int] = Query(None, ge=1, le=3, description="Детерминированный пресет 1..3 (по умолчанию — случайный)"),
):
    await _validate_upload(file)
    started = time.monotonic()
    JOB_COUNTERS["created"] += 1
    await asyncio.sleep(SIMULATED_LATENCY_SEC)  # имитация GPU-инференса
    result = presets.build_response(
        _pick_preset(preset),
        direction=direction,
        vocabulary=presets.parse_vocabulary(vocabulary),
    )
    _record(result, time.monotonic() - started)
    return result


# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------
@app.post(
    "/v1/jobs",
    response_model=JobAccepted,
    status_code=202,
    tags=["Jobs"],
    summary="Создать асинхронную задачу",
)
async def create_job(
    request: Request,
    response: Response,
    file: UploadFile = File(..., description="Аудио: .ogg, .mp3 или .wav"),
    direction: Direction = Form("incoming"),
    vocabulary: str = Form(""),
    preset: Optional[int] = Query(None, ge=1, le=3),
):
    await _validate_upload(file)
    job_id = presets.new_job_id()
    created_at = presets.utc_now_iso()
    JOBS[job_id] = {
        "created_mono": time.monotonic(),
        "created_at": created_at,
        "preset_index": _pick_preset(preset),
        "direction": direction,
        "vocabulary": presets.parse_vocabulary(vocabulary),
        "counted": False,
    }
    while len(JOBS) > MAX_JOBS_IN_MEMORY:
        JOBS.popitem(last=False)
    JOB_COUNTERS["created"] += 1

    status_url = str(request.url_for("get_job", job_id=job_id))
    response.headers["Location"] = status_url
    return JobAccepted(job_id=job_id, status="queued", status_url=status_url, created_at=created_at)


@app.get(
    "/v1/jobs/{job_id}",
    response_model=JobResponse,
    tags=["Jobs"],
    summary="Статус и результат задачи",
    responses={404: {"description": "Задача не найдена"}},
)
async def get_job(job_id: str):
    job = JOBS.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Задача не найдена")

    elapsed = time.monotonic() - job["created_mono"]
    if elapsed < SIMULATED_LATENCY_SEC * 0.2:
        status = "queued"
    elif elapsed < SIMULATED_LATENCY_SEC:
        status = "processing"
    else:
        status = "completed"

    if status != "completed":
        return {
            "job_id": job_id,
            "status": status,
            "direction": job["direction"],
            "vocabulary": job["vocabulary"],
            "created_at": job["created_at"],
            "no_speech": False,
            "segments": [],
            "entities": None,
            "meta": None,
        }

    result = presets.build_response(
        job["preset_index"],
        job_id=job_id,
        direction=job["direction"],
        vocabulary=job["vocabulary"],
    )
    result["created_at"] = job["created_at"]
    if not job["counted"]:
        job["counted"] = True
        _record(result, SIMULATED_LATENCY_SEC)  # время «обработки», а не момент опроса клиентом
    return result


# ---------------------------------------------------------------------------
# Ops
# ---------------------------------------------------------------------------
@app.get("/", include_in_schema=False)
async def root():
    return {"service": "umai-asr-backend", "version": APP_VERSION, "docs": "/docs", "health": "/health"}


@app.get("/health", response_model=Health, tags=["Ops"], summary="Liveness / readiness")
async def health():
    return Health(
        service="umai-asr-backend",
        version=APP_VERSION,
        model=MODEL_NAME,
        compute_type=COMPUTE_TYPE,
        mode="mock",
        uptime_sec=round(time.monotonic() - STARTED_AT, 1),
    )


@app.get("/metrics", tags=["Ops"], summary="Метрики (Prometheus text / JSON)")
async def metrics(format: Literal["prometheus", "json"] = Query("prometheus")):
    p95 = round(_p95(LATENCIES), 3)
    if format == "json":
        return {
            "uptime_sec": round(time.monotonic() - STARTED_AT, 1),
            "jobs": JOB_COUNTERS,
            "latency_p95_sec": p95,
            "latency_samples": len(LATENCIES),
            "compute_type": COMPUTE_TYPE,
            "model": MODEL_NAME,
        }

    lines = [
        "# HELP umai_asr_info Build and runtime information.",
        "# TYPE umai_asr_info gauge",
        f'umai_asr_info{{version="{APP_VERSION}",model="{MODEL_NAME}",compute_type="{COMPUTE_TYPE}",mode="mock"}} 1',
        "# HELP umai_asr_uptime_seconds Process uptime.",
        "# TYPE umai_asr_uptime_seconds gauge",
        f"umai_asr_uptime_seconds {time.monotonic() - STARTED_AT:.1f}",
        "# HELP umai_asr_jobs_total Jobs by lifecycle event.",
        "# TYPE umai_asr_jobs_total counter",
        *[f'umai_asr_jobs_total{{event="{k}"}} {v}' for k, v in JOB_COUNTERS.items()],
        "# HELP umai_asr_latency_p95_seconds p95 of end-to-end job latency (last 500 jobs).",
        "# TYPE umai_asr_latency_p95_seconds gauge",
        f"umai_asr_latency_p95_seconds {p95}",
        "# HELP umai_asr_http_requests_total HTTP requests by route and status.",
        "# TYPE umai_asr_http_requests_total counter",
        *[
            f'umai_asr_http_requests_total{{method="{m}",path="{p}",status="{s}"}} {n}'
            for (m, p, s), n in sorted(REQUESTS.items())
        ],
    ]
    return PlainTextResponse("\n".join(lines) + "\n", media_type="text/plain; version=0.0.4; charset=utf-8")
