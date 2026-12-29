import { Op, Transaction, type WhereOptions } from "sequelize";
import { sequelize } from "../config/database.js";
import type { CustomerAttributes } from "../models/Customer.js";
import {
  Product,
  ProductUnit,
  Customer,
  recordAuditLog,
} from "../models/index.js";
import { formatMoney, toMoneyDecimal } from "./money.js";

export class ServiceError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "ServiceError";
    this.statusCode = statusCode;
  }
}

export interface ListCustomersOptions {
  includeInactive?: boolean;
  q?: string;
  limit?: number;
}

const DEFAULT_CUSTOMER_SEARCH_LIMIT = 15;
const MAX_CUSTOMER_SEARCH_LIMIT = 50;

function normalizeText(
  value: unknown,
  fieldName: string,
  maxLen: number,
): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new ServiceError(`${fieldName} is required`, 400);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    throw new ServiceError(
      `${fieldName} must not exceed ${maxLen} characters`,
      400,
    );
  }
  return trimmed;
}

function normalizeOptionalText(
  value: unknown,
  fieldName: string,
  maxLen?: number,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw new ServiceError(`${fieldName} must be a string`, 400);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (maxLen !== undefined && trimmed.length > maxLen) {
    throw new ServiceError(
      `${fieldName} must not exceed ${maxLen} characters`,
      400,
    );
  }
  return trimmed;
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
}

function clampCustomerSearchLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_CUSTOMER_SEARCH_LIMIT;
  }
  const integerLimit = Math.floor(limit);
  if (integerLimit <= 0) {
    return DEFAULT_CUSTOMER_SEARCH_LIMIT;
  }
  return Math.min(integerLimit, MAX_CUSTOMER_SEARCH_LIMIT);
}

function formatConversionFactor(value: string | number): string {
  const dec = toMoneyDecimal(value);
  const formatted = dec.toDecimalPlaces(4).toFixed(4);
  if (Number(formatted) <= 0) {
    throw new ServiceError("conversion_factor must be greater than 0", 400);
  }
  return formatted;
}

function formatDefaultPrice(value: string | number): string {
  const formatted = formatMoney(value);
  if (Number(formatted) < 0) {
    throw new ServiceError(
      "default_price must be greater than or equal to 0",
      400,
    );
  }
  return formatted;
}

// ============================================================================
// PRODUCTS & SELLING UNITS
// ============================================================================

export async function listProducts(
  includeInactive = false,
): Promise<Product[]> {
  return Product.findAll({
    where: includeInactive ? undefined : { is_active: true },
    include: [
      {
        model: ProductUnit,
        as: "units",
        required: false,
        where: includeInactive ? undefined : { is_active: true },
      },
    ],
    order: [
      ["name", "ASC"],
      [{ model: ProductUnit, as: "units" }, "conversion_factor", "ASC"],
    ],
  });
}

export interface CreateProductInput {
  name: string;
  category: string;
  base_unit_name: string;
}

export async function createProduct(
  input: CreateProductInput,
  userId: number,
): Promise<Product> {
  const name = normalizeText(input.name, "name", 120);
  const category = normalizeText(input.category, "category", 64);
  const baseUnitName = normalizeText(
    input.base_unit_name,
    "base_unit_name",
    32,
  ).toUpperCase();

  return sequelize.transaction(async (transaction: Transaction) => {
    const existing = await Product.findOne({ where: { name }, transaction });
    if (existing) {
      throw new ServiceError(`A product named "${name}" already exists`, 409);
    }

    const product = await Product.create(
      {
        name,
        category,
        base_unit_name: baseUnitName,
        is_active: true,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "product",
        entity_id: String(product.id),
        action: "CREATE",
        before_state: null,
        after_state: {
          name: product.name,
          category: product.category,
          base_unit_name: product.base_unit_name,
          is_active: product.is_active,
        },
      },
      transaction,
    );

    return product;
  });
}

export interface UpdateProductInput {
  name?: string;
  category?: string;
  base_unit_name?: string;
  is_active?: boolean;
}

export async function updateProduct(
  productId: number,
  input: UpdateProductInput,
  userId: number,
): Promise<Product> {
  return sequelize.transaction(async (transaction: Transaction) => {
    const product = await Product.findByPk(productId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!product) {
      throw new ServiceError("Product not found", 404);
    }

    const beforeState = {
      name: product.name,
      category: product.category,
      base_unit_name: product.base_unit_name,
      is_active: product.is_active,
    };

    if (input.name !== undefined) {
      const nextName = normalizeText(input.name, "name", 120);
      if (nextName !== product.name) {
        const duplicate = await Product.findOne({
          where: { name: nextName },
          transaction,
        });
        if (duplicate) {
          throw new ServiceError(
            `A product named "${nextName}" already exists`,
            409,
          );
        }
        product.name = nextName;
      }
    }

    if (input.category !== undefined) {
      product.category = normalizeText(input.category, "category", 64);
    }

    if (input.base_unit_name !== undefined) {
      product.base_unit_name = normalizeText(
        input.base_unit_name,
        "base_unit_name",
        32,
      ).toUpperCase();
    }

    if (input.is_active !== undefined) {
      if (typeof input.is_active !== "boolean") {
        throw new ServiceError("is_active must be a boolean", 400);
      }
      product.is_active = input.is_active;
    }

    await product.save({ transaction });

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "product",
        entity_id: String(product.id),
        action: "UPDATE",
        before_state: beforeState,
        after_state: {
          name: product.name,
          category: product.category,
          base_unit_name: product.base_unit_name,
          is_active: product.is_active,
        },
      },
      transaction,
    );

    return product;
  });
}

export interface CreateProductUnitInput {
  product_id: number;
  unit_name: string;
  conversion_factor: string | number;
  default_price: string | number;
}

export async function createProductUnit(
  input: CreateProductUnitInput,
  userId: number,
): Promise<ProductUnit> {
  const unitName = normalizeText(input.unit_name, "unit_name", 48);
  const conversionFactor = formatConversionFactor(input.conversion_factor);
  const defaultPrice = formatDefaultPrice(input.default_price);

  return sequelize.transaction(async (transaction: Transaction) => {
    const product = await Product.findByPk(input.product_id, { transaction });
    if (!product) {
      throw new ServiceError("Product not found", 404);
    }

    const existingUnit = await ProductUnit.findOne({
      where: { product_id: product.id, unit_name: unitName },
      transaction,
    });
    if (existingUnit) {
      throw new ServiceError(
        `Unit "${unitName}" already exists for product "${product.name}"`,
        409,
      );
    }

    const unit = await ProductUnit.create(
      {
        product_id: product.id,
        unit_name: unitName,
        conversion_factor: conversionFactor,
        default_price: defaultPrice,
        is_active: true,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "product_unit",
        entity_id: String(unit.id),
        action: "CREATE",
        before_state: null,
        after_state: {
          product_id: unit.product_id,
          unit_name: unit.unit_name,
          conversion_factor: unit.conversion_factor,
          default_price: unit.default_price,
          is_active: unit.is_active,
        },
      },
      transaction,
    );

    return unit;
  });
}

export interface UpdateProductUnitInput {
  unit_name?: string;
  conversion_factor?: string | number;
  default_price?: string | number;
  is_active?: boolean;
}

export async function updateProductUnit(
  unitId: number,
  input: UpdateProductUnitInput,
  userId: number,
): Promise<ProductUnit> {
  return sequelize.transaction(async (transaction: Transaction) => {
    const unit = await ProductUnit.findByPk(unitId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!unit) {
      throw new ServiceError("Product unit not found", 404);
    }

    const beforeState = {
      product_id: unit.product_id,
      unit_name: unit.unit_name,
      conversion_factor: unit.conversion_factor,
      default_price: unit.default_price,
      is_active: unit.is_active,
    };

    if (input.unit_name !== undefined) {
      const nextUnitName = normalizeText(input.unit_name, "unit_name", 48);
      if (nextUnitName !== unit.unit_name) {
        const duplicate = await ProductUnit.findOne({
          where: { product_id: unit.product_id, unit_name: nextUnitName },
          transaction,
        });
        if (duplicate) {
          throw new ServiceError(
            `Unit "${nextUnitName}" already exists for this product`,
            409,
          );
        }
        unit.unit_name = nextUnitName;
      }
    }

    if (input.conversion_factor !== undefined) {
      unit.conversion_factor = formatConversionFactor(input.conversion_factor);
    }

    if (input.default_price !== undefined) {
      unit.default_price = formatDefaultPrice(input.default_price);
    }

    if (input.is_active !== undefined) {
      if (typeof input.is_active !== "boolean") {
        throw new ServiceError("is_active must be a boolean", 400);
      }
      unit.is_active = input.is_active;
    }

    await unit.save({ transaction });

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "product_unit",
        entity_id: String(unit.id),
        action: "UPDATE",
        before_state: beforeState,
        after_state: {
          product_id: unit.product_id,
          unit_name: unit.unit_name,
          conversion_factor: unit.conversion_factor,
          default_price: unit.default_price,
          is_active: unit.is_active,
        },
      },
      transaction,
    );

    return unit;
  });
}

// ============================================================================
// CUSTOMERS
// ============================================================================

export async function listCustomers(
  includeInactiveOrOptions: boolean | ListCustomersOptions = false,
): Promise<Customer[]> {
  const options: ListCustomersOptions =
    typeof includeInactiveOrOptions === "boolean"
      ? { includeInactive: includeInactiveOrOptions }
      : (includeInactiveOrOptions ?? {});

  const includeInactive = Boolean(options.includeInactive);
  const trimmedQuery = options.q?.trim() ?? "";
  const hasQuery = trimmedQuery.length > 0;

  const whereClauses: WhereOptions<CustomerAttributes>[] = [];
  if (!includeInactive) {
    whereClauses.push({ is_active: true });
  }

  if (hasQuery) {
    const pattern = `%${escapeLikePattern(trimmedQuery)}%`;
    whereClauses.push({
      [Op.or]: [
        { name: { [Op.like]: pattern } },
        { city: { [Op.like]: pattern } },
        { phone: { [Op.like]: pattern } },
      ],
    });
  }

  const where: WhereOptions<CustomerAttributes> | undefined =
    whereClauses.length === 0
      ? undefined
      : whereClauses.length === 1
        ? whereClauses[0]
        : { [Op.and]: whereClauses };

  return Customer.findAll({
    where,
    order: [["name", "ASC"]],
    ...(hasQuery || options.limit !== undefined
      ? { limit: clampCustomerSearchLimit(options.limit) }
      : {}),
  });
}

export interface CreateCustomerInput {
  name: string;
  city: string;
  phone?: string | null;
  notes?: string | null;
}

export async function createCustomer(
  input: CreateCustomerInput,
  userId: number,
): Promise<Customer> {
  const name = normalizeText(input.name, "name", 150);
  const city = normalizeText(input.city, "city", 100);
  const phone = normalizeOptionalText(input.phone, "phone", 32);
  const notes = normalizeOptionalText(input.notes, "notes");

  return sequelize.transaction(async (transaction: Transaction) => {
    const customer = await Customer.create(
      {
        name,
        city,
        phone,
        notes,
        is_active: true,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "customer",
        entity_id: String(customer.id),
        action: "CREATE",
        before_state: null,
        after_state: {
          name: customer.name,
          city: customer.city,
          phone: customer.phone,
          notes: customer.notes,
          is_active: customer.is_active,
        },
      },
      transaction,
    );

    return customer;
  });
}

export interface UpdateCustomerInput {
  name?: string;
  city?: string;
  phone?: string | null;
  notes?: string | null;
  is_active?: boolean;
}

export async function updateCustomer(
  customerId: number,
  input: UpdateCustomerInput,
  userId: number,
): Promise<Customer> {
  return sequelize.transaction(async (transaction: Transaction) => {
    const customer = await Customer.findByPk(customerId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!customer) {
      throw new ServiceError("Customer not found", 404);
    }

    const beforeState = {
      name: customer.name,
      city: customer.city,
      phone: customer.phone,
      notes: customer.notes,
      is_active: customer.is_active,
    };

    if (input.name !== undefined) {
      customer.name = normalizeText(input.name, "name", 150);
    }

    if (input.city !== undefined) {
      customer.city = normalizeText(input.city, "city", 100);
    }

    if (input.phone !== undefined) {
      customer.phone = normalizeOptionalText(input.phone, "phone", 32);
    }

    if (input.notes !== undefined) {
      customer.notes = normalizeOptionalText(input.notes, "notes");
    }

    if (input.is_active !== undefined) {
      if (typeof input.is_active !== "boolean") {
        throw new ServiceError("is_active must be a boolean", 400);
      }
      customer.is_active = input.is_active;
    }

    await customer.save({ transaction });

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "customer",
        entity_id: String(customer.id),
        action: "UPDATE",
        before_state: beforeState,
        after_state: {
          name: customer.name,
          city: customer.city,
          phone: customer.phone,
          notes: customer.notes,
          is_active: customer.is_active,
        },
      },
      transaction,
    );

    return customer;
  });
}
