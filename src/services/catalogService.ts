import { apiRequest } from "../lib/api";

export interface ProductUnit {
  id: number;
  product_id: number;
  unit_name: string;
  conversion_factor: string;
  default_price: string;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface Product {
  id: number;
  name: string;
  category: string;
  base_unit_name: string;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
  units?: ProductUnit[];
}

export interface CreateProductPayload {
  name: string;
  category: string;
  base_unit_name: string;
}

export interface UpdateProductPayload {
  name?: string;
  category?: string;
  base_unit_name?: string;
  is_active?: boolean;
}

export interface CreateProductUnitPayload {
  unit_name: string;
  conversion_factor: string;
  default_price: string;
}

export interface UpdateProductUnitPayload {
  unit_name?: string;
  conversion_factor?: string;
  default_price?: string;
  is_active?: boolean;
}

export interface Customer {
  id: number;
  name: string;
  city: string | null;
  phone: string | null;
  notes: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CreateCustomerPayload {
  name: string;
  city: string;
  phone?: string | null;
  notes?: string | null;
}

export interface UpdateCustomerPayload {
  name?: string;
  city?: string;
  phone?: string | null;
  notes?: string | null;
  is_active?: boolean;
}

export interface SearchCustomersParams {
  q: string;
  limit?: number;
}

interface ProductsListResponse {
  products: Product[];
}

interface ProductSingleResponse {
  product: Product;
}

interface ProductUnitSingleResponse {
  unit: ProductUnit;
}

interface CustomersListResponse {
  customers: Customer[];
}

interface CustomerSingleResponse {
  customer: Customer;
}

const CATALOG_BASE_PATH = "/api/v1/catalog";

export async function getProducts(includeInactive = false): Promise<Product[]> {
  const query = includeInactive ? "?includeInactive=true" : "";
  const response = await apiRequest<ProductsListResponse>(
    `${CATALOG_BASE_PATH}/products${query}`,
    {
      method: "GET",
    },
  );
  return Array.isArray(response.products) ? response.products : [];
}

export async function createProduct(
  data: CreateProductPayload,
): Promise<Product> {
  const response = await apiRequest<ProductSingleResponse>(
    `${CATALOG_BASE_PATH}/products`,
    {
      method: "POST",
      body: data,
    },
  );
  return response.product;
}

export async function updateProduct(
  id: number,
  data: UpdateProductPayload,
): Promise<Product> {
  const response = await apiRequest<ProductSingleResponse>(
    `${CATALOG_BASE_PATH}/products/${id}`,
    {
      method: "PATCH",
      body: data,
    },
  );
  return response.product;
}

export async function createProductUnit(
  productId: number,
  data: CreateProductUnitPayload,
): Promise<ProductUnit> {
  const response = await apiRequest<ProductUnitSingleResponse>(
    `${CATALOG_BASE_PATH}/products/${productId}/units`,
    {
      method: "POST",
      body: data,
    },
  );
  return response.unit;
}

export async function updateProductUnit(
  unitId: number,
  data: UpdateProductUnitPayload,
): Promise<ProductUnit> {
  const response = await apiRequest<ProductUnitSingleResponse>(
    `${CATALOG_BASE_PATH}/product-units/${unitId}`,
    {
      method: "PATCH",
      body: data,
    },
  );
  return response.unit;
}

export async function getCustomers(
  includeInactive = false,
): Promise<Customer[]> {
  const query = includeInactive ? "?includeInactive=true" : "";
  const response = await apiRequest<CustomersListResponse>(
    `${CATALOG_BASE_PATH}/customers${query}`,
    {
      method: "GET",
    },
  );
  return Array.isArray(response.customers) ? response.customers : [];
}

export async function searchCustomers(
  params: SearchCustomersParams,
): Promise<Customer[]> {
  const trimmedQ = params.q.trim();
  if (!trimmedQ) {
    return [];
  }

  const searchParams = new URLSearchParams({ q: trimmedQ });
  if (params.limit !== undefined) {
    searchParams.set("limit", String(params.limit));
  }

  const response = await apiRequest<CustomersListResponse>(
    `${CATALOG_BASE_PATH}/customers?${searchParams.toString()}`,
    {
      method: "GET",
    },
  );
  return Array.isArray(response.customers) ? response.customers : [];
}

export async function createCustomer(
  data: CreateCustomerPayload,
): Promise<Customer> {
  const response = await apiRequest<CustomerSingleResponse>(
    `${CATALOG_BASE_PATH}/customers`,
    {
      method: "POST",
      body: data,
    },
  );
  return response.customer;
}

export async function updateCustomer(
  id: number,
  data: UpdateCustomerPayload,
): Promise<Customer> {
  const response = await apiRequest<CustomerSingleResponse>(
    `${CATALOG_BASE_PATH}/customers/${id}`,
    {
      method: "PATCH",
      body: data,
    },
  );
  return response.customer;
}
