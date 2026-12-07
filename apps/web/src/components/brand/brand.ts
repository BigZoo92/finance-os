/**
 * BigZoo-OS product identity. Finance stays the name of the financial domain; internal
 * identifiers (`@finance-os/*`, images, cookies, env names, API paths) keep their names
 * (docs/bigzoo-os/rename-plan.md).
 */
export const PRODUCT_NAME = 'BigZoo-OS'

/** Document title pattern: `Page | BigZoo-OS`, or the product name alone. */
export const documentTitle = (page?: string): string =>
  page ? `${page} | ${PRODUCT_NAME}` : PRODUCT_NAME
