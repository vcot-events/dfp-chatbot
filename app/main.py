import asyncio
import json
import os
import time
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

MODEL = os.getenv("TRITONAI_MODEL", "api-glm-5.3-flash")
API_URL = os.getenv("TRITONAI_BASE_URL", "https://tritonai-api.ucsd.edu/v1")
API_KEY = os.getenv("TRITONAI_API_KEY", "")
RATE_LIMIT = int(os.getenv("RATE_LIMIT", "20"))
RATE_LIMIT_WINDOW_MS = int(os.getenv("RATE_LIMIT_WINDOW_MS", "900000"))
TRUST_PROXY = os.getenv("TRUST_PROXY", "false").lower() in {"1", "true", "yes"}
ALLOWED_ORIGIN = os.getenv("ALLOWED_ORIGIN", "https://vcot-events.github.io/dfp-chatbot").strip()

if not API_KEY:
    raise RuntimeError("TRITONAI_API_KEY must be set in the deployment environment")

CONTRACT = json.loads((Path(__file__).parent / "ai-contract.json").read_text())
SYSTEM_PROMPT = CONTRACT["prompt"]


def validate_interpretation(value):
    if (not isinstance(value, dict) or set(value) != {"intent", "program", "needsConfirmation"}
        or value["intent"] not in CONTRACT["intents"]
        or value["program"] not in [None, "staff", "faculty", "student"]
        or type(value["needsConfirmation"]) is not bool):
        raise ValueError("Invalid AI interpretation")
    return value


app = FastAPI(title="Dialogue for Peace Info Chatbot")

if ALLOWED_ORIGIN:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[ALLOWED_ORIGIN],
        allow_methods=["POST"],
        allow_headers=["Content-Type"],
    )


class RateLimiter:
    def __init__(self, limit: int, window_ms: int):
        self.limit = limit
        self.window_ms = window_ms
        self.buckets: dict[str, tuple[int, int]] = {}
        self.lock = asyncio.Lock()

    async def check(self, ip: str) -> tuple[bool, int]:
        now_ms = int(time.time() * 1000)
        async with self.lock:
            count, reset_at = self.buckets.get(ip, (0, now_ms + self.window_ms))
            if reset_at <= now_ms:
                count, reset_at = 0, now_ms + self.window_ms
            count += 1
            self.buckets[ip] = (count, reset_at)
            if len(self.buckets) > 10000:
                self.buckets = {
                    key: value for key, value in self.buckets.items()
                    if value[1] > now_ms
                }
            retry_after = max(1, (reset_at - now_ms + 999) // 1000)
            return count <= self.limit, retry_after


rate_limiter = RateLimiter(RATE_LIMIT, RATE_LIMIT_WINDOW_MS)


def client_ip(request: Request) -> str:
    if TRUST_PROXY:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",", 1)[0].strip()
    return request.client.host if request.client else "unknown"


def sanitize_history(history: object) -> list[dict[str, str]]:
    if not isinstance(history, list):
        return []
    cleaned: list[dict[str, str]] = []
    for item in history[-8:]:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        content = item.get("content")
        if role not in {"user", "assistant"} or not isinstance(content, str):
            continue
        cleaned.append({"role": role, "content": content[:4000]})
    return cleaned


@app.get("/api/health")
async def health() -> dict[str, bool]:
    return {"ok": True}


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(Path(__file__).resolve().parent.parent / "index.html")


@app.post("/api/chat")
async def chat(request: Request):
    limited, retry_after = await rate_limiter.check(client_ip(request))
    if not limited:
        return JSONResponse(
            status_code=429,
            headers={"Retry-After": str(retry_after)},
            content={"error": f"Too many requests. Please try again in {retry_after} seconds."},
        )

    try:
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > 12000:
                raise HTTPException(status_code=413, detail="Request too large.")
        payload = json.loads(body)
    except (json.JSONDecodeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid request body.")

    if not isinstance(payload, dict) or not isinstance(payload.get("message"), str):
        raise HTTPException(status_code=400, detail="A message is required.")
    message = payload["message"].strip()
    if not message:
        raise HTTPException(status_code=400, detail="A message is required.")
    if len(message) > 2000:
        raise HTTPException(status_code=413, detail="Message is too long.")

    context = payload.get("context") if isinstance(payload.get("context"), dict) else {}
    active_program = context.get("program")
    if active_program not in ["staff", "faculty", "student"]:
        active_program = None
    pending_intent = context.get("pendingIntent")
    if pending_intent not in ["requirements", "applications", "benefits", "commitment", "overview"]:
        pending_intent = None
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": json.dumps({"message": message, "context": {"program": active_program, "pendingIntent": pending_intent}})},
    ]

    async with httpx.AsyncClient(timeout=45) as client:
        try:
            response = await client.post(
                f"{API_URL}/chat/completions",
                headers={
                    "Authorization": f"Bearer {API_KEY}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": MODEL,
                    "temperature": 0.2,
                    "max_tokens": 1200,
                    "messages": messages,
                },
            )
            response.raise_for_status()
            result = response.json()
            reply = result.get("choices", [{}])[0].get("message", {}).get("content")
        except (httpx.HTTPStatusError, httpx.RequestError, ValueError, KeyError, IndexError, TypeError, AttributeError):
            raise HTTPException(status_code=502, detail="The AI Gateway could not complete this request.")

    if not isinstance(reply, str) or not reply.strip():
        raise HTTPException(status_code=502, detail="The AI Gateway returned an empty response.")

    try:
        interpretation = validate_interpretation(json.loads(reply))
    except (ValueError, TypeError):
        raise HTTPException(status_code=502, detail="The AI Gateway returned an invalid interpretation.")
    return {**interpretation, "engine": "tritonai", "model": MODEL}
