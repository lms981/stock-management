from sqlalchemy.orm import Session
import models, schemas

def create_transaction(db: Session, transaction: schemas.TransactionCreate):
    db_transaction = models.Transaction(**transaction.model_dump())
    db.add(db_transaction)
    db.commit()
    db.refresh(db_transaction)
    return db_transaction

def create_stock_item(db: Session, stock_item: schemas.StockItemBase):
    db_stock_item = models.StockItem(**stock_item.model_dump())
    db.add(db_stock_item)
    db.commit()
    db.refresh(db_stock_item)
    return db_stock_item

def get_stock_items(db: Session):
    return db.query(models.StockItem).all()
