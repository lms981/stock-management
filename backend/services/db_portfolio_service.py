from sqlalchemy.orm import Session
from fastapi import HTTPException
from typing import List, Dict, Any
import models
import schemas
from services.portfolio_service import sync_toss_portfolio


# 1. 토스 API 동기화 및 DB 업데이트 함수
async def db_sync_toss_portfolio(db: Session, user_id: int = 1):
    toss_result = await sync_toss_portfolio()
# 🌟 원인 파악용 터미널 출력
    print("==========================================")
    print("1. 토스 API 응답 결과:", toss_result)
    raw_items = toss_result.get("data", [])
    print("2. 가져온 아이템 개수:", len(raw_items))
    print("==========================================")

    if toss_result.get("status") != "SUCCESS":
        return {"status": "ERROR", "message": "Failed to fetch Toss portfolio"}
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
                source="TOSS",
                manual_quantity=0.0,
                manual_purchase_price=0.0,
                currency="KRW"
            )
            db.add(new_asset)

    db.commit()
    return {"status": "SUCCESS", "message": "동기화 완료"}


# [수동 자산 추가] - 오직 manual_ 필드만 갱신
def create_manual_asset(db: Session, asset_data: schemas.ManualAssetCreate, user_id: int = 1):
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

        if new_m_qty > 0:
            existing_asset.manual_purchase_price = ((old_m_qty * old_m_price) + (add_qty * add_price)) / new_m_qty
            existing_asset.manual_quantity = new_m_qty

        db.commit()
        db.refresh(existing_asset)
        return existing_asset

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
        return db_asset


# [수동 자산 차감] - 오직 manual_quantity만 차감
def reduce_manual_asset(db: Session, user_id: int, symbol: str, reduce_qty: float):
    asset = db.query(models.Asset).filter(
        models.Asset.user_id == user_id, 
        models.Asset.symbol == symbol
    ).first()

    if not asset or (asset.manual_quantity or 0) <= 0:
        raise HTTPException(status_code=400, detail="차감할 수 있는 수동 자산이 없습니다.")

    if reduce_qty > asset.manual_quantity:
        raise HTTPException(status_code=400, detail="수동 수량보다 크게 차감할 수 없습니다.")

    # 수동 수량 차감
    asset.manual_quantity -= reduce_qty

    # 수동 수량이 0이 되었고, 토스에도 없는 순수 MANUAL 종목이면 삭제
    if asset.manual_quantity <= 0:
        asset.manual_quantity = 0.0
        asset.manual_purchase_price = 0.0
        if asset.source == "MANUAL":
            db.delete(asset)

    db.commit()
    return {"status": "SUCCESS"}

# 4. 전체 자산 목록 조회
def get_user_assets(db: Session, user_id: int = 1):
    return db.query(models.Asset).filter(models.Asset.user_id == user_id).all()

# from sqlalchemy.orm import Session
# import schemas  # Pydantic 스키마 정의 모듈
# import models   # SQLAlchemy DB 모델 정의 모듈 (가정)
# from services.portfolio_service import sync_toss_portfolio

# # async def db_sync_toss_portfolio(db: Session):
# #     # 1. async 함수이므로 await를 붙여서 호출합니다.
# #     toss_result = await sync_toss_portfolio()
    
# #     # 2. API 호출 성공 여부 확인
# #     if toss_result.get("status") != "SUCCESS":
# #         return {"status": "ERROR", "message": "Failed to fetch Toss portfolio"}
    
# #     raw_items = toss_result.get("data", [])
    
# #     # 3. 필요한 4가지 필드만 추출 (Pydantic 스키마 활용)
# #     processed_items = [
# #         {
# #             "symbol": item.get("symbol"),
# #             "name": item.get("name"),
# #             "averagePurchasePrice": item.get("averagePurchasePrice"),
# #             "lastPrice": item.get("lastPrice"),
# #             "quantity": item.get("quantity"),
# #         }
# #         for item in raw_items
# #     ]
    
# #     # 4. DB 저장 로직 (예시: DB Model 객체로 변환 후 commit)
# #     # for item in processed_items:
# #     #     db_item = models.Stock(**item.dict())
# #     #     db.add(db_item)
# #     # db.commit()

# #     return {"status": "SUCCESS", "data": processed_items}
# async def db_sync_toss_portfolio(db: Session, user_id: int = 1):
#     # 1. 토스 API 호출
#     toss_result = await sync_toss_portfolio()
#     if toss_result.get("status") != "SUCCESS":
#         return {"status": "ERROR", "message": "Failed to fetch Toss portfolio"}
    
#     raw_items = toss_result.get("data", [])
    
#     existing_assets = db.query(models.Asset).filter(models.Asset.user_id == user_id).all()
#     asset_map = {asset.symbol: asset for asset in existing_assets}

#     for t_item in raw_items:
#         symbol = t_item.get("symbol")
#         t_qty = float(t_item.get("quantity", 0))
#         t_avg_price = float(t_item.get("averagePurchasePrice", 0))
#         last_price = float(t_item.get("lastPrice", 0))

#         if symbol in asset_map:
#             db_asset = asset_map[symbol]
            
#             # 1. 수동 입력 수량이 남아있는 경우 -> 토스 + 수동 가중평균 계산 (MIXED)
#             if db_asset.manual_quantity and db_asset.manual_quantity > 0:
#                 m_qty = db_asset.manual_quantity
#                 m_price = db_asset.manual_purchase_price or 0.0
                
#                 total_qty = t_qty + m_qty
#                 weighted_avg = ((t_qty * t_avg_price) + (m_qty * m_price)) / total_qty if total_qty > 0 else 0.0
                
#                 db_asset.quantity = total_qty
#                 db_asset.average_purchase_price = weighted_avg
#                 db_asset.source = "MIXED"
            
#             # 2. 수동 입력 수량이 0인 경우 -> 순수 토스 데이터로 완전 원상복구 (TOSS)
#             else:
#                 db_asset.quantity = t_qty
#                 db_asset.average_purchase_price = t_avg_price
#                 db_asset.manual_quantity = 0.0
#                 db_asset.manual_purchase_price = 0.0
#                 db_asset.source = "TOSS"

#             db_asset.last_price = last_price

#         else:
#             # 신규 종목 추가
#             new_asset = models.Asset(
#                 user_id=user_id,
#                 symbol=symbol,
#                 name=t_item.get("name"),
#                 quantity=t_qty,
#                 average_purchase_price=t_avg_price,
#                 last_price=last_price,
#                 source="TOSS",
#                 manual_quantity=0.0,
#                 manual_purchase_price=0.0
#             )
#             db.add(new_asset)

#     db.commit()
#     return {"status": "SUCCESS", "message": "동기화 완료"}

# # 수동 자산 추가
# # 수동 자산 추가
# def create_manual_asset(db: Session, asset_data: schemas.ManualAssetCreate, user_id: int = 1):
#     # 1. DB에 동일한 Symbol의 자산이 이미 있는지 확인
#     existing_asset = db.query(models.Asset).filter(
#         models.Asset.user_id == user_id,
#         models.Asset.symbol == asset_data.symbol
#     ).first()

#     if existing_asset:
#         # [이미 종목이 존재하는 경우]
#         old_m_qty = existing_asset.manual_quantity or 0.0
#         old_m_price = existing_asset.manual_purchase_price or 0.0
        
#         add_qty = asset_data.quantity
#         add_price = asset_data.averagePurchasePrice

#         new_m_qty = old_m_qty + add_qty

#         # 🌟 수동 입력 전용 수량과 평단가 재계산 후 저장!
#         if new_m_qty > 0:
#             weighted_m_price = ((old_m_qty * old_m_price) + (add_qty * add_price)) / new_m_qty
#             existing_asset.manual_quantity = new_m_qty
#             existing_asset.manual_purchase_price = weighted_m_price

#         # TOSS 또는 기존 자산이 있었으면 MIXED로 변경
#         existing_asset.source = "MIXED"

#         # 🌟 동기화 없이도 즉시 반영되도록 총 수량과 총 평단가도 함께 재계산
#         # (토스 원본 수량 = 현재 총수량 - 기존 수동수량)
#         toss_qty = max(0.0, existing_asset.quantity - old_m_qty)
#         toss_price = existing_asset.average_purchase_price # 대략적인 토스 평단가 보존

#         total_qty = toss_qty + existing_asset.manual_quantity
#         if total_qty > 0:
#             existing_asset.average_purchase_price = (
#                 (toss_qty * toss_price) + (existing_asset.manual_quantity * existing_asset.manual_purchase_price)
#             ) / total_qty
#             existing_asset.quantity = total_qty

#         db.commit()
#         db.refresh(existing_asset)
#         return existing_asset

#     else:
#         # [DB에 없는 완전히 새로운 종목인 경우] -> MANUAL로 새로 등록
#         db_asset = models.Asset(
#             user_id=user_id,
#             symbol=asset_data.symbol,
#             name=asset_data.name,
#             quantity=asset_data.quantity,
#             average_purchase_price=asset_data.averagePurchasePrice,
#             manual_quantity=asset_data.quantity,             # 🌟 수동 수량 기록
#             manual_purchase_price=asset_data.averagePurchasePrice, # 🌟 수동 평단가 기록
#             last_price=asset_data.lastPrice or asset_data.averagePurchasePrice,
#             currency=asset_data.currency,
#             source="MANUAL"
#         )
#         db.add(db_asset)
#         db.commit()
#         db.refresh(db_asset)
#         return db_asset
    
# from fastapi import HTTPException
# def reduce_manual_asset(db: Session, user_id: int, symbol: str, reduce_qty: float):
#     asset = db.query(models.Asset).filter(
#         models.Asset.user_id == user_id, 
#         models.Asset.symbol == symbol
#     ).first()

#     if not asset or asset.source == "TOSS":
#         raise HTTPException(status_code=400, detail="차감할 수 있는 수동 자산이 없습니다.")

#     if reduce_qty > asset.manual_quantity:
#         raise HTTPException(
#             status_code=400, 
#             detail=f"수동 입력 수량({asset.manual_quantity}개)보다 많이 차감할 수 없습니다."
#         )

#     # 수동 수량 차감
#     asset.manual_quantity -= reduce_qty

#     # 수동 수량이 0이 되면 TOSS 순수 상태로 복원
#     if asset.manual_quantity <= 0:
#         if asset.source == "MIXED":
#             asset.source = "TOSS"
#             asset.manual_quantity = 0.0
#             asset.manual_purchase_price = 0.0
#             # 총수량/평단가는 다음 sync 실행 시 토스 값으로 원상복구됨
#         elif asset.source == "MANUAL":
#             db.delete(asset)

#     db.commit()
#     return {"status": "SUCCESS"}

# # 전체 자산 목록 조회
# def get_user_assets(db: Session, user_id: int = 1):
#     return db.query(models.Asset).filter(models.Asset.user_id == user_id).all()

# def test(db: Session):
#     assets = db.query(models.Asset).all()
    
#     # 2. 콘솔터미널에 출력
#     print("--- DB Asset 목록 ---")
#     for asset in assets:
#         print(f"ID: {asset.id} | 종목: {asset.name}({asset.symbol}) | 수량: {asset.quantity} | 평단가: {asset.average_purchase_price}")
    
#     # 3. 데이터 반환
#     return assets

# # services/db_portfolio_service.py
# from sqlalchemy.orm import Session
# from typing import List, Dict, Any
# import models

# def sync_and_calculate_portfolio(
#     db: Session, 
#     user_id: int, 
#     toss_items: List[Dict[str, Any]]
# ) -> List[Dict[str, Any]]:
#     """
#     토스 API 데이터를 받아 DB 내 기존 자산과 병합 후 수익률을 계산하여 리턴합니다.
#     """
#     # 1. 기존 유저의 자산 목록을 Symbol을 키(Key)로 하는 딕셔너리로 조회
#     existing_assets = db.query(models.Asset).filter(models.Asset.user_id == user_id).all()
#     asset_map = {asset.symbol: asset for asset in existing_assets}

#     # 2. 토스 API 데이터 동기화/병합 처리
#     for item in toss_items:
#         symbol = item.get("symbol")
#         name = item.get("name")
#         toss_qty = float(item.get("quantity", 0))
#         toss_avg_price = float(item.get("averagePurchasePrice", 0))
#         last_price = float(item.get("lastPrice", 0))

#         if symbol in asset_map:
#             # A. Symbol이 이미 존재할 경우 -> 수량 합산 및 가중평균 평단가 재계산
#             db_asset = asset_map[symbol]
            
#             old_qty = db_asset.quantity
#             old_avg_price = db_asset.average_purchase_price
#             new_total_qty = old_qty + toss_qty

#             if new_total_qty > 0:
#                 # (기존 총 매수금 + 토스 총 매수금) / 전체 수량
#                 weighted_avg_price = ((old_qty * old_avg_price) + (toss_qty * toss_avg_price)) / new_total_qty
#                 db_asset.average_purchase_price = weighted_avg_price
#                 db_asset.quantity = new_total_qty

#             db_asset.last_price = last_price
#             db_asset.source = "MIXED" if db_asset.source != "TOSS" else "TOSS"

#         else:
#             # B. DB에 없는 신규 자산 -> 추가
#             new_asset = models.Asset(
#                 user_id=user_id,
#                 symbol=symbol,
#                 name=name,
#                 quantity=toss_qty,
#                 average_purchase_price=toss_avg_price,
#                 last_price=last_price,
#                 source="TOSS",
#                 currency="KRW"
#             )
#             db.add(new_asset)
#             asset_map[symbol] = new_asset

#     # DB 변경사항 확정 (Commit)
#     db.commit()

#     # 3. 최신 DB 데이터 기반으로 수익률 계산 및 응답 리스트 생성
#     updated_assets = db.query(models.Asset).filter(models.Asset.user_id == user_id).all()
#     result = []

#     for asset in updated_assets:
#         purchase_amount = asset.quantity * asset.average_purchase_price  # 총 매수금
#         eval_amount = asset.quantity * asset.last_price                  # 총 평가금
#         profit_loss = eval_amount - purchase_amount                      # 손익
        
#         # 수익률 (%)
#         profit_rate = (profit_loss / purchase_amount * 100) if purchase_amount > 0 else 0.0

#         result.append({
#             "id": asset.id,
#             "symbol": asset.symbol,
#             "name": asset.name,
#             "quantity": asset.quantity,
#             "averagePurchasePrice": round(asset.average_purchase_price, 2),
#             "lastPrice": asset.last_price,
#             "totalPurchaseAmount": round(purchase_amount, 2),
#             "totalEvaluationAmount": round(eval_amount, 2),
#             "totalProfitLoss": round(profit_loss, 2),
#             "profitRate": round(profit_rate, 2), # 수익률 (%)
#             "currency": asset.currency,
#             "source": asset.source
#         })

#     return result