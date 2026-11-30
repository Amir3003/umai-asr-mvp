#!/usr/bin/env python3
"""
Umai CRM — ASR Engine · РЕАЛЬНЫЙ воспроизводимый бенчмарк (ТЗ, раздел 8.1 «Порядок испытаний»).

Что делает скрипт
-----------------
1. Стримит из Google FLEURS (kk_kz, ru_ru) по N записей на язык (streaming=True — без скачивания
   многогигабайтных архивов), половину записей деградирует до телефонного канала 8 кГц
   (ресэмплинг 8 кГц + полосовой Баттерворт 300–3400 Гц + возврат к 16 кГц).
2. Синтезирует записи БЕЗ речи: тишина с белым шумом -45 dBFS и гудки АТС 425 Гц с паузами.
3. Прогоняет ВСЕ записи последовательно (batch_size=1) через два конвейера:
     a) Baseline — «голый» faster-whisper large-v3: без VAD, язык определяется автоматически;
     b) Our Pipeline — Silero VAD + языковая маска: язык выбирается только из {kk, ru},
        вероятности остальных ~97 языков Whisper отбрасываются.
4. Считает через jiwer: WER/CER на голосовых (16 кГц), WER на телефонных (8 кГц),
   долю галлюцинаций на записях без речи, p95 latency.
5. Экспортирует отчёт и три демо-образца для фронтенда.

Защита GPU (RTX 4060, 8 ГБ)
---------------------------
* device="cuda", compute_type="int8_float16" (~2.6 ГБ); при отсутствии CUDA — CPU/int8.
* batch_size=1, после каждого прогона gc.collect() + torch.cuda.empty_cache().
* check_gpu_safety() перед каждым шагом: занято VRAM < 7.0 ГБ и температура <= 83 °C.
  Иначе цикл прерывается, модель выгружается, скрипт завершается с кодом 3.

Запуск:
    python benchmark/run_eval.py
    python benchmark/run_eval.py --per-lang 3 --nospeech 4 --model tiny --cpu   # быстрый смоук-тест

Ограничения методики (фиксируются в отчёте): маска языка выбирается на запись целиком, поэтому
code-switching внутри одной записи не оценивается; диаризация/DER и извлечение CRM здесь не измеряются.
"""

from __future__ import annotations

import argparse
import gc
import io
import json
import re
import shutil
import subprocess
import sys
import time
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Optional

import numpy as np
from rich import box
from rich.console import Console
from rich.panel import Panel
from rich.progress import BarColumn, MofNCompleteColumn, Progress, SpinnerColumn, TextColumn, TimeElapsedColumn
from rich.table import Table

console = Console()

# --------------------------------------------------------------------------------------------
# Константы
# --------------------------------------------------------------------------------------------
SR = 16000
GPU_LABEL = "NVIDIA GeForce RTX 4060 8GB"
MAX_VRAM_GB = 7.0
MAX_TEMP_C = 83
ALLOWED_LANGS = ("kk", "ru")
NO_SPEECH_MESSAGE = "Речь не обнаружена. Whisper {model} отфильтрован каскадом VAD."
ROOT = Path(__file__).resolve().parents[2]
BENCH_DIR = Path(__file__).resolve().parent

TARGETS = {  # пороги из ТЗ
    "wer_voice_pct": 18.0,
    "wer_telephony_8khz_pct": 28.0,
    "hallucination_rate_cascade_pct": 1.0,
}


class GpuSafetyError(RuntimeError):
    """Превышен предохранитель GPU (VRAM или температура)."""


class DataError(RuntimeError):
    """Не удалось получить тестовые данные."""


# --------------------------------------------------------------------------------------------
# Предохранитель GPU
# --------------------------------------------------------------------------------------------
@dataclass
class GpuSnapshot:
    used_gb: Optional[float] = None
    total_gb: Optional[float] = None
    temp_c: Optional[float] = None
    name: Optional[str] = None


def _nvidia_smi(index: int = 0) -> Optional[GpuSnapshot]:
    exe = shutil.which("nvidia-smi")
    if not exe:
        return None
    try:
        out = subprocess.run(
            [exe, f"--id={index}", "--query-gpu=name,temperature.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=8, check=True,
        ).stdout.strip().splitlines()[0]
        name, temp, used, total = [p.strip() for p in out.split(",")]
        return GpuSnapshot(used_gb=float(used) / 1024, total_gb=float(total) / 1024, temp_c=float(temp), name=name)
    except Exception:
        return None


def gpu_snapshot(index: int = 0) -> GpuSnapshot:
    """VRAM — через torch.cuda.mem_get_info() (видит и чужие процессы), температура — через nvidia-smi."""
    snap = GpuSnapshot()
    try:
        import torch

        if torch.cuda.is_available():
            free, total = torch.cuda.mem_get_info(index)
            snap.total_gb = total / 1024**3
            snap.used_gb = (total - free) / 1024**3
            snap.name = torch.cuda.get_device_name(index)
    except Exception:
        pass
    smi = _nvidia_smi(index)
    if smi:
        snap.temp_c = smi.temp_c
        snap.name = snap.name or smi.name
        if snap.used_gb is None:
            snap.used_gb, snap.total_gb = smi.used_gb, smi.total_gb
    return snap


class GpuGuard:
    """check_gpu_safety(): вызывается перед каждым шагом; при превышении порогов бросает GpuSafetyError."""

    def __init__(self, enabled: bool, max_vram_gb: float = MAX_VRAM_GB, max_temp_c: float = MAX_TEMP_C,
                 snapshot_fn: Optional[Callable[[], GpuSnapshot]] = None):
        self.enabled = enabled
        self.max_vram_gb = max_vram_gb
        self.max_temp_c = max_temp_c
        self.snapshot_fn = snapshot_fn or (lambda: gpu_snapshot())
        self.peak_vram_gb = 0.0
        self.peak_temp_c = 0.0
        self.checks = 0
        self._warned_temp = False

    def check(self, stage: str) -> Optional[GpuSnapshot]:
        if not self.enabled:
            return None
        snap = self.snapshot_fn()
        self.checks += 1
        if snap.used_gb is None:
            raise GpuSafetyError(f"[{stage}] не удалось измерить занятую VRAM (нет torch.cuda и nvidia-smi) — работа прервана из предосторожности.")
        self.peak_vram_gb = max(self.peak_vram_gb, snap.used_gb)
        if snap.used_gb >= self.max_vram_gb:
            raise GpuSafetyError(f"[{stage}] занято {snap.used_gb:.2f} ГБ VRAM из {snap.total_gb or 0:.1f} ГБ — порог {self.max_vram_gb:.1f} ГБ превышен.")
        if snap.temp_c is None:
            if not self._warned_temp:
                console.print("[yellow]nvidia-smi недоступен: температура GPU не контролируется (VRAM — контролируется).[/yellow]")
                self._warned_temp = True
        else:
            self.peak_temp_c = max(self.peak_temp_c, snap.temp_c)
            if snap.temp_c > self.max_temp_c:
                raise GpuSafetyError(f"[{stage}] температура GPU {snap.temp_c:.0f} °C — порог {self.max_temp_c:.0f} °C превышен.")
        return snap


def check_gpu_safety(guard: GpuGuard, stage: str) -> Optional[GpuSnapshot]:
    return guard.check(stage)


def free_memory() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


# --------------------------------------------------------------------------------------------
# Данные
# --------------------------------------------------------------------------------------------
@dataclass
class Sample:
    id: str
    kind: str                 # "speech" | "nospeech"
    condition: str            # voice_16khz | telephony_8khz | silence_noise | pbx_beeps
    lang: Optional[str]       # kk | ru | None
    audio: np.ndarray         # float32, 16 кГц (ровно то, что получает модель)
    reference: str = ""
    source: str = ""
    meta: dict = field(default_factory=dict)

    @property
    def duration(self) -> float:
        return len(self.audio) / SR


def telephony_degrade(x16: np.ndarray) -> np.ndarray:
    """16 кГц -> 8 кГц -> полосовой Баттерворт 300–3400 Гц -> обратно 16 кГц (для подачи в модель)."""
    from scipy.signal import butter, resample_poly, sosfilt

    x8 = resample_poly(x16, 1, 2)
    sos = butter(4, [300, 3400], btype="bandpass", fs=8000, output="sos")
    y8 = sosfilt(sos, x8)
    y16 = resample_poly(y8, 2, 1)
    return np.clip(y16, -1.0, 1.0).astype(np.float32)


def _decode_audio(raw: bytes) -> np.ndarray:
    import soundfile as sf
    from scipy.signal import resample_poly

    x, sr = sf.read(io.BytesIO(raw), dtype="float32")
    if x.ndim > 1:
        x = x.mean(axis=1)
    if sr != SR:
        from math import gcd

        g = gcd(int(sr), SR)
        x = resample_poly(x, SR // g, int(sr) // g)
    return x.astype(np.float32)


def load_fleurs(config: str, n: int, min_s: float = 3.0, max_s: float = 30.0, scan_limit: int = 300) -> list[dict]:
    """Первые n валидных записей FLEURS(test) в режиме streaming (без скачивания архивов целиком)."""
    from datasets import Audio, load_dataset

    last_err: Optional[Exception] = None
    for kwargs in ({"trust_remote_code": True}, {"revision": "refs/convert/parquet"}):
        try:
            ds = load_dataset("google/fleurs", config, split="test", streaming=True, **kwargs)
            ds = ds.cast_column("audio", Audio(decode=False))  # декодируем сами через soundfile (без librosa)
            out: list[dict] = []
            for i, ex in enumerate(ds):
                if i >= scan_limit or len(out) >= n:
                    break
                audio = ex["audio"]
                raw = audio.get("bytes")
                if raw is None:
                    continue
                ref = (ex.get("raw_transcription") or ex.get("transcription") or "").strip()
                x = _decode_audio(raw)
                if not ref or not (min_s <= len(x) / SR <= max_s):
                    continue
                out.append({"id": str(ex.get("id", i)), "audio": x, "reference": ref})
            if len(out) < n:
                raise DataError(f"{config}: найдено только {len(out)} из {n} подходящих записей")
            return out
        except Exception as e:  # noqa: BLE001 — пробуем следующий способ загрузки
            last_err = e
    raise DataError(
        f"Не удалось получить google/fleurs[{config}] в режиме streaming: {last_err}\n"
        'Подсказка: google/fleurs использует loading-script, нужен  pip install "datasets>=2.19,<4.0"'
    )


def build_speech_samples(per_lang: int) -> list[Sample]:
    samples: list[Sample] = []
    for lang, config, tel_parity in (("kk", "kk_kz", 1), ("ru", "ru_ru", 0)):
        recs = load_fleurs(config, per_lang)
        for idx, r in enumerate(recs):
            # для kk — нечётные, для ru — чётные: при 15+15 получается ровно 15 телефонных и 15 чистых
            telephony = idx % 2 == tel_parity
            audio = telephony_degrade(r["audio"]) if telephony else r["audio"]
            samples.append(Sample(
                id=f"{lang}_{idx + 1:02d}", kind="speech",
                condition="telephony_8khz" if telephony else "voice_16khz",
                lang=lang, audio=audio, reference=r["reference"],
                source=f"google/fleurs:{config}:test:{r['id']}",
            ))
    return samples


def _noise(rng: np.random.Generator, n: int, dbfs: float) -> np.ndarray:
    return (rng.standard_normal(n) * 10 ** (dbfs / 20)).astype(np.float32)


def _pbx_tone(pattern: tuple[float, float], duration: float, rng: np.random.Generator) -> np.ndarray:
    """Тон 425 Гц с каденцией (on, off) секунд; on=0 — непрерывный. Уровень сигнала -20 dBFS (RMS)."""
    n = int(duration * SR)
    t = np.arange(n) / SR
    tone = np.sin(2 * np.pi * 425.0 * t) * (10 ** (-20 / 20) * np.sqrt(2))
    on, off = pattern
    if off > 0:
        period = on + off
        gate = ((t % period) < on).astype(np.float32)
        ramp = max(1, int(0.005 * SR))  # 5 мс — без щелчков
        gate = np.convolve(gate, np.ones(ramp) / ramp, mode="same")
        tone = tone * gate
    return (tone + _noise(rng, n, -50.0)).astype(np.float32)


# (on, off) сек: «ответ станции» — непрерывный, «занято» 0.35/0.35, КПВ 1/4, «перегрузка» 0.175/0.175
PBX_PATTERNS = {"answer": (0.0, 0.0), "busy": (0.35, 0.35), "ringback": (1.0, 4.0), "congestion": (0.175, 0.175)}


def build_nospeech_samples(total: int, rng: np.random.Generator) -> list[Sample]:
    n_noise = total // 2
    n_beeps = total - n_noise
    samples: list[Sample] = []
    for i in range(n_noise):
        dur = float(rng.uniform(5, 12))
        samples.append(Sample(
            id=f"silence_{i + 1:02d}", kind="nospeech", condition="silence_noise", lang=None,
            audio=_noise(rng, int(dur * SR), -45.0), source="synthetic:white_noise_-45dBFS",
        ))
    kinds = ["busy", "ringback", "answer", "congestion", "busy", "ringback", "answer", "congestion", "busy", "ringback"]
    for i in range(n_beeps):
        kind = kinds[i % len(kinds)]
        dur = float(rng.uniform(6, 12))
        x = telephony_degrade(_pbx_tone(PBX_PATTERNS[kind], dur, rng))  # гудок проходит телефонный канал
        samples.append(Sample(
            id=f"beeps_{i + 1:02d}", kind="nospeech", condition="pbx_beeps", lang=None, audio=x,
            source=f"synthetic:pbx_425hz_{kind}", meta={"pattern": kind},
        ))
    return samples


# --------------------------------------------------------------------------------------------
# Модель и конвейеры
# --------------------------------------------------------------------------------------------
class Engine:
    """Обёртка над faster-whisper + Silero VAD. Один экземпляр модели, строго последовательная работа."""

    def __init__(self, model_name: str, force_cpu: bool, guard: GpuGuard):
        self.model_name = model_name
        self.guard = guard
        self.model: Any = None
        self.vad: Any = None
        self.device = "cpu"
        self.compute_type = "int8"
        self.gpu_name: Optional[str] = None
        self.gpu_total_gb: Optional[float] = None
        self._load(force_cpu)

    @staticmethod
    def cuda_present() -> bool:
        try:
            import ctranslate2

            return ctranslate2.get_cuda_device_count() > 0
        except Exception:
            return False

    def _load(self, force_cpu: bool) -> None:
        from faster_whisper import WhisperModel

        if not force_cpu and self.cuda_present():
            self.guard.enabled = True
            self.guard.check("перед загрузкой модели")
            try:
                self.model = WhisperModel(self.model_name, device="cuda", compute_type="int8_float16")
                self.device, self.compute_type = "cuda", "int8_float16"
                snap = gpu_snapshot()
                self.gpu_name, self.gpu_total_gb = snap.name, snap.total_gb
                self.guard.check("после загрузки модели")
            except GpuSafetyError:
                raise
            except Exception as e:  # noqa: BLE001
                console.print(f"[yellow]CUDA недоступна для CTranslate2 ({type(e).__name__}: {e}). Переключаюсь на CPU/int8.[/yellow]")
                self.guard.enabled = False
                self.model = None
        else:
            self.guard.enabled = False
        if self.model is None:
            self.model = WhisperModel(self.model_name, device="cpu", compute_type="int8")
            self.device, self.compute_type = "cpu", "int8"

        from silero_vad import load_silero_vad

        self.vad = load_silero_vad()  # крошечная модель, работает на CPU и VRAM не использует

    # -- VAD -----------------------------------------------------------------------------
    def vad_timestamps(self, audio: np.ndarray) -> list[dict]:
        import torch
        from silero_vad import get_speech_timestamps

        return get_speech_timestamps(
            torch.from_numpy(audio), self.vad, sampling_rate=SR, threshold=0.5,
            min_speech_duration_ms=250, min_silence_duration_ms=100, speech_pad_ms=30,
        )

    # -- Языковая маска ------------------------------------------------------------------
    def pick_language(self, audio: np.ndarray) -> tuple[str, dict[str, float]]:
        """Выбирает язык ТОЛЬКО среди ALLOWED_LANGS: берёт распределение Whisper и отбрасывает остальные."""
        lang, _prob, all_probs = self.model.detect_language(audio)
        probs = {code: float(p) for code, p in (all_probs or [])}
        masked = {code: probs.get(code, 0.0) for code in ALLOWED_LANGS}
        if not any(masked.values()):
            return (lang if lang in ALLOWED_LANGS else "ru"), masked
        return max(masked, key=masked.get), masked

    # -- Конвейеры -------------------------------------------------------------------------
    def baseline(self, audio: np.ndarray) -> dict:
        t0 = time.perf_counter()
        segments, info = self.model.transcribe(audio, beam_size=5, vad_filter=False)
        text = " ".join(s.text.strip() for s in segments).strip()
        return {"text": text, "latency_s": time.perf_counter() - t0, "language": info.language}

    def cascade(self, audio: np.ndarray) -> dict:
        t0 = time.perf_counter()
        chunks = self.vad_timestamps(audio)
        vad_s = time.perf_counter() - t0
        speech_s = sum(c["end"] - c["start"] for c in chunks) / SR
        if not chunks:  # VAD отсёк всё — Whisper вообще не запускается
            return {"text": "", "latency_s": vad_s, "vad_s": vad_s, "asr_s": 0.0, "language": None,
                    "speech_s": 0.0, "segments": [], "lang_probs": {}}
        speech = np.concatenate([audio[c["start"]:c["end"]] for c in chunks])
        offsets, cum = [], 0.0  # карта «время в склейке -> время в исходнике»
        for c in chunks:
            length = (c["end"] - c["start"]) / SR
            offsets.append((cum, c["start"] / SR, length))
            cum += length

        def remap(t: float) -> float:
            for cs, orig, length in offsets:
                if t < cs + length + 1e-6:
                    return round(orig + max(0.0, t - cs), 2)
            return round(offsets[-1][1] + offsets[-1][2], 2)

        t1 = time.perf_counter()
        lang, probs = self.pick_language(speech)
        segments, _info = self.model.transcribe(speech, language=lang, beam_size=5, vad_filter=False)
        segs = [{"start": remap(s.start), "end": remap(s.end), "text": s.text.strip()} for s in segments if s.text.strip()]
        asr_s = time.perf_counter() - t1
        return {"text": " ".join(s["text"] for s in segs).strip(), "latency_s": time.perf_counter() - t0,
                "vad_s": vad_s, "asr_s": asr_s, "language": lang, "speech_s": speech_s, "segments": segs,
                "lang_probs": probs}

    def warmup(self) -> None:
        x = (np.random.default_rng(0).standard_normal(SR * 3) * 0.01).astype(np.float32)
        self.model.transcribe(x, language="ru", beam_size=1, vad_filter=False)
        self.vad_timestamps(x)
        free_memory()

    def close(self) -> None:
        self.model = None
        self.vad = None
        free_memory()


# --------------------------------------------------------------------------------------------
# Метрики
# --------------------------------------------------------------------------------------------
_PUNCT = re.compile(r"[^\w\s]|_", re.UNICODE)


def normalize_text(s: str) -> str:
    """Нормализация по п. 8.1 ТЗ: нижний регистр, без пунктуации (+ ё→е, схлопывание пробелов)."""
    s = unicodedata.normalize("NFKC", s or "").lower().replace("ё", "е")
    return " ".join(_PUNCT.sub(" ", s).split())


def _pct(x: float) -> float:
    return round(100.0 * float(x), 2)


def corpus_wer_cer(refs: list[str], hyps: list[str]) -> tuple[Optional[float], Optional[float]]:
    import jiwer

    if not refs:
        return None, None
    r = [normalize_text(x) for x in refs]
    h = [normalize_text(x) for x in hyps]
    return _pct(jiwer.wer(r, h)), _pct(jiwer.cer(r, h))


def sample_wer(ref: str, hyp: str) -> float:
    import jiwer

    return _pct(jiwer.wer(normalize_text(ref), normalize_text(hyp)))


def p95(values: list[float]) -> Optional[float]:
    return round(float(np.percentile(values, 95)), 3) if values else None


@dataclass
class Result:
    sample: Sample
    baseline: dict
    cascade: dict


def pipeline_metrics(results: list[Result], pipe: str) -> dict:
    voice = [r for r in results if r.sample.kind == "speech" and r.sample.condition == "voice_16khz"]
    tel = [r for r in results if r.sample.kind == "speech" and r.sample.condition == "telephony_8khz"]
    nos = [r for r in results if r.sample.kind == "nospeech"]
    get = lambda rs: ([r.sample.reference for r in rs], [getattr(r, pipe)["text"] for r in rs])  # noqa: E731
    wer_v, cer_v = corpus_wer_cer(*get(voice))
    wer_t, cer_t = corpus_wer_cer(*get(tel))
    halluc = [bool(normalize_text(getattr(r, pipe)["text"])) for r in nos]
    lat = [getattr(r, pipe)["latency_s"] for r in results]
    audio_s = sum(r.sample.duration for r in results)
    return {
        "wer_voice_pct": wer_v, "cer_voice_pct": cer_v,
        "wer_telephony_8khz_pct": wer_t, "cer_telephony_8khz_pct": cer_t,
        "hallucination_rate_pct": _pct(sum(halluc) / len(halluc)) if halluc else None,
        "hallucinated_files": int(sum(halluc)), "no_speech_files": len(halluc),
        "p95_latency_sec": p95(lat),
        "mean_latency_sec": round(float(np.mean(lat)), 3) if lat else None,
        "rtf": round(sum(lat) / audio_s, 3) if audio_s else None,
    }


def by_language(results: list[Result]) -> dict:
    out: dict = {}
    for lang in ALLOWED_LANGS:
        for cond in ("voice_16khz", "telephony_8khz"):
            rs = [r for r in results if r.sample.kind == "speech" and r.sample.lang == lang and r.sample.condition == cond]
            if not rs:
                continue
            entry = {"files": len(rs)}
            for pipe in ("baseline", "cascade"):
                w, c = corpus_wer_cer([r.sample.reference for r in rs], [getattr(r, pipe)["text"] for r in rs])
                entry[pipe] = {"wer_pct": w, "cer_pct": c}
            out[f"{lang}_{cond}"] = entry
    return out


# --------------------------------------------------------------------------------------------
# Экспорт
# --------------------------------------------------------------------------------------------
def _write_wav(path: Path, audio: np.ndarray, telephony: bool) -> int:
    import soundfile as sf
    from scipy.signal import resample_poly

    path.parent.mkdir(parents=True, exist_ok=True)
    if telephony:  # сигнал ограничен 3.4 кГц — сохраняем как честный 8 кГц файл
        out, sr = resample_poly(audio, 1, 2), 8000
    else:
        out, sr = audio, SR
    sf.write(str(path), np.clip(out, -1, 1), sr, subtype="PCM_16")
    return sr


def pick_samples(results: list[Result]) -> dict[str, Optional[Result]]:
    def best(rs: list[Result]) -> Optional[Result]:
        rs = [r for r in rs if normalize_text(r.cascade["text"])]
        return min(rs, key=lambda r: (sample_wer(r.sample.reference, r.cascade["text"]), -r.sample.duration)) if rs else None

    kk = best([r for r in results if r.sample.lang == "kk" and r.sample.condition == "voice_16khz"]) \
        or best([r for r in results if r.sample.lang == "kk"])
    ru_tel = best([r for r in results if r.sample.lang == "ru" and r.sample.condition == "telephony_8khz"]) \
        or best([r for r in results if r.sample.condition == "telephony_8khz"])
    beeps = [r for r in results if r.sample.condition == "pbx_beeps"]
    # для демонстрации — запись, на которой baseline реально «галлюцинирует», а каскад молчит; иначе — «занято»
    beep = next((r for r in beeps if normalize_text(r.baseline["text"]) and not normalize_text(r.cascade["text"])), None) \
        or next((r for r in beeps if r.sample.meta.get("pattern") == "busy"), beeps[0] if beeps else None)
    return {"sample_1_kk": kk, "sample_2_8khz": ru_tel, "sample_3_beeps": beep}


def export_samples(results: list[Result], engine: Engine, frontend_dir: Path) -> list[dict]:
    audio_dir = frontend_dir / "assets" / "audio"
    chosen = pick_samples(results)
    presets = {"sample_1_kk": "whatsapp", "sample_2_8khz": "call8k", "sample_3_beeps": "silence"}
    out: list[dict] = []
    for sid, r in chosen.items():
        if r is None:
            console.print(f"[yellow]Образец {sid}: подходящей записи не нашлось — пропущен.[/yellow]")
            continue
        s, c, b = r.sample, r.cascade, r.baseline
        telephony = s.condition in ("telephony_8khz", "pbx_beeps")
        sr = _write_wav(audio_dir / f"{sid}.wav", s.audio, telephony)
        no_speech = s.kind == "nospeech"
        segments = []
        if not no_speech:
            for i, seg in enumerate(c["segments"], 1):
                segments.append({"id": i, "speaker": "Клиент", "start": seg["start"], "end": seg["end"],
                                 "lang": c["language"] or "", "text": seg["text"], "text_raw": seg["text"]})
        out.append({
            "id": sid, "preset": presets[sid], "sample_id": s.id, "source": s.source, "condition": s.condition,
            "audio": f"assets/audio/{sid}.wav", "sample_rate_hz": sr, "duration_sec": round(s.duration, 2),
            "language": s.lang, "reference": s.reference,
            "no_speech": no_speech, "message": NO_SPEECH_MESSAGE.format(model=engine.model_name) if no_speech else None,
            "segments": segments,
            "baseline": {"text": b["text"], "language": b["language"], "latency_sec": round(b["latency_s"], 3),
                         "wer_pct": None if no_speech else sample_wer(s.reference, b["text"])},
            "cascade": {"text": c["text"], "language": c["language"], "latency_sec": round(c["latency_s"], 3),
                        "wer_pct": None if no_speech else sample_wer(s.reference, c["text"]),
                        "vad_speech_ratio": round(c["speech_s"] / s.duration, 3) if s.duration else 0.0},
            "meta": {
                "model": f"whisper-{engine.model_name}", "compute_type": engine.compute_type,
                "device": "cuda:0" if engine.device == "cuda" else "cpu", "sample_rate": sr,
                "audio_duration_sec": round(s.duration, 2), "processing_time_sec": round(c["latency_s"], 2),
                "rtf": round(c["latency_s"] / s.duration, 3) if s.duration else 0.0,
                "vad_speech_ratio": round(c["speech_s"] / s.duration, 3) if s.duration else 0.0,
                "source": s.source,
                "pipeline": [
                    {"name": "VAD (Silero)", "duration_ms": int(c["vad_s"] * 1000), "skipped": False},
                    {"name": f"ASR (Whisper {engine.model_name})", "duration_ms": int(c["asr_s"] * 1000), "skipped": no_speech},
                    {"name": "Диаризация", "duration_ms": 0, "skipped": True},
                    {"name": "Нормализация (ITN)", "duration_ms": 0, "skipped": True},
                    {"name": "Извлечение CRM", "duration_ms": 0, "skipped": True},
                ],
            },
        })
    return out


# --------------------------------------------------------------------------------------------
# Вывод
# --------------------------------------------------------------------------------------------
def render_results(base: dict, casc: dict) -> None:
    t = Table(title="Umai CRM · ASR Benchmark — Baseline vs. Our Pipeline", box=box.ROUNDED,
              header_style="bold white on blue", title_style="bold")
    for col, just in (("Метрика", "left"), ("Baseline", "right"), ("Our Pipeline", "right"), ("Цель ТЗ", "center"), ("Статус", "center")):
        t.add_column(col, justify=just)

    def row(label, key, unit, target_key=None, thr=None, ckey=None):
        b, c = base.get(key), casc.get(ckey or key)
        fmt = lambda v: "—" if v is None else f"{v:.2f}{unit}"  # noqa: E731
        if thr is not None and c is not None:
            status = "[bold green]PASS[/bold green]" if c < thr else "[bold red]FAIL[/bold red]"
            target = f"< {thr:g}{unit}"
        else:
            status, target = "[dim]info[/dim]", "—"
        t.add_row(label, fmt(b), fmt(c), target, status)

    row("WER голос 16 кГц", "wer_voice_pct", "%", thr=TARGETS["wer_voice_pct"])
    row("CER голос 16 кГц", "cer_voice_pct", "%")
    row("WER телефония 8 кГц", "wer_telephony_8khz_pct", "%", thr=TARGETS["wer_telephony_8khz_pct"])
    row("Галлюцинации (без речи)", "hallucination_rate_pct", "%", thr=TARGETS["hallucination_rate_cascade_pct"])
    row("p95 latency", "p95_latency_sec", " s")
    console.print(t)
    console.print(f"[dim]Галлюцинации: baseline {base['hallucinated_files']}/{base['no_speech_files']} файлов, "
                  f"каскад {casc['hallucinated_files']}/{casc['no_speech_files']}. DER здесь не измеряется (диаризация вне бенчмарка).[/dim]")


# --------------------------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------------------------
def run(args: argparse.Namespace) -> int:
    guard = GpuGuard(enabled=False, max_vram_gb=args.max_vram_gb, max_temp_c=args.max_temp_c)
    engine: Optional[Engine] = None
    results: list[Result] = []
    try:
        console.print(Panel.fit(
            f"[bold]Umai CRM · ASR Engine[/bold]\nТЗ §8.1 · реальный бенчмарк · модель [cyan]{args.model}[/cyan] · "
            f"предохранители: VRAM < {args.max_vram_gb:g} ГБ, T <= {args.max_temp_c:g} °C", border_style="blue"))

        console.rule("[bold blue]1 / 5 · Данные")
        with console.status("Streaming google/fleurs (kk_kz, ru_ru) — первый запрос может занять около минуты..."):
            speech = build_speech_samples(args.per_lang)
        rng = np.random.default_rng(args.seed)
        nospeech = build_nospeech_samples(args.nospeech, rng)
        samples = speech + nospeech
        n_tel = sum(s.condition == "telephony_8khz" for s in speech)
        console.print(f"[green]OK[/green] · речь: {len(speech)} (16 кГц: {len(speech) - n_tel}, телефония 8 кГц: {n_tel}) · "
                      f"без речи: {len(nospeech)} (шум -45 dBFS + гудки 425 Гц) · всего {len(samples)}\n")

        console.rule("[bold blue]2 / 5 · Модель")
        engine = Engine(args.model, args.cpu, guard)
        gpu_name = engine.gpu_name or "n/a"
        console.print(f"[green]OK[/green] · faster-whisper {args.model} · device={engine.device} · compute_type={engine.compute_type}"
                      + (f" · GPU: {gpu_name}" if engine.device == "cuda" else " · [yellow]CPU fallback[/yellow]"))
        if engine.device == "cuda":
            snap = check_gpu_safety(guard, "после загрузки модели")
            console.print(f"[dim]VRAM занято: {snap.used_gb:.2f} / {snap.total_gb:.2f} ГБ · температура: {snap.temp_c if snap.temp_c is not None else 'n/a'} °C[/dim]")
        engine.warmup()
        console.print()

        console.rule("[bold blue]3 / 5 · Инференс (batch_size=1)")
        with Progress(SpinnerColumn(), TextColumn("{task.description}"), BarColumn(bar_width=None),
                      MofNCompleteColumn(), TimeElapsedColumn(), console=console) as progress:
            task = progress.add_task("baseline + cascade", total=len(samples))
            for s in samples:
                progress.update(task, description=f"[cyan]{s.id}[/cyan] {s.condition}")
                check_gpu_safety(guard, f"{s.id}: baseline")
                b = engine.baseline(s.audio)
                free_memory()
                check_gpu_safety(guard, f"{s.id}: cascade")
                c = engine.cascade(s.audio)
                free_memory()
                results.append(Result(s, b, c))
                progress.advance(task)
        console.print()

        console.rule("[bold blue]4 / 5 · Метрики")
        base = pipeline_metrics(results, "baseline")
        casc = pipeline_metrics(results, "cascade")
        render_results(base, casc)

        console.rule("[bold blue]5 / 5 · Экспорт")
        from importlib.metadata import version

        def ver(pkg: str) -> str:
            try:
                return version(pkg)
            except Exception:
                return "unknown"

        detected = engine.gpu_name or ""
        label = GPU_LABEL if "4060" in detected else (detected or "CPU")
        report = {
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "simulated": False,
            "gpu": {
                "label": label if engine.device == "cuda" else "CPU (fallback, GPU не использовался)",
                "name_detected": detected or None, "device": engine.device, "compute_type": engine.compute_type,
                "vram_total_gb": round(engine.gpu_total_gb, 2) if engine.gpu_total_gb else None,
                "peak_vram_used_gb": round(guard.peak_vram_gb, 2) if engine.device == "cuda" else None,
                "peak_temp_c": guard.peak_temp_c or None,
                "safety_limits": {"max_vram_gb": args.max_vram_gb, "max_temp_c": args.max_temp_c},
                "safety_checks": guard.checks,
            },
            "engine": {
                "model": f"whisper-{args.model}", "library": f"faster-whisper {ver('faster-whisper')}",
                "vad": f"silero-vad {ver('silero-vad')}", "language_masking": list(ALLOWED_LANGS),
                "beam_size": 5, "batch_size": 1, "ctranslate2": ver("ctranslate2"), "torch": ver("torch"),
            },
            "dataset": {
                "name": "google/fleurs", "configs": ["kk_kz", "ru_ru"], "split": "test", "streaming": True,
                "per_language": args.per_lang, "speech_files": len(speech),
                "voice_16khz_files": len(speech) - n_tel, "telephony_8khz_files": n_tel,
                "no_speech_files": len(nospeech), "total_files": len(samples), "seed": args.seed,
                "telephony_degradation": "resample 16->8 kHz, Butterworth band-pass 300-3400 Hz (order 4), resample 8->16 kHz",
                "no_speech_generation": "10 x white noise -45 dBFS; 10 x PBX tones 425 Hz (answer / busy 0.35-0.35 s / ringback 1-4 s / "
                                        "congestion 0.175-0.175 s) + noise -50 dBFS, passed through the 8 kHz telephony channel",
            },
            "normalization": "lower-case, punctuation removed, yo->ye, whitespace collapsed (ТЗ п. 8.1); corpus-level WER/CER via jiwer",
            "metrics": {
                "wer_voice_pct": casc["wer_voice_pct"], "cer_voice_pct": casc["cer_voice_pct"],
                "wer_telephony_8khz_pct": casc["wer_telephony_8khz_pct"], "cer_telephony_8khz_pct": casc["cer_telephony_8khz_pct"],
                "hallucination_rate_baseline_pct": base["hallucination_rate_pct"],
                "hallucination_rate_cascade_pct": casc["hallucination_rate_pct"],
                "p95_latency_sec": casc["p95_latency_sec"], "p95_latency_baseline_sec": base["p95_latency_sec"],
            },
            "comparison": {"baseline": base, "cascade": casc},
            "by_language": by_language(results),
            "targets": {
                "wer_voice_pct": {"threshold": TARGETS["wer_voice_pct"], "passed": _lt(casc["wer_voice_pct"], TARGETS["wer_voice_pct"])},
                "wer_telephony_8khz_pct": {"threshold": TARGETS["wer_telephony_8khz_pct"], "passed": _lt(casc["wer_telephony_8khz_pct"], TARGETS["wer_telephony_8khz_pct"])},
                "hallucination_rate_pct": {"threshold": TARGETS["hallucination_rate_cascade_pct"], "passed": _lt(casc["hallucination_rate_pct"], TARGETS["hallucination_rate_cascade_pct"])},
                "der_pct": {"threshold": 15.0, "passed": None, "note": "не измерялся: диаризация вне рамок этого бенчмарка"},
            },
            "limitations": [
                "Небольшая выборка: резолюция доли галлюцинаций = 1/%d файла (%.1f п.п.)." % (len(nospeech), 100 / max(1, len(nospeech))),
                "Языковая маска выбирается на запись целиком: code-switching внутри одной записи не оценивается.",
                "Записи без речи синтетические (шум и гудки 425 Гц), а не записи реальных АТС.",
                "DER и извлечение полей CRM не измерялись.",
                "Цифры в тексте не нормализуются (ITN вне бенчмарка), что может завышать WER на FLEURS.",
            ],
            "samples": [{
                "id": r.sample.id, "kind": r.sample.kind, "condition": r.sample.condition, "lang": r.sample.lang,
                "duration_sec": round(r.sample.duration, 2), "source": r.sample.source, "reference": r.sample.reference,
                "baseline": {"text": r.baseline["text"], "language": r.baseline["language"], "latency_sec": round(r.baseline["latency_s"], 3)},
                "cascade": {"text": r.cascade["text"], "language": r.cascade["language"], "latency_sec": round(r.cascade["latency_s"], 3),
                            "speech_sec": round(r.cascade["speech_s"], 2)},
            } for r in results],
            "selection": "sample_1_kk: kk 16 kHz с минимальным WER каскада; sample_2_8khz: ru 8 kHz с минимальным WER каскада; "
                         "sample_3_beeps: гудок АТС, на котором baseline выдал текст, а каскад молчит (иначе — «занято»).",
        }

        real_samples = {
            "generated_at": report["generated_at"], "simulated": False, "gpu": report["gpu"]["label"],
            "model": report["engine"]["model"], "compute_type": engine.compute_type,
            "selection": report["selection"], "samples": export_samples(results, engine, args.frontend_dir),
        }

        args.out_dir.mkdir(parents=True, exist_ok=True)
        report_path = args.out_dir / "metrics_report.json"
        report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        console.print(f"[green]Report[/green] → {report_path}")
        if not args.no_frontend_export:
            data_dir = args.frontend_dir / "data"
            data_dir.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(report_path, data_dir / "metrics_report.json")
            (data_dir / "real_samples.json").write_text(json.dumps(real_samples, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            console.print(f"[green]Frontend[/green] → {data_dir}/metrics_report.json, real_samples.json, "
                          f"{args.frontend_dir / 'assets' / 'audio'}/*.wav ({len(real_samples['samples'])} шт.)")
        console.print("\n[bold green]Готово.[/bold green] Закоммитьте backend/benchmark/metrics_report.json, frontend/data и frontend/assets/audio.")
        return 0

    except GpuSafetyError as e:
        done = len(results)
        console.print(Panel(f"[bold red]ПРЕДОХРАНИТЕЛЬ GPU СРАБОТАЛ[/bold red]\n{e}\n\n"
                            f"Обработано записей до остановки: {done}. Модель выгружается, отчёт НЕ записан.\n"
                            "Дайте видеокарте остыть / закройте другие процессы с VRAM и запустите скрипт снова.",
                            border_style="red"))
        return 3
    except DataError as e:
        console.print(Panel(f"[bold red]Ошибка данных[/bold red]\n{e}", border_style="red"))
        return 2
    except KeyboardInterrupt:
        console.print("\n[yellow]Прервано пользователем. Выгружаю модель.[/yellow]")
        return 130
    finally:
        if engine is not None:
            engine.close()
        free_memory()


def _lt(value: Optional[float], thr: float) -> Optional[bool]:
    return None if value is None else bool(value < thr)


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Umai CRM ASR benchmark (real, RTX 4060 safe)")
    p.add_argument("--model", default="large-v3", help="модель faster-whisper (для отчёта используйте large-v3)")
    p.add_argument("--per-lang", type=int, default=15, help="записей FLEURS на язык (по умолчанию 15 -> 30 речевых)")
    p.add_argument("--nospeech", type=int, default=20, help="записей без речи (шум + гудки)")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--cpu", action="store_true", help="принудительно CPU/int8 (смоук-тест)")
    p.add_argument("--max-vram-gb", type=float, default=MAX_VRAM_GB)
    p.add_argument("--max-temp-c", type=float, default=MAX_TEMP_C)
    p.add_argument("--out-dir", type=Path, default=BENCH_DIR, help="куда писать metrics_report.json")
    p.add_argument("--frontend-dir", type=Path, default=ROOT / "frontend")
    p.add_argument("--no-frontend-export", action="store_true")
    return p.parse_args(argv)


if __name__ == "__main__":
    sys.exit(run(parse_args()))
