FROM python:3.13-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/
COPY index.html ./index.html

RUN adduser --disabled-password --gecos "" --uid 1000 appuser \
    && chown -R appuser:appuser /app
USER appuser

ENV TRITONAI_MODEL="api-glm-5.3-flash"
ENV TRITONAI_BASE_URL="https://tritonai-api.ucsd.edu/v1"
ENV RATE_LIMIT="20"
ENV RATE_LIMIT_WINDOW_MS="900000"
ENV TRUST_PROXY="false"

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD sh -c "python -c 'import os, urllib.request; urllib.request.urlopen(\"http://localhost:\" + os.getenv(\"PORT\", \"8000\") + \"/api/health\")'" || exit 1

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
