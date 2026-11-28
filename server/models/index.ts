import { User } from "./User.js";
import { AuditLog } from "./AuditLog.js";
import { Product } from "./Product.js";
import { ProductUnit } from "./ProductUnit.js";
import { Customer } from "./Customer.js";
import { DailyWorkday } from "./DailyWorkday.js";
import { StockMovement } from "./StockMovement.js";
import { StockReconciliation } from "./StockReconciliation.js";
import { StockCleanupLog } from "./StockCleanupLog.js";

Product.hasMany(ProductUnit, {
  foreignKey: "product_id",
  as: "units",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
ProductUnit.belongsTo(Product, {
  foreignKey: "product_id",
  as: "product",
});

DailyWorkday.hasMany(StockMovement, {
  foreignKey: "workday_id",
  as: "stockMovements",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
StockMovement.belongsTo(DailyWorkday, {
  foreignKey: "workday_id",
  as: "workday",
});

Product.hasMany(StockMovement, {
  foreignKey: "product_id",
  as: "stockMovements",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
StockMovement.belongsTo(Product, {
  foreignKey: "product_id",
  as: "product",
});

ProductUnit.hasMany(StockMovement, {
  foreignKey: "product_unit_id",
  as: "stockMovements",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
StockMovement.belongsTo(ProductUnit, {
  foreignKey: "product_unit_id",
  as: "productUnit",
});

DailyWorkday.hasMany(StockReconciliation, {
  foreignKey: "workday_id",
  as: "reconciliations",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
StockReconciliation.belongsTo(DailyWorkday, {
  foreignKey: "workday_id",
  as: "workday",
});

Product.hasMany(StockReconciliation, {
  foreignKey: "product_id",
  as: "reconciliations",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
StockReconciliation.belongsTo(Product, {
  foreignKey: "product_id",
  as: "product",
});

User.hasMany(StockCleanupLog, {
  foreignKey: "user_id",
  as: "stockCleanupLogs",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
StockCleanupLog.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});

User.hasMany(AuditLog, {
  foreignKey: "user_id",
  as: "auditLogs",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
AuditLog.belongsTo(User, {
  foreignKey: "user_id",
  as: "user",
});

export {
  User,
  AuditLog,
  Product,
  ProductUnit,
  Customer,
  DailyWorkday,
  StockMovement,
  StockReconciliation,
  StockCleanupLog,
};
export { recordAuditLog } from "./AuditLog.js";
export type {
  StockMovementDirection,
  StockMovementType,
} from "./StockMovement.js";
