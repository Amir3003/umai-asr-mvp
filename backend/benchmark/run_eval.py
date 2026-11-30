#!/usr/bin/env python3
"""
Umai CRM — ASR Engine · скрипт воспроизводимого бенчмарка (ТЗ, раздел 8.1 «Порядок испытаний»).

Шаги испытаний:
  1. Загрузка тестовых корпусов Google FLEURS (kk_kz, ru_ru).
  2. Деградация до телефонного канала: 8 кГц, полосовой фильтр 300–3400 Гц, кодек μ-law.
  3. Прогон инференса (Whisper large-v3 + VAD-каскад) с прогресс-баром.
  4. Расчёт метрик: WER, CER, доля галлюцинаций на тишине, p95 latency.
  5. Сохранение отчёта в metrics_report.json.

ВАЖНО: в MVP-стенде скрипт работает в режиме СИМУЛЯЦИИ — реальный инференс не
выполняется, метрики — зафиксированные опорные значения демо-стенда. Поле
"simulated": true в отчёте это отражает. Для приёмочных испытаний подключите
боевой движок в `evaluate()`.

Запуск:
    python benchmark/run_eval.py
    python benchmark/run_eval.py --fast --output /tmp/report.json
"""

from __future__ import annotations

import argparse
import json
import time
from datetime import datetime, timezone
from pathlib import Path

from rich import box
from rich.console import Console
from rich.panel import Panel
from rich.progress import (
    BarColumn,
    MofNCompleteColumn,
    Progress,
    SpinnerColumn,
    TaskProgressColumn,
    TextColumn,
    TimeElapsedColumn,
    TimeRemainingColumn,
)
from rich.table import Table

console = Console()

# Опорные значения демо-стенда (см. ТЗ п. 8.1) — в симуляции возвращаются как есть.
REFERENCE_METRICS = {
    "wer_percent": 17.4,
    "cer_percent": 6.2,
    "hallucination_rate_silence_percent": 0.8,
    "latency_p95_sec": 2.1,
}

# Целевые пороги из ТЗ. Для CER и p95 в ТЗ порогов нет — не придумываем их.
TARGETS = {
    "wer_percent": ("< 18%", lambda v: v < 18.0),
    "hallucination_rate_silence_percent": ("< 1%", lambda v: v < 1.0),
}

DATASETS = [
    ("google/fleurs", "kk_kz", "test"),
    ("google/fleurs", "ru_ru", "test"),
]


def pause(seconds: float, fast: bool) -> None:
    if not fast:
        time.sleep(seconds)


def download_datasets(fast: bool) -> dict[str, int]:
    console.rule("[bold blue]1 / 4 · Датасеты")
    console.print("[bold]Downloading Google FLEURS (kk_kz, ru_ru)...[/bold]")
    sizes: dict[str, int] = {}
    with Progress(
        SpinnerColumn(),
        TextColumn("[progress.description]{task.description}"),
        BarColumn(bar_width=None),
        TaskProgressColumn(),
        TimeElapsedColumn(),
        console=console,
        transient=False,
    ) as progress:
        for name, subset, split in DATASETS:
            n_utt = 400 if subset == "kk_kz" else 382
            task = progress.add_task(f"{name} [cyan]{subset}[/cyan]/{split}", total=n_utt)
            for _ in range(n_utt):
                progress.advance(task)
                pause(0.0025, fast)
            sizes[subset] = n_utt
    console.print(f"[green]OK[/green] · kk_kz: {sizes['kk_kz']} · ru_ru: {sizes['ru_ru']} · итого {sum(sizes.values())} реплик\n")
    return sizes


def degrade_to_telephony(total: int, fast: bool) -> None:
    console.rule("[bold blue]2 / 4 · Телефонная деградация")
    console.print("[bold]Applying 8kHz telephony degradation (300-3400Hz bandpass, μ-law codec)...[/bold]")
    steps = ["resample 16 kHz → 8 kHz", "bandpass 300–3400 Hz", "μ-law encode/decode (G.711)", "loudness normalisation"]
    with Progress(
        SpinnerColumn(),
        TextColumn("[progress.description]{task.description}"),
        BarColumn(bar_width=None),
        MofNCompleteColumn(),
        console=console,
    ) as progress:
        for step in steps:
            task = progress.add_task(step, total=total)
            chunk = max(1, total // 40)
            done = 0
            while done < total:
                n = min(chunk, total - done)
                progress.advance(task, n)
                done += n
                pause(0.004, fast)
    console.print("[green]OK[/green] · сформирован 8 кГц набор «telephony»\n")


def evaluate(total: int, fast: bool) -> dict[str, float]:
    """Заглушка инференса. В боевом контуре здесь вызывается ASR-пайплайн и считаются jiwer-метрики."""
    console.rule("[bold blue]3 / 4 · Инференс")
    console.print("[dim]Whisper large-v3 · compute_type=int8_float16 · VAD cascade ON[/dim]")
    with Progress(
        SpinnerColumn(),
        TextColumn("[progress.description]{task.description}"),
        BarColumn(bar_width=None),
        TaskProgressColumn(),
        MofNCompleteColumn(),
        TimeElapsedColumn(),
        TimeRemainingColumn(),
        console=console,
    ) as progress:
        groups = [
            ("Голосовые (16 кГц)", total),
            ("Звонки (8 кГц)", total),
            ("Тишина / гудки АТС", 120),
        ]
        for label, n in groups:
            task = progress.add_task(f"Inference · {label}", total=n)
            for _ in range(n):
                progress.advance(task)
                pause(0.0035, fast)
    console.print()
    return dict(REFERENCE_METRICS)


def render_report(metrics: dict[str, float]) -> None:
    console.rule("[bold blue]4 / 4 · Результаты")
    table = Table(
        title="Umai CRM · ASR Benchmark",
        caption="FLEURS kk_kz + ru_ru · 8 kHz telephony",
        box=box.ROUNDED,
        header_style="bold white on blue",
        title_style="bold",
        show_lines=False,
    )
    table.add_column("Метрика", style="bold")
    table.add_column("Значение", justify="right")
    table.add_column("Цель ТЗ", justify="center")
    table.add_column("Статус", justify="center")

    rows = [
        ("WER (Words Error Rate)", "wer_percent", f"{metrics['wer_percent']:.1f}%"),
        ("CER (Character Error Rate)", "cer_percent", f"{metrics['cer_percent']:.1f}%"),
        (
            "Hallucination Rate на тишине",
            "hallucination_rate_silence_percent",
            f"{metrics['hallucination_rate_silence_percent']:.1f}%",
        ),
        ("p95 Latency", "latency_p95_sec", f"{metrics['latency_p95_sec']:.1f}s"),
    ]
    for label, key, shown in rows:
        target = TARGETS.get(key)
        if target:
            target_label, check = target
            status = "[bold green]PASS[/bold green]" if check(metrics[key]) else "[bold red]FAIL[/bold red]"
        else:
            target_label, status = "—", "[dim]info[/dim]"
        table.add_row(label, shown, target_label, status)

    console.print(table)


def save_report(metrics: dict[str, float], sizes: dict[str, int], output: Path, seed: int) -> None:
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "simulated": True,
        "note": "Симуляция MVP-стенда: опорные значения, реальный инференс не выполнялся.",
        "engine": {"model": "whisper-large-v3", "compute_type": "int8_float16", "vad": "silero"},
        "datasets": [{"name": "google/fleurs", "subset": s, "utterances": n} for s, n in sizes.items()],
        "degradation": {"sample_rate_hz": 8000, "bandpass_hz": [300, 3400], "codec": "mu-law"},
        "seed": seed,
        "metrics": {
            "wer_percent": metrics["wer_percent"],
            "cer_percent": metrics["cer_percent"],
            "hallucination_rate_silence_percent": metrics["hallucination_rate_silence_percent"],
            "latency_p95_sec": metrics["latency_p95_sec"],
        },
        "targets": {
            "wer_percent": {"threshold": 18.0, "passed": metrics["wer_percent"] < 18.0},
            "hallucination_rate_silence_percent": {
                "threshold": 1.0,
                "passed": metrics["hallucination_rate_silence_percent"] < 1.0,
            },
        },
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    console.print(f"\n[green]Report saved[/green] → [bold]{output}[/bold]")


def main() -> None:
    parser = argparse.ArgumentParser(description="Umai CRM ASR benchmark (simulation)")
    parser.add_argument("--output", type=Path, default=Path("metrics_report.json"), help="путь к отчёту (по умолчанию ./metrics_report.json)")
    parser.add_argument("--fast", action="store_true", help="без искусственных задержек (CI)")
    parser.add_argument("--seed", type=int, default=42, help="seed воспроизводимости (записывается в отчёт)")
    args = parser.parse_args()

    console.print(
        Panel.fit(
            "[bold]Umai CRM · ASR Engine[/bold]\nТЗ §8.1 «Порядок испытаний» · режим: [yellow]SIMULATION[/yellow]",
            border_style="blue",
        )
    )
    sizes = download_datasets(args.fast)
    degrade_to_telephony(sum(sizes.values()), args.fast)
    metrics = evaluate(sizes["kk_kz"], args.fast)
    render_report(metrics)
    console.print("[dim]Значения симулируются; для приёмки подключите боевой пайплайн в evaluate().[/dim]")
    save_report(metrics, sizes, args.output, args.seed)


if __name__ == "__main__":
    main()
