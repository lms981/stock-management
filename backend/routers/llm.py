# backend/routers/llm.py
from fastapi import APIRouter, Depends, Query, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from services import auth_service, llm_service
import schemas, security, models

router = APIRouter(prefix="/api/v1/llm", tags=["llm"])


def _to_settings(user: models.User) -> schemas.LlmSettingsResponse:
    return schemas.LlmSettingsResponse(
        provider=user.llm_provider or "GEMINI",
        model=user.llm_model,
        hasAnthropicKey=bool(user.anthropic_api_key_encrypted),
        hasOpenaiKey=bool(user.openai_api_key_encrypted),
        hasGeminiKey=bool(user.gemini_api_key_encrypted),
        ollamaBaseUrl=user.ollama_base_url,
    )


@router.get("/settings", response_model=schemas.LlmSettingsResponse)
def read_settings(current_user: models.User = Depends(auth_service.get_current_user)):
    return _to_settings(current_user)


# AI 분석에 쓸 프로바이더/모델 선택 (사용자별로 기억됨)
@router.put("/settings", response_model=schemas.LlmSettingsResponse)
def update_settings(
    payload: schemas.LlmSettingsUpdate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    if payload.provider is not None:
        current_user.llm_provider = payload.provider
    if payload.model is not None:
        current_user.llm_model = payload.model
    db.commit()
    db.refresh(current_user)
    return _to_settings(current_user)


_KEY_FIELDS = {
    "anthropic": "anthropic_api_key_encrypted",
    "openai": "openai_api_key_encrypted",
    "gemini": "gemini_api_key_encrypted",
}


@router.put("/keys/{provider}", response_model=schemas.LlmSettingsResponse)
def update_key(
    provider: str,
    payload: schemas.LlmKeyUpdate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    field = _KEY_FIELDS.get(provider)
    if not field:
        raise HTTPException(status_code=400, detail=f"알 수 없는 프로바이더입니다: {provider}")
    setattr(current_user, field, security.encrypt_value(payload.api_key))
    db.commit()
    db.refresh(current_user)
    return _to_settings(current_user)


@router.delete("/keys/{provider}", response_model=schemas.LlmSettingsResponse)
def clear_key(
    provider: str,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    field = _KEY_FIELDS.get(provider)
    if not field:
        raise HTTPException(status_code=400, detail=f"알 수 없는 프로바이더입니다: {provider}")
    setattr(current_user, field, None)
    db.commit()
    db.refresh(current_user)
    return _to_settings(current_user)


@router.put("/ollama", response_model=schemas.LlmSettingsResponse)
def update_ollama_base_url(
    payload: schemas.OllamaBaseUrlUpdate,
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    current_user.ollama_base_url = payload.base_url.strip()
    db.commit()
    db.refresh(current_user)
    return _to_settings(current_user)


@router.delete("/ollama", response_model=schemas.LlmSettingsResponse)
def clear_ollama_base_url(
    current_user: models.User = Depends(auth_service.get_current_user),
    db: Session = Depends(get_db),
):
    current_user.ollama_base_url = None
    db.commit()
    db.refresh(current_user)
    return _to_settings(current_user)


# 프로바이더가 실제로 지원하는 모델 목록을 그 프로바이더 API에서 그대로 가져온다 (하드코딩하면
# 모델이 추가/폐기될 때마다 틀어짐). Ollama는 이 호출 자체가 "연결 테스트"도 된다.
@router.get("/models", response_model=schemas.LlmModelsResponse)
async def read_models(
    provider: str = Query(..., pattern="^(GEMINI|ANTHROPIC|OPENAI|OLLAMA)$"),
    current_user: models.User = Depends(auth_service.get_current_user),
):
    models_list = await llm_service.list_models(current_user, provider)
    return schemas.LlmModelsResponse(models=models_list)
