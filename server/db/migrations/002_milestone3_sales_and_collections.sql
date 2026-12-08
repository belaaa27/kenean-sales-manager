CREATE TABLE IF NOT EXISTS `sales` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workday_id` INT UNSIGNED NOT NULL,
  `customer_id` INT UNSIGNED NOT NULL,
  `recorded_by_user_id` INT UNSIGNED NOT NULL,
  `sale_status` ENUM('RECORDED', 'VOIDED') NOT NULL DEFAULT 'RECORDED',
  `total_amount` DECIMAL(15, 2) NOT NULL,
  `notes` TEXT NULL,
  `recorded_at` DATETIME NOT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_sales_workday_status` (`workday_id`, `sale_status`),
  KEY `idx_sales_customer_id` (`customer_id`),
  KEY `idx_sales_recorded_by` (`recorded_by_user_id`),
  CONSTRAINT `fk_sales_workday_id`
    FOREIGN KEY (`workday_id`) REFERENCES `daily_workdays` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_sales_customer_id`
    FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_sales_recorded_by_user_id`
    FOREIGN KEY (`recorded_by_user_id`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sale_items` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `sale_id` BIGINT UNSIGNED NOT NULL,
  `product_id` INT UNSIGNED NOT NULL,
  `product_unit_id` INT UNSIGNED NULL,
  `entered_qty` DECIMAL(12, 3) NOT NULL,
  `conversion_factor` DECIMAL(12, 4) NOT NULL,
  `base_qty_deducted` DECIMAL(12, 3) NOT NULL,
  `unit_price` DECIMAL(15, 2) NOT NULL,
  `line_total` DECIMAL(15, 2) NOT NULL,
  `is_price_override` TINYINT(1) NOT NULL DEFAULT 0,
  `price_override_reason` TEXT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_sale_items_sale_id` (`sale_id`),
  KEY `idx_sale_items_product_id` (`product_id`),
  KEY `idx_sale_items_product_unit_id` (`product_unit_id`),
  CONSTRAINT `fk_sale_items_sale_id`
    FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_sale_items_product_id`
    FOREIGN KEY (`product_id`) REFERENCES `products` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_sale_items_product_unit_id`
    FOREIGN KEY (`product_unit_id`) REFERENCES `product_units` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `personal_contributions` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workday_id` INT UNSIGNED NOT NULL,
  `customer_id` INT UNSIGNED NOT NULL,
  `sale_id` BIGINT UNSIGNED NOT NULL,
  `recorded_by_user_id` INT UNSIGNED NOT NULL,
  `status` ENUM('ACTIVE', 'VOIDED') NOT NULL DEFAULT 'ACTIVE',
  `contributed_amount` DECIMAL(15, 2) NOT NULL,
  `notes` TEXT NULL,
  `contributed_at` DATETIME NOT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_pc_workday_id` (`workday_id`),
  KEY `idx_pc_customer_status` (`customer_id`, `status`),
  KEY `idx_pc_sale_id` (`sale_id`),
  KEY `idx_pc_recorded_by` (`recorded_by_user_id`),
  CONSTRAINT `fk_pc_workday_id`
    FOREIGN KEY (`workday_id`) REFERENCES `daily_workdays` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_pc_customer_id`
    FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_pc_sale_id`
    FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_pc_recorded_by_user_id`
    FOREIGN KEY (`recorded_by_user_id`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `customer_payments` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `customer_id` INT UNSIGNED NOT NULL,
  `received_workday_id` INT UNSIGNED NOT NULL,
  `recorded_by_user_id` INT UNSIGNED NOT NULL,
  `idempotency_key` VARCHAR(64) NOT NULL,
  `payment_method` ENUM('CASH', 'MOBILE_MONEY', 'BANK_TRANSFER', 'OTHER') NOT NULL,
  `amount` DECIMAL(15, 2) NOT NULL,
  `reference_note` VARCHAR(255) NULL,
  `received_at` DATETIME NOT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_customer_payments_idempotency_key` (`idempotency_key`),
  KEY `idx_customer_payments_customer_id` (`customer_id`),
  KEY `idx_customer_payments_received_workday` (`received_workday_id`),
  KEY `idx_customer_payments_recorded_by` (`recorded_by_user_id`),
  CONSTRAINT `fk_customer_payments_customer_id`
    FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_customer_payments_received_workday_id`
    FOREIGN KEY (`received_workday_id`) REFERENCES `daily_workdays` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_customer_payments_recorded_by_user_id`
    FOREIGN KEY (`recorded_by_user_id`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `customer_payment_allocations` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `customer_payment_id` BIGINT UNSIGNED NOT NULL,
  `allocation_type` ENUM('SALE_UNCOVERED', 'PERSONAL_CONTRIBUTION_RECOVERY') NOT NULL,
  `sale_id` BIGINT UNSIGNED NULL,
  `personal_contribution_id` BIGINT UNSIGNED NULL,
  `allocated_amount` DECIMAL(15, 2) NOT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_cpa_payment_id` (`customer_payment_id`),
  KEY `idx_cpa_sale_id` (`sale_id`),
  KEY `idx_cpa_contribution_id` (`personal_contribution_id`),
  CONSTRAINT `fk_cpa_customer_payment_id`
    FOREIGN KEY (`customer_payment_id`) REFERENCES `customer_payments` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_cpa_sale_id`
    FOREIGN KEY (`sale_id`) REFERENCES `sales` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_cpa_personal_contribution_id`
    FOREIGN KEY (`personal_contribution_id`) REFERENCES `personal_contributions` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `admin_remittances` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workday_id` INT UNSIGNED NOT NULL,
  `recorded_by_user_id` INT UNSIGNED NOT NULL,
  `transfer_method` ENUM('CASH', 'MOBILE_MONEY', 'BANK_TRANSFER', 'OTHER') NOT NULL,
  `amount` DECIMAL(15, 2) NOT NULL,
  `reference_note` VARCHAR(255) NULL,
  `transferred_at` DATETIME NOT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_admin_remittances_workday_id` (`workday_id`),
  KEY `idx_admin_remittances_recorded_by` (`recorded_by_user_id`),
  CONSTRAINT `fk_admin_remittances_workday_id`
    FOREIGN KEY (`workday_id`) REFERENCES `daily_workdays` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_admin_remittances_recorded_by_user_id`
    FOREIGN KEY (`recorded_by_user_id`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `daily_financial_settlements` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workday_id` INT UNSIGNED NOT NULL,
  `settlement_status` ENUM('OPEN', 'SETTLED', 'SHORTAGE_PENALIZED') NOT NULL DEFAULT 'OPEN',
  `financial_deadline_at` DATETIME NULL,
  `daily_sales_obligation` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  `customer_payments_received_on_day` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  `personal_contributions_total` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  `admin_remittances_total` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  `company_shortage_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  `penalty_rate` DECIMAL(5, 4) NOT NULL DEFAULT 0.1000,
  `penalty_amount` DECIMAL(15, 2) NOT NULL DEFAULT 0.00,
  `settled_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_dfs_workday_id` (`workday_id`),
  KEY `idx_dfs_status` (`settlement_status`),
  CONSTRAINT `fk_dfs_workday_id`
    FOREIGN KEY (`workday_id`) REFERENCES `daily_workdays` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;