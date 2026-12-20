import { User } from "./User.js";
import { AuditLog } from "./AuditLog.js";
import { Product } from "./Product.js";
import { ProductUnit } from "./ProductUnit.js";
import { Customer } from "./Customer.js";
import { DailyWorkday } from "./DailyWorkday.js";
import { StockMovement } from "./StockMovement.js";
import { StockReconciliation } from "./StockReconciliation.js";
import { StockCleanupLog } from "./StockCleanupLog.js";
import { Sale } from "./Sale.js";
import { SaleItem } from "./SaleItem.js";
import { CustomerPayment } from "./CustomerPayment.js";
import { CustomerPaymentAllocation } from "./CustomerPaymentAllocation.js";
import { PersonalContribution } from "./PersonalContribution.js";
import { AdminRemittance } from "./AdminRemittance.js";
import { DailyFinancialSettlement } from "./DailyFinancialSettlement.js";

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

StockReconciliation.belongsTo(User, {
  foreignKey: "discrepancy_resolution_confirmed_by",
  as: "discrepancyResolutionConfirmedByUser",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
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

// ============================================================================
// MILESTONE 3F — SALES, COLLECTIONS, CONTRIBUTIONS, REMITTANCES & SETTLEMENT
// ============================================================================

DailyWorkday.hasMany(Sale, {
  foreignKey: "workday_id",
  as: "sales",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
Sale.belongsTo(DailyWorkday, {
  foreignKey: "workday_id",
  as: "workday",
});

Customer.hasMany(Sale, {
  foreignKey: "customer_id",
  as: "sales",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
Sale.belongsTo(Customer, {
  foreignKey: "customer_id",
  as: "customer",
});

User.hasMany(Sale, {
  foreignKey: "recorded_by_user_id",
  as: "recordedSales",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
Sale.belongsTo(User, {
  foreignKey: "recorded_by_user_id",
  as: "recordedByUser",
});

Sale.hasMany(SaleItem, {
  foreignKey: "sale_id",
  as: "items",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
SaleItem.belongsTo(Sale, {
  foreignKey: "sale_id",
  as: "sale",
});

Product.hasMany(SaleItem, {
  foreignKey: "product_id",
  as: "saleItems",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
SaleItem.belongsTo(Product, {
  foreignKey: "product_id",
  as: "product",
});

ProductUnit.hasMany(SaleItem, {
  foreignKey: "product_unit_id",
  as: "saleItems",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
SaleItem.belongsTo(ProductUnit, {
  foreignKey: "product_unit_id",
  as: "productUnit",
});

Customer.hasMany(CustomerPayment, {
  foreignKey: "customer_id",
  as: "payments",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
CustomerPayment.belongsTo(Customer, {
  foreignKey: "customer_id",
  as: "customer",
});

DailyWorkday.hasMany(CustomerPayment, {
  foreignKey: "received_workday_id",
  as: "receivedCustomerPayments",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
CustomerPayment.belongsTo(DailyWorkday, {
  foreignKey: "received_workday_id",
  as: "receivedWorkday",
});

User.hasMany(CustomerPayment, {
  foreignKey: "recorded_by_user_id",
  as: "recordedCustomerPayments",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
CustomerPayment.belongsTo(User, {
  foreignKey: "recorded_by_user_id",
  as: "recordedByUser",
});

CustomerPayment.hasMany(CustomerPaymentAllocation, {
  foreignKey: "customer_payment_id",
  as: "allocations",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
CustomerPaymentAllocation.belongsTo(CustomerPayment, {
  foreignKey: "customer_payment_id",
  as: "payment",
});

Sale.hasMany(CustomerPaymentAllocation, {
  foreignKey: "sale_id",
  as: "paymentAllocations",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
CustomerPaymentAllocation.belongsTo(Sale, {
  foreignKey: "sale_id",
  as: "sale",
});

PersonalContribution.hasMany(CustomerPaymentAllocation, {
  foreignKey: "personal_contribution_id",
  as: "recoveryAllocations",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
CustomerPaymentAllocation.belongsTo(PersonalContribution, {
  foreignKey: "personal_contribution_id",
  as: "personalContribution",
});

DailyWorkday.hasMany(PersonalContribution, {
  foreignKey: "workday_id",
  as: "personalContributions",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
PersonalContribution.belongsTo(DailyWorkday, {
  foreignKey: "workday_id",
  as: "workday",
});

Customer.hasMany(PersonalContribution, {
  foreignKey: "customer_id",
  as: "personalContributions",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
PersonalContribution.belongsTo(Customer, {
  foreignKey: "customer_id",
  as: "customer",
});

Sale.hasMany(PersonalContribution, {
  foreignKey: "sale_id",
  as: "personalContributions",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
PersonalContribution.belongsTo(Sale, {
  foreignKey: "sale_id",
  as: "sale",
});

User.hasMany(PersonalContribution, {
  foreignKey: "recorded_by_user_id",
  as: "recordedPersonalContributions",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
PersonalContribution.belongsTo(User, {
  foreignKey: "recorded_by_user_id",
  as: "recordedByUser",
});

DailyWorkday.hasMany(AdminRemittance, {
  foreignKey: "workday_id",
  as: "adminRemittances",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
AdminRemittance.belongsTo(DailyWorkday, {
  foreignKey: "workday_id",
  as: "workday",
});

User.hasMany(AdminRemittance, {
  foreignKey: "recorded_by_user_id",
  as: "recordedAdminRemittances",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
AdminRemittance.belongsTo(User, {
  foreignKey: "recorded_by_user_id",
  as: "recordedByUser",
});

DailyWorkday.hasOne(DailyFinancialSettlement, {
  foreignKey: "workday_id",
  as: "financialSettlement",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
});
DailyFinancialSettlement.belongsTo(DailyWorkday, {
  foreignKey: "workday_id",
  as: "workday",
});

DailyFinancialSettlement.belongsTo(User, {
  foreignKey: "shortage_resolution_confirmed_by",
  as: "shortageResolutionConfirmedByUser",
  onDelete: "RESTRICT",
  onUpdate: "RESTRICT",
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
  Sale,
  SaleItem,
  CustomerPayment,
  CustomerPaymentAllocation,
  PersonalContribution,
  AdminRemittance,
  DailyFinancialSettlement,
};
export { recordAuditLog } from "./AuditLog.js";
export type {
  StockMovementDirection,
  StockMovementType,
} from "./StockMovement.js";
export type { SaleStatus } from "./Sale.js";
export type {
  CustomerPaymentAttributes,
  CustomerPaymentCreationAttributes,
  PaymentTransferMethod,
} from "./CustomerPayment.js";
export type { PaymentAllocationType } from "./CustomerPaymentAllocation.js";
export type { PersonalContributionStatus } from "./PersonalContribution.js";
export type { DailySettlementStatus } from "./DailyFinancialSettlement.js";
