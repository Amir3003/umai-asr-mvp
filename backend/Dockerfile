FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    COMPUTE_TYPE=int8_float16

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .

# Запуск без root; /app доступен на запись для metrics_report.json
RUN useradd --create-home --uid 10001 asr && chown -R asr:asr /app
USER asr

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2).status == 200 else 1)"

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
