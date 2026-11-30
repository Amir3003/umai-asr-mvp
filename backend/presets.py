"""
Демонстрационные (mock) ответы ASR-движка.

Те же три пресета захардкожены на фронтенде (frontend/js/app.js), поэтому
Offline Preset Mode и Live GPU Mode отдают визуально идентичные результаты.

Конвенции:
  * ``text_raw`` — «сырой» транскрипт Whisper (числа прописью);
  * ``text``     — нормализованный текст (ITN: числа, время, суммы цифрами);
  * ``evidence`` — дословная цитата из ``text_raw`` соответствующего сегмента;
  * ``start``    — таймкод начала цитаты в секундах.
"""

from __future__ import annotations

import copy
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

MODEL_NAME = "whisper-large-v3"
NO_SPEECH_MESSAGE = "Речь не обнаружена. Whisper large-v3 отфильтрован каскадом VAD."


def _field(value: Optional[str] = None, evidence: Optional[str] = None, start: Optional[float] = None) -> dict:
    return {"value": value, "evidence": evidence, "start": start}


def _stages(vad: int, asr: int, diar: int, itn: int, nlu: int, skipped: bool = False) -> list[dict]:
    return [
        {"name": "VAD (Silero)", "duration_ms": vad, "skipped": False},
        {"name": "ASR (Whisper large-v3)", "duration_ms": asr, "skipped": skipped},
        {"name": "Диаризация", "duration_ms": diar, "skipped": skipped},
        {"name": "Нормализация (ITN)", "duration_ms": itn, "skipped": skipped},
        {"name": "Извлечение CRM", "duration_ms": nlu, "skipped": skipped},
    ]


ADMIN = "Администратор"
CLIENT = "Клиент"


# ---------------------------------------------------------------------------
# ПРЕСЕТ 1. Голосовое сообщение WhatsApp (смешанная речь KK + RU)
# ---------------------------------------------------------------------------
PRESET_WHATSAPP: dict[str, Any] = {
    "no_speech": False,
    "message": None,
    "segments": [
        {
            "id": 1,
            "speaker": CLIENT,
            "start": 0.0,
            "end": 6.4,
            "lang": "kk",
            "text_raw": "Сәлеметсіз бе, менің қызым тоғыз жаста, соған математикаға жаздырғым келеді.",
            "text": "Сәлеметсіз бе, менің қызым 9 жаста, соған математикаға жаздырғым келеді.",
        },
        {
            "id": 2,
            "speaker": CLIENT,
            "start": 6.9,
            "end": 14.2,
            "lang": "ru",
            "text_raw": "Подскажите, пожалуйста, есть ли свободные места в группе и как с вами связаться?",
            "text": "Подскажите, пожалуйста, есть ли свободные места в группе и как с вами связаться?",
        },
    ],
    "entities": {
        "child_name": _field(),
        "age_grade": _field("9 лет", "қызым тоғыз жаста", 1.9),
        "direction": _field("Математика", "математикаға жаздырғым келеді", 3.9),
        "branch": _field(),
        "preferred_time": _field(),
        "objection": _field(),
        "agreement": _field(),
    },
    "meta": {
        "model": MODEL_NAME,
        "compute_type": "int8_float16",
        "device": "cuda:0",
        "sample_rate": 16000,
        "audio_duration_sec": 14.2,
        "processing_time_sec": 1.3,
        "rtf": 0.09,
        "vad_speech_ratio": 0.91,
        "source": "whatsapp_voice",
        "pipeline": _stages(120, 840, 150, 60, 130),
    },
}

# ---------------------------------------------------------------------------
# ПРЕСЕТ 2. Телефонный разговор 8 кГц (Администратор + Клиент, 7 полей CRM)
# ---------------------------------------------------------------------------
PRESET_CALL_8KHZ: dict[str, Any] = {
    "no_speech": False,
    "message": None,
    "segments": [
        {
            "id": 1, "speaker": ADMIN, "start": 0.0, "end": 5.2, "lang": "ru",
            "text_raw": "Добрый день, учебный центр «Дарын», администратор Айгерим, слушаю вас.",
            "text": "Добрый день, учебный центр «Дарын», администратор Айгерим, слушаю вас.",
        },
        {
            "id": 2, "speaker": CLIENT, "start": 5.4, "end": 12.8, "lang": "kk",
            "text_raw": "Сәлеметсіз бе, ұлым он бірінші сыныпта оқиды, математикадан ЕНТ-ға дайындайтын топқа жазғым келіп еді.",
            "text": "Сәлеметсіз бе, ұлым 11-сыныпта оқиды, математикадан ЕНТ-ға дайындайтын топқа жазғым келіп еді.",
        },
        {
            "id": 3, "speaker": ADMIN, "start": 13.0, "end": 16.4, "lang": "ru",
            "text_raw": "Конечно, запишем. Как зовут вашего сына?",
            "text": "Конечно, запишем. Как зовут вашего сына?",
        },
        {
            "id": 4, "speaker": CLIENT, "start": 16.8, "end": 20.1, "lang": "kk",
            "text_raw": "Есімі Алмас.",
            "text": "Есімі Алмас.",
        },
        {
            "id": 5, "speaker": ADMIN, "start": 20.6, "end": 29.9, "lang": "ru",
            "text_raw": "Алмас, приятно познакомиться. У нас два филиала: на проспекте Туран и на Кабанбай батыра. Какой вам удобнее?",
            "text": "Алмас, приятно познакомиться. У нас 2 филиала: на проспекте Туран и на Кабанбай батыра. Какой вам удобнее?",
        },
        {
            "id": 6, "speaker": CLIENT, "start": 30.4, "end": 35.8, "lang": "ru",
            "text_raw": "Мне ближе на Кабанбай батыра. Там есть вечерние группы?",
            "text": "Мне ближе на Кабанбай батыра. Там есть вечерние группы?",
        },
        {
            "id": 7, "speaker": ADMIN, "start": 36.2, "end": 44.9, "lang": "ru",
            "text_raw": "Да, группа по вторникам и четвергам, занятия начинаются в шесть тридцать вечера.",
            "text": "Да, группа по вторникам и четвергам, занятия начинаются в 18:30.",
        },
        {
            "id": 8, "speaker": CLIENT, "start": 45.3, "end": 50.6, "lang": "ru",
            "text_raw": "В шесть тридцать мы не успеем. Мне удобнее после семи вечера, по вторникам и четвергам.",
            "text": "В 18:30 мы не успеем. Мне удобнее после 19:00, по вторникам и четвергам.",
        },
        {
            "id": 9, "speaker": ADMIN, "start": 51.0, "end": 57.6, "lang": "kk",
            "text_raw": "Түсіндім. Абонемент айына жиырма бес мың теңге тұрады.",
            "text": "Түсіндім. Абонемент айына 25 000 теңге тұрады.",
        },
        {
            "id": 10, "speaker": CLIENT, "start": 58.0, "end": 64.5, "lang": "ru",
            "text_raw": "Дороговато для нас. Нужно сначала посоветоваться с мужем.",
            "text": "Дороговато для нас. Нужно сначала посоветоваться с мужем.",
        },
        {
            "id": 11, "speaker": ADMIN, "start": 65.0, "end": 73.8, "lang": "ru",
            "text_raw": "Понимаю. Давайте запишу Алмаса на бесплатное пробное занятие, а вы пока всё обсудите.",
            "text": "Понимаю. Давайте запишу Алмаса на бесплатное пробное занятие, а вы пока всё обсудите.",
        },
        {
            "id": 12, "speaker": CLIENT, "start": 74.2, "end": 81.0, "lang": "ru",
            "text_raw": "Да, запишите на пробное во вторник, а я перезвоню вам в четверг.",
            "text": "Да, запишите на пробное во вторник, а я перезвоню вам в четверг.",
        },
        {
            "id": 13, "speaker": ADMIN, "start": 81.5, "end": 85.0, "lang": "ru",
            "text_raw": "Отлично, ждём вас. Всего доброго!",
            "text": "Отлично, ждём вас. Всего доброго!",
        },
    ],
    "entities": {
        "child_name": _field("Алмас", "Есімі Алмас", 16.8),
        "age_grade": _field("11 класс", "ұлым он бірінші сыныпта оқиды", 5.4),
        "direction": _field("ЕНТ — математика", "математикадан ЕНТ-ға дайындайтын топқа жазғым келіп еді", 5.4),
        "branch": _field("Кабанбай батыра", "Мне ближе на Кабанбай батыра", 30.4),
        "preferred_time": _field("Вт, Чт — после 19:00", "после семи вечера, по вторникам и четвергам", 45.3),
        "objection": _field(
            "Цена (дороговато), нужно обсудить с мужем",
            "Дороговато для нас. Нужно сначала посоветоваться с мужем",
            58.0,
        ),
        "agreement": _field(
            "Пробное занятие во вторник; клиент перезвонит в четверг",
            "запишите на пробное во вторник, а я перезвоню вам в четверг",
            74.2,
        ),
    },
    "meta": {
        "model": MODEL_NAME,
        "compute_type": "int8_float16",
        "device": "cuda:0",
        "sample_rate": 8000,
        "audio_duration_sec": 85.6,
        "processing_time_sec": 4.9,
        "rtf": 0.06,
        "vad_speech_ratio": 0.87,
        "source": "telephony_8khz",
        "pipeline": _stages(310, 3120, 780, 190, 500),
    },
}

# ---------------------------------------------------------------------------
# ПРЕСЕТ 3. Тишина / гудки АТС — защита от галлюцинаций
# ---------------------------------------------------------------------------
PRESET_SILENCE: dict[str, Any] = {
    "no_speech": True,
    "message": NO_SPEECH_MESSAGE,
    "segments": [],
    "entities": None,
    "meta": {
        "model": MODEL_NAME,
        "compute_type": "int8_float16",
        "device": "cuda:0",
        "sample_rate": 8000,
        "audio_duration_sec": 12.4,
        "processing_time_sec": 0.2,
        "rtf": 0.02,
        "vad_speech_ratio": 0.0,
        "source": "pbx_busy_tone",
        "pipeline": _stages(180, 0, 0, 0, 0, skipped=True),
    },
}

PRESETS: list[dict[str, Any]] = [PRESET_WHATSAPP, PRESET_CALL_8KHZ, PRESET_SILENCE]


def parse_vocabulary(raw: str | None) -> list[str]:
    """Принимает строку «ЕНТ, НИШ» или JSON-массив и возвращает чистый список."""
    if not raw:
        return []
    raw = raw.strip()
    if raw.startswith("["):
        import json

        try:
            items = json.loads(raw)
            if isinstance(items, list):
                return _clean_terms(str(i) for i in items)
        except ValueError:
            pass
    return _clean_terms(raw.replace(";", ",").replace("\n", ",").split(","))


def _clean_terms(items) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        term = item.strip()
        if term and term.lower() not in seen:
            seen.add(term.lower())
            result.append(term)
    return result[:100]


def new_job_id() -> str:
    return "job_" + uuid.uuid4().hex[:12]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def build_response(
    preset_index: int,
    *,
    job_id: Optional[str] = None,
    direction: Optional[str] = None,
    vocabulary: Optional[list[str]] = None,
    status: str = "completed",
) -> dict[str, Any]:
    """Собирает полный JobResponse из пресета (глубокая копия — пресеты неизменяемы)."""
    body = copy.deepcopy(PRESETS[preset_index % len(PRESETS)])
    return {
        "job_id": job_id or new_job_id(),
        "status": status,
        "direction": direction,
        "vocabulary": vocabulary or [],
        "created_at": utc_now_iso(),
        **body,
    }
