ALTER TABLE `customers`
  ADD COLUMN `city` VARCHAR(100) NULL AFTER `name`,
  DROP COLUMN `business_type`;