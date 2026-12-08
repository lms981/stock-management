# services/llm_service.py
# AI 분석(ai_service.py)에서 쓸 LLM 호출을 프로바이더별로 추상화한다. 토스/메리츠와 같은 패턴으로,
# 사용자가 개인 키를 등록하면 그 키를 쓰고 없으면 서버 기본 env 키로 폴백한다 (GEMINI만 기존 동작 유지
# 목적으로 폴백이 있고, ANTHROPIC/OPENAI는 서버 기본 키가 없으면 그냥 "키를 등록해달라"고 안내한다).
# OLLAMA는 키가 아니라 사용자가 등록한 base_url(자기 서버 주소)만 있으면 된다.
import os
import json
from typing import Any, Dict, List, Optional
from fastapi import HTTPException
import models, schemas, security
from http_utils import send_request

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1"
ANTHROPIC_VERSION = "2023-06-01"
OPENAI_BASE_URL = "https://api.openai.com/v1"

PROVIDERS = ("GEMINI", "ANTHROPIC", "OPENAI", "OLLAMA")

# GEMINI는 사용자가 아직 모델을 고르지 않았을 때 기존 동작(이 env 기본값)을 그대로 유지하기 위한
# 기본값이다. 다른 프로바이더는 모델을 하드코딩해서 추측하지 않고, 고르지 않았으면 call_llm이 안내만 한다.
DEFAULT_GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-flash-latest")


def resolve_provider_model(user: models.User) -> "tuple[str, Optional[str]]":
    """이 사용자가 AI 기능(포트폴리오 분석, 자연어 주문 등)에 쓸 프로바이더/모델을 결정한다.
    여러 기능이 같은 사용자 설정을 공유하므로 여기서 한 번만 정의한다."""
    provider = user.llm_provider or "GEMINI"
    model = user.llm_model or (DEFAULT_GEMINI_MODEL if provider == "GEMINI" else None)
    return provider, model


def _resolve_key(user: models.User, encrypted_field: str, env_var: str) -> Optional[str]:
    encrypted = getattr(user, encrypted_field, None)
    if encrypted:
        return security.decrypt_value(encrypted)
    return os.getenv(env_var)


def _clean_error_message(message: Any, fallback: str) -> str:
    """http_utils는 HTTP 에러 본문을 파싱 없이 raw text로 message에 담는데, 여기서 다루는 4개
    프로바이더 모두 그 본문이 JSON이고 실제 사람이 읽을 메시지는 한 단계 더 들어가 있다
    (Anthropic/OpenAI는 error.message, Ollama는 error가 문자열 그대로)."""
    if not isinstance(message, str):
        return fallback
    try:
        body = json.loads(message)
    except ValueError:
        return message[:300] if message.strip() else fallback
    if isinstance(body, dict):
        err = body.get("error")
        if isinstance(err, dict) and err.get("message"):
            return str(err["message"])
        if isinstance(err, str) and err:
            return err
        if body.get("message"):
            return str(body["message"])
    return fallback


def has_key(user: models.User, provider: str) -> bool:
    if provider == "GEMINI":
        return bool(user.gemini_api_key_encrypted)
    if provider == "ANTHROPIC":
        return bool(user.anthropic_api_key_encrypted)
    if provider == "OPENAI":
        return bool(user.openai_api_key_encrypted)
    return False


async def list_models(user: models.User, provider: str) -> List[schemas.LlmModelEntry]:
    """각 프로바이더의 "모델 목록" API를 그대로 호출한다. 모델 ID를 하드코딩해두면 새 모델이 나오거나
    기존 모델이 폐기될 때마다 틀어지므로, 사용자가 실제로 쓸 수 있는 모델을 그때그때 그대로 보여준다."""
    if provider == "GEMINI":
        key = _resolve_key(user, "gemini_api_key_encrypted", "GEMINI_API_KEY")
        if not key:
            raise HTTPException(status_code=400, detail="Gemini API 키가 등록되어 있지 않습니다.")
        result = await send_request(method="GET", url=f"{GEMINI_BASE_URL}/models", params={"key": key}, timeout=15.0)
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=502, detail=_clean_error_message(result.get("message"), "모델 목록을 가져오지 못했습니다."))
        models_raw = result.get("models", [])
        return [
            schemas.LlmModelEntry(id=m["name"].removeprefix("models/"), label=m.get("displayName"))
            for m in models_raw
            if "generateContent" in (m.get("supportedGenerationMethods") or [])
        ]

    if provider == "ANTHROPIC":
        key = _resolve_key(user, "anthropic_api_key_encrypted", "ANTHROPIC_API_KEY")
        if not key:
            raise HTTPException(status_code=400, detail="Anthropic(Claude) API 키가 등록되어 있지 않습니다.")
        result = await send_request(
            method="GET", url=f"{ANTHROPIC_BASE_URL}/models",
            headers={"x-api-key": key, "anthropic-version": ANTHROPIC_VERSION},
            timeout=15.0,
        )
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=502, detail=_clean_error_message(result.get("message"), "모델 목록을 가져오지 못했습니다."))
        return [schemas.LlmModelEntry(id=m["id"], label=m.get("display_name")) for m in result.get("data", [])]

    if provider == "OPENAI":
        key = _resolve_key(user, "openai_api_key_encrypted", "OPENAI_API_KEY")
        if not key:
            raise HTTPException(status_code=400, detail="OpenAI(GPT) API 키가 등록되어 있지 않습니다.")
        result = await send_request(
            method="GET", url=f"{OPENAI_BASE_URL}/models",
            headers={"Authorization": f"Bearer {key}"},
            timeout=15.0,
        )
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=502, detail=_clean_error_message(result.get("message"), "모델 목록을 가져오지 못했습니다."))
        return [schemas.LlmModelEntry(id=m["id"]) for m in result.get("data", [])]

    if provider == "OLLAMA":
        base_url = (user.ollama_base_url or "").rstrip("/")
        if not base_url:
            raise HTTPException(status_code=400, detail="Ollama 서버 주소가 등록되어 있지 않습니다.")
        result = await send_request(method="GET", url=f"{base_url}/api/tags", timeout=10.0)
        if result.get("status") == "ERROR":
            raise HTTPException(
                status_code=502,
                detail=_clean_error_message(result.get("message"), "Ollama 서버에 연결하지 못했습니다. 주소와 네트워크(Tailscale 등) 연결을 확인해주세요."),
            )
        return [schemas.LlmModelEntry(id=m["name"]) for m in result.get("models", [])]

    raise HTTPException(status_code=400, detail=f"알 수 없는 프로바이더입니다: {provider}")


async def call_llm(
    user: models.User, provider: str, model: Optional[str], system_instruction: str, prompt: str, json_mode: bool = False
) -> str:
    """json_mode=True면 프롬프트로 "JSON만 출력해"라고 부탁하는 것 말고, 프로바이더가 지원하는 네이티브
    JSON 강제 옵션을 같이 켠다. 특히 작은 로컬(Ollama) 모델은 지시문만으로는 형식을 잘 안 지켜서
    (예: 자연어 주문 파싱에서 예시 종목코드를 그대로 베끼는 문제), 이 옵션이 꽤 중요하다.
    프로바이더가 네이티브 JSON 모드를 지원하지 않으면(Anthropic) 조용히 무시된다."""
    if not model:
        raise HTTPException(status_code=400, detail="설정에서 사용할 LLM 모델을 먼저 선택해주세요.")

    if provider == "GEMINI":
        key = _resolve_key(user, "gemini_api_key_encrypted", "GEMINI_API_KEY")
        if not key:
            raise HTTPException(status_code=400, detail="Gemini API 키가 등록되어 있지 않습니다.")
        result = await send_request(
            method="POST", url=f"{GEMINI_BASE_URL}/models/{model}:generateContent",
            params={"key": key},
            json_body={
                "system_instruction": {"parts": [{"text": system_instruction}]},
                "contents": [{"parts": [{"text": prompt}]}],
                **({"generationConfig": {"responseMimeType": "application/json"}} if json_mode else {}),
            },
            timeout=30.0,
        )
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=502, detail=_clean_error_message(result.get("message"), "AI 분석 요청에 실패했습니다."))
        try:
            return result["candidates"][0]["content"]["parts"][0]["text"]
        except (KeyError, IndexError):
            raise HTTPException(status_code=502, detail="AI 응답을 해석하지 못했습니다.")

    if provider == "ANTHROPIC":
        key = _resolve_key(user, "anthropic_api_key_encrypted", "ANTHROPIC_API_KEY")
        if not key:
            raise HTTPException(status_code=400, detail="Anthropic(Claude) API 키가 등록되어 있지 않습니다.")
        result = await send_request(
            method="POST", url=f"{ANTHROPIC_BASE_URL}/messages",
            headers={"x-api-key": key, "anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json"},
            json_body={
                "model": model,
                "max_tokens": 2048,
                "system": system_instruction,
                "messages": [{"role": "user", "content": prompt}],
            },
            timeout=30.0,
        )
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=502, detail=_clean_error_message(result.get("message"), "AI 분석 요청에 실패했습니다."))
        try:
            return result["content"][0]["text"]
        except (KeyError, IndexError):
            raise HTTPException(status_code=502, detail="AI 응답을 해석하지 못했습니다.")

    if provider == "OPENAI":
        key = _resolve_key(user, "openai_api_key_encrypted", "OPENAI_API_KEY")
        if not key:
            raise HTTPException(status_code=400, detail="OpenAI(GPT) API 키가 등록되어 있지 않습니다.")
        result = await send_request(
            method="POST", url=f"{OPENAI_BASE_URL}/chat/completions",
            headers={"Authorization": f"Bearer {key}"},
            json_body={
                "model": model,
                "messages": [
                    {"role": "system", "content": system_instruction},
                    {"role": "user", "content": prompt},
                ],
                **({"response_format": {"type": "json_object"}} if json_mode else {}),
            },
            timeout=30.0,
        )
        if result.get("status") == "ERROR":
            raise HTTPException(status_code=502, detail=_clean_error_message(result.get("message"), "AI 분석 요청에 실패했습니다."))
        try:
            return result["choices"][0]["message"]["content"]
        except (KeyError, IndexError):
            raise HTTPException(status_code=502, detail="AI 응답을 해석하지 못했습니다.")

    if provider == "OLLAMA":
        base_url = (user.ollama_base_url or "").rstrip("/")
        if not base_url:
            raise HTTPException(status_code=400, detail="Ollama 서버 주소가 등록되어 있지 않습니다.")
        result = await send_request(
            method="POST", url=f"{base_url}/api/chat",
            json_body={
                "model": model,
                "messages": [
                    {"role": "system", "content": system_instruction},
                    {"role": "user", "content": prompt},
                ],
                "stream": False,
                **({"format": "json"} if json_mode else {}),
            },
            # 로컬/사내망 LLM이라 응답이 다른 프로바이더보다 느릴 수 있어 타임아웃을 넉넉히 둔다
            # (사용자가 다른 작업과 GPU를 같이 쓰고 있으면 더 오래 걸릴 수 있음).
            timeout=120.0,
        )
        if result.get("status") == "ERROR":
            raise HTTPException(
                status_code=502,
                detail=_clean_error_message(result.get("message"), "Ollama 서버에 연결하지 못했습니다. 주소와 네트워크(Tailscale 등) 연결을 확인해주세요."),
            )
        try:
            return result["message"]["content"]
        except (KeyError, TypeError):
            raise HTTPException(status_code=502, detail="AI 응답을 해석하지 못했습니다.")

    raise HTTPException(status_code=400, detail=f"알 수 없는 프로바이더입니다: {provider}")
