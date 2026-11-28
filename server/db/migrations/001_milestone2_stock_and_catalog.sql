CREATE TABLE IF NOT EXISTS `products` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(120) NOT NULL,
  `category` VARCHAR(64) NOT NULL,
  `base_unit_name` VARCHAR(32) NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_products_name` (`name`),
  KEY `idx_products_is_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `product_units` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `product_id` INT UNSIGNED NOT NULL,
  `unit_name` VARCHAR(48) NOT NULL,
  `conversion_factor` DECIMAL(12, 4) NOT NULL,
  `default_price` DECIMAL(15, 2) NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_product_units_product_unit_name` (`product_id`, `unit_name`),
  KEY `idx_product_units_product_active` (`product_id`, `is_active`),
  CONSTRAINT `fk_product_units_product_id`
    FOREIGN KEY (`product_id`) REFERENCES `products` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `customers` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(150) NOT NULL,
  `business_type` VARCHAR(64) NOT NULL,
  `phone` VARCHAR(32) NULL,
  `notes` TEXT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_customers_name` (`name`),
  KEY `idx_customers_is_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `daily_workdays` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `work_date` DATE NOT NULL,
  `status` ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  `opened_at` DATETIME NOT NULL,
  `closed_at` DATETIME NULL,
  `closing_notes` TEXT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_daily_workdays_work_date` (`work_date`),
  KEY `idx_daily_workdays_status_work_date` (`status`, `work_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_movements` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workday_id` INT UNSIGNED NOT NULL,
  `product_id` INT UNSIGNED NOT NULL,
  `product_unit_id` INT UNSIGNED NULL,
  `movement_type` ENUM('MORNING_LOAD', 'ADJUSTMENT_DAMAGED', 'ADJUSTMENT_LOST', 'ADJUSTMENT_OTHER') NOT NULL,
  `direction` ENUM('IN', 'OUT') NOT NULL,
  `entered_qty` DECIMAL(12, 3) NOT NULL,
  `base_qty` DECIMAL(12, 3) NOT NULL,
  `reason` TEXT NULL,
  `recorded_at` DATETIME NOT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_stock_movements_workday_product_type` (`workday_id`, `product_id`, `movement_type`),
  CONSTRAINT `fk_stock_movements_workday_id`
    FOREIGN KEY (`workday_id`) REFERENCES `daily_workdays` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_stock_movements_product_id`
    FOREIGN KEY (`product_id`) REFERENCES `products` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_stock_movements_product_unit_id`
    FOREIGN KEY (`product_unit_id`) REFERENCES `product_units` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_reconciliations` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `workday_id` INT UNSIGNED NOT NULL,
  `product_id` INT UNSIGNED NOT NULL,
  `loaded_base_qty` DECIMAL(12, 3) NOT NULL DEFAULT 0.000,
  `sold_base_qty` DECIMAL(12, 3) NOT NULL DEFAULT 0.000,
  `net_adjusted_base_qty` DECIMAL(12, 3) NOT NULL DEFAULT 0.000,
  `expected_return_base_qty` DECIMAL(12, 3) NOT NULL,
  `physical_return_base_qty` DECIMAL(12, 3) NOT NULL,
  `discrepancy_base_qty` DECIMAL(12, 3) NOT NULL,
  `explanation` TEXT NULL,
  `created_at` DATETIME NOT NULL,
  `updated_at` DATETIME NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_reconciliations_workday_product` (`workday_id`, `product_id`),
  CONSTRAINT `fk_stock_reconciliations_workday_id`
    FOREIGN KEY (`workday_id`) REFERENCES `daily_workdays` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_stock_reconciliations_product_id`
    FOREIGN KEY (`product_id`) REFERENCES `products` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `stock_cleanup_logs` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` INT UNSIGNED NOT NULL,
  `confirmation_token_hash` VARCHAR(64) NOT NULL,
  `target_workday_ids` JSON NOT NULL,
  `cutoff_work_date` DATE NOT NULL,
  `deleted_movements_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `status` ENUM('EXPORTED', 'EXECUTED') NOT NULL DEFAULT 'EXPORTED',
  `exported_at` DATETIME NOT NULL,
  `executed_at` DATETIME NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_stock_cleanup_logs_token_hash` (`confirmation_token_hash`),
  KEY `idx_stock_cleanup_logs_user_status` (`user_id`, `status`),
  CONSTRAINT `fk_stock_cleanup_logs_user_id`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;