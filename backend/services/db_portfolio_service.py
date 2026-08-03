import datetime
from sqlalchemy.orm import Session
from fastapi import HTTPException
from typing import List, Optional
import models
import schemas
from services.portfolio_service import sync_toss_portfolio
from services import fx_service, classification_service
from toss_client import TossTokenManager


def _to_krw(amount: float, currency: str, usd_krw_rate: float) -> float:
    return amount * usd_krw_rate if currency == "USD" else amount


def _group_name(db: Session, group_id: Optional[int]) -> Optional[str]:
    if group_id is None:
        return None
    group = db.query(models.HoldingGroup).filter(models.HoldingGroup.id == group_id).first()
    return group.name if group else None


# 자산 -> 수익률 포함 응답 스키마 변환 (원화 환산 + 종목 분류 + 사용자 정의 그룹 포함)
def _to_summary(
    asset: models.Asset,
    usd_krw_rate: float,
    classification: Optional[models.SymbolClassification] = None,
    group_name: Optional[str] = None,
) -> schemas.AssetSummaryResponse:
    purchase_amount = asset.quantity * asset.average_purchase_price
    eval_amount = asset.quantity * asset.last_price
    profit_loss = eval_amount - purchase_amount
    profit_rate = (profit_loss / purchase_amount * 100) if purchase_amount > 0 else 0.0

    purchase_amount_krw = _to_krw(purchase_amount, asset.currency, usd_krw_rate)
    eval_amount_krw = _to_krw(eval_amount, asset.currency, usd_krw_rate)

    return schemas.AssetSummaryResponse(
        id=asset.id,
        symbol=asset.symbol,
        name=asset.name,
        quantity=asset.quantity,
        manualQuantity=asset.manual_quantity or 0.0,
        averagePurchasePrice=round(asset.average_purchase_price, 2),
        lastPrice=asset.last_price,
        dailyChangeRate=asset.daily_change_rate,
        totalPurchaseAmount=round(purchase_amount, 2),
        totalEvaluationAmount=round(eval_amount, 2),
        totalProfitLoss=round(profit_loss, 2),
        profitRate=round(profit_rate, 2),
        currency=asset.currency,
        source=asset.source,
        purchaseAmountKrw=round(purchase_amount_krw, 2),
        evaluationAmountKrw=round(eval_amount_krw, 2),
        profitLossKrw=round(eval_amount_krw - purchase_amount_krw, 2),
        assetType=classification.asset_type if classification else "UNKNOWN",
        sector=classification.sector if classification else None,
        benchmarkIndex=classification.benchmark_index if classification else None,
        logoUrl=classification.logo_url if classification else None,
        strategyTags=classification_service._str_to_tags(classification.strategy_tags) if classification else [],
        classificationSource=classification.source if classification else "API",
        groupId=asset.group_id,
        groupName=group_name,
    )


# 1. 토스 API 동기화 및 DB 업데이트 함수
async def db_sync_toss_portfolio(db: Session, user_id: int, manager: Optional[TossTokenManager] = None):
    toss_result = await sync_toss_portfolio(manager=manager)

    if toss_result.get("status") != "SUCCESS":
        return {"status": "ERROR", "message": "Failed to fetch Toss portfolio"}

    raw_items = toss_result.get("data", [])
    existing_assets = db.query(models.Asset).filter(models.Asset.user_id == user_id).all()
    asset_map = {asset.symbol: asset for asset in existing_assets}

    for t_item in raw_items:
        symbol = t_item.get("symbol")
        t_qty = float(t_item.get("quantity", 0))
        t_avg_price = float(t_item.get("averagePurchasePrice", 0))
        last_price = float(t_item.get("lastPrice", 0))
        # 토스가 종목별로 내려주는 실제 거래 통화 (해외주식은 USD)
        t_currency = t_item.get("currency") or "KRW"
        # 일간 손익률 - 소수비율(0.0141)로 내려오므로 퍼센트로 변환. 없으면 null 유지
        daily_rate_raw = t_item.get("dailyProfitLoss", {}).get("rate")
        daily_change_rate = float(daily_rate_raw) * 100 if daily_rate_raw is not None else None

        if symbol in asset_map:
            db_asset = asset_map[symbol]
            m_qty = db_asset.manual_quantity or 0.0
            m_price = db_asset.manual_purchase_price or 0.0

            # 토스 수량 + 수동 수량 합산
            total_qty = t_qty + m_qty

            if total_qty > 0:
                # (토스총액 + 수동총액) / 전체수량
                weighted_avg = ((t_qty * t_avg_price) + (m_qty * m_price)) / total_qty
                db_asset.quantity = total_qty
                db_asset.average_purchase_price = weighted_avg

            db_asset.last_price = last_price
            db_asset.daily_change_rate = daily_change_rate
            db_asset.currency = t_currency
            db_asset.source = "MIXED" if m_qty > 0 else "TOSS"

        else:
            # 토스에만 있는 신규 종목
            new_asset = models.Asset(
                user_id=user_id,
                symbol=symbol,
                name=t_item.get("name"),
                quantity=t_qty,
                average_purchase_price=t_avg_price,
                last_price=last_price,
                daily_change_rate=daily_change_rate,
                source="TOSS",
                manual_quantity=0.0,
                manual_purchase_price=0.0,
                currency=t_currency
            )
            db.add(new_asset)

    # 위 루프는 raw_items(현재 토스 보유 종목)만 순회해서, 전량 매도돼 토스 목록에서 사라진 종목은
    # 갱신도 삭제도 안 되고 옛날 수량 그대로 DB에 남아있는 문제가 있었다. TOSS/MIXED 소스인 기존 자산 중
    # 이번 응답에 없는 것들을 여기서 별도로 정리한다 (MANUAL 전용 자산은 애초에 토스 조회 대상이 아니므로 그대로 둔다).
    raw_symbols = {t_item.get("symbol") for t_item in raw_items}
    for symbol, db_asset in asset_map.items():
        if symbol in raw_symbols or db_asset.source not in ("TOSS", "MIXED"):
            continue
        m_qty = db_asset.manual_quantity or 0.0
        m_price = db_asset.manual_purchase_price or 0.0
        if m_qty > 0:
            # 수동 등록분은 남아있으니 그것만 남기고 순수 수동 자산으로 되돌림
            db_asset.quantity = m_qty
            db_asset.average_purchase_price = m_price
            db_asset.source = "MANUAL"
            db_asset.daily_change_rate = None
        else:
            db.delete(db_asset)

    db.query(models.User).filter(models.User.id == user_id).update({"last_toss_sync_at": datetime.datetime.utcnow()})
    db.commit()

    return {"status": "SUCCESS", "message": "동기화 완료"}


# 2. 수동 자산 추가 - 오직 manual_ 필드만 갱신
async def create_manual_asset(db: Session, asset_data: schemas.ManualAssetCreate, user_id: int) -> schemas.AssetSummaryResponse:
    existing_asset = db.query(models.Asset).filter(
        models.Asset.user_id == user_id,
        models.Asset.symbol == asset_data.symbol
    ).first()

    if existing_asset:
        # 기존 수동 수량/평단가와 새로 들어온 수동 수량/평단가 가중평균
        old_m_qty = existing_asset.manual_quantity or 0.0
        old_m_price = existing_asset.manual_purchase_price or 0.0

        add_qty = asset_data.quantity
        add_price = asset_data.averagePurchasePrice

        new_m_qty = old_m_qty + add_qty
        existing_asset.manual_purchase_price = ((old_m_qty * old_m_price) + (add_qty * add_price)) / new_m_qty
        existing_asset.manual_quantity = new_m_qty

        # 토스 보유분 = 현재 총수량 - 기존 수동수량, 이를 기준으로 총합 재계산
        toss_qty = max(0.0, existing_asset.quantity - old_m_qty)
        toss_price = existing_asset.average_purchase_price

        total_qty = toss_qty + new_m_qty
        if total_qty > 0:
            existing_asset.average_purchase_price = (
                (toss_qty * toss_price) + (new_m_qty * existing_asset.manual_purchase_price)
            ) / total_qty
            existing_asset.quantity = total_qty

        if asset_data.lastPrice:
            existing_asset.last_price = asset_data.lastPrice

        existing_asset.source = "MIXED" if toss_qty > 0 else "MANUAL"

        db.commit()
        db.refresh(existing_asset)
        rate, _ = await fx_service.get_usd_krw_rate()
        classification = await classification_service.get_or_fetch_classification(db, existing_asset.symbol)
        return _to_summary(existing_asset, rate, classification, _group_name(db, existing_asset.group_id))

    else:
        # DB에 아예 없던 종목을 순수 수동으로 추가하는 경우
        db_asset = models.Asset(
            user_id=user_id,
            symbol=asset_data.symbol,
            name=asset_data.name,
            quantity=asset_data.quantity,
            average_purchase_price=asset_data.averagePurchasePrice,
            manual_quantity=asset_data.quantity,
            manual_purchase_price=asset_data.averagePurchasePrice,
            last_price=asset_data.lastPrice or asset_data.averagePurchasePrice,
            currency=asset_data.currency or "KRW",
            source="MANUAL"
        )
        db.add(db_asset)
        db.commit()
        db.refresh(db_asset)
        rate, _ = await fx_service.get_usd_krw_rate()
        classification = await classification_service.get_or_fetch_classification(db, db_asset.symbol)
        return _to_summary(db_asset, rate, classification)


# 순수 수동(MANUAL) 자산의 현재가/평단가를 직접 덮어쓴다 - 토스 API로 가격이 안 들어오는 자산이라
# 사용자가 직접 최신화할 수 있게 하기 위함. MIXED(토스+수동 혼합)는 평단가가 가중평균이라 직접 덮어쓰면
# 의미가 어긋나므로 대상에서 제외한다.
async def update_manual_asset(db: Session, user_id: int, symbol: str, payload: schemas.ManualAssetUpdate) -> schemas.AssetSummaryResponse:
    asset = db.query(models.Asset).filter(
        models.Asset.user_id == user_id,
        models.Asset.symbol == symbol
    ).first()

    if not asset:
        raise HTTPException(status_code=404, detail="자산을 찾을 수 없습니다.")
    if asset.source != "MANUAL":
        raise HTTPException(status_code=400, detail="토스 연동분이 섞인 자산은 현재가/평단가를 직접 수정할 수 없습니다.")

    if payload.lastPrice is not None:
        asset.last_price = payload.lastPrice
    if payload.averagePurchasePrice is not None:
        asset.average_purchase_price = payload.averagePurchasePrice
        asset.manual_purchase_price = payload.averagePurchasePrice

    db.commit()
    db.refresh(asset)
    rate, _ = await fx_service.get_usd_krw_rate()
    classification = await classification_service.get_or_fetch_classification(db, asset.symbol)
    return _to_summary(asset, rate, classification, _group_name(db, asset.group_id))


# 3. 수동 자산 차감 - 오직 manual_quantity만 차감
async def reduce_manual_asset(db: Session, user_id: int, symbol: str, reduce_qty: float) -> schemas.ManualAssetDeleteResponse:
    asset = db.query(models.Asset).filter(
        models.Asset.user_id == user_id,
        models.Asset.symbol == symbol
    ).first()

    if not asset or (asset.manual_quantity or 0) <= 0:
        raise HTTPException(status_code=400, detail="차감할 수 있는 수동 자산이 없습니다.")

    if reduce_qty <= 0:
        raise HTTPException(status_code=400, detail="차감 수량은 0보다 커야 합니다.")

    if reduce_qty > asset.manual_quantity:
        raise HTTPException(status_code=400, detail="수동 수량보다 크게 차감할 수 없습니다.")

    old_m_qty = asset.manual_quantity
    toss_qty = max(0.0, asset.quantity - old_m_qty)

    # 수동 수량 차감
    asset.manual_quantity -= reduce_qty
    asset.quantity = max(0.0, asset.quantity - reduce_qty)

    deleted = False
    if asset.manual_quantity <= 1e-9:
        asset.manual_quantity = 0.0
        asset.manual_purchase_price = 0.0
        if asset.source == "MANUAL" or toss_qty <= 0:
            db.delete(asset)
            deleted = True
        else:
            asset.source = "TOSS"
    else:
        asset.source = "MIXED" if toss_qty > 0 else "MANUAL"

    db.commit()

    if deleted:
        return schemas.ManualAssetDeleteResponse(status="SUCCESS", message="자산이 삭제되었습니다.", asset=None)

    db.refresh(asset)
    rate, _ = await fx_service.get_usd_krw_rate()
    classification = await classification_service.get_or_fetch_classification(db, asset.symbol)
    return schemas.ManualAssetDeleteResponse(
        status="SUCCESS",
        message="수동 자산 수량이 차감되었습니다.",
        asset=_to_summary(asset, rate, classification, _group_name(db, asset.group_id))
    )


# 4. 전체 자산 목록 조회 (원화 환산 + 종목 분류 + 사용자 정의 그룹 포함)
async def get_user_assets(db: Session, user_id: int) -> List[schemas.AssetSummaryResponse]:
    assets = db.query(models.Asset).filter(models.Asset.user_id == user_id).all()
    rate, _ = await fx_service.get_usd_krw_rate()
    classifications = {
        symbol: await classification_service.get_or_fetch_classification(db, symbol)
        for symbol in {asset.symbol for asset in assets}
    }
    groups = db.query(models.HoldingGroup).filter(models.HoldingGroup.user_id == user_id).all()
    group_names = {g.id: g.name for g in groups}
    return [
        _to_summary(asset, rate, classifications.get(asset.symbol), group_names.get(asset.group_id))
        for asset in assets
    ]


# 5. 종목을 사용자 정의 그룹에 배정하거나(groupId 지정) 미분류로 되돌린다(groupId=None)
async def assign_asset_group(db: Session, user_id: int, asset_id: int, group_id: Optional[int]) -> schemas.AssetSummaryResponse:
    asset = db.query(models.Asset).filter(models.Asset.id == asset_id, models.Asset.user_id == user_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="자산을 찾을 수 없습니다.")

    if group_id is not None:
        group = db.query(models.HoldingGroup).filter(
            models.HoldingGroup.id == group_id, models.HoldingGroup.user_id == user_id
        ).first()
        if not group:
            raise HTTPException(status_code=404, detail="그룹을 찾을 수 없습니다.")

    asset.group_id = group_id
    db.commit()
    db.refresh(asset)

    rate, _ = await fx_service.get_usd_krw_rate()
    classification = await classification_service.get_or_fetch_classification(db, asset.symbol)
    return _to_summary(asset, rate, classification, _group_name(db, asset.group_id))


def test(db: Session):
    assets = db.query(models.Asset).all()
    for asset in assets:
        print(f"ID: {asset.id} | 종목: {asset.name}({asset.symbol}) | 수량: {asset.quantity} | 평단가: {asset.average_purchase_price}")
    return assets
